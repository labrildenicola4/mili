// Walk-forward soccer backtest — 3-way outcomes (home / draw / away).
//
// Mirrors the production model (metrics/soccer.ts simulateSoccerMatch):
// multiplicative attack/defense strengths vs league scoring averages feeding
// an independent-Poisson score grid (poissonMatchGrid from the math core).
// The production function computes team rates over ALL cached fixtures —
// lookahead if backtested naively — so this engine rebuilds the same model
// incrementally: every match is predicted from strictly earlier matches in
// its league, then updates state.
//
// Leagues are independent pools (a team appearing in both PL and CL is two
// separate entities) — clean, at the cost of ignoring cross-competition form.
//
// Grading is 3-way: ranked probability score (RPS, the soccer-standard
// ordered metric), multiclass Brier, log loss, and argmax accuracy, against
// an expanding league-frequency baseline (predict each league's observed
// H/D/A rates so far) and the uniform 1/3 baseline.

import { poissonMatchGrid, calibrationCurve } from '../math';
import type { CalibrationBin } from './types';

export interface SoccerFixture {
  fixtureId: string;
  date: string;              // YYYY-MM-DD
  leagueCode: string;
  homeTeamId: string;        // api_id, stringified
  awayTeamId: string;
  homeTeamName: string;
  awayTeamName: string;
  homeScore: number;
  awayScore: number;
  /** Expected goals each side generated in this match (Understat), when known */
  homeXg?: number | null;
  awayXg?: number | null;
}

export interface SoccerBacktestOptions {
  /** Both teams need this many prior matches in the league to be graded */
  minPriorMatches: number;
  /** The league needs this many prior matches before any grading */
  minLeagueMatches: number;
  /** Poisson lambda clamp */
  lambdaMin: number;
  lambdaMax: number;
  /** Matches at which a team's attack/defense gets half weight vs neutral */
  strengthShrinkMatches: number;
  /** Weight (in matches) of the league-average prior on scoring rates */
  leaguePriorWeight: number;
  maxGoals: number;
  /**
   * Exponential recency decay on team goal sums (1 = expanding average, the
   * production behavior; 0.94 ≈ 11-match half-life). Also softens stale
   * carryover across a season boundary.
   */
  decay: number;
  /** Use home-specific / away-specific attack & defense rates when a team has
   *  enough matches on that side (falls back to combined below 3) */
  homeAwaySplit: boolean;
  /**
   * Blend weight of xG in team strength accumulation: effective goals =
   * xgWeight*xG + (1-xgWeight)*goals for matches with xG (goals otherwise).
   * 0 = pure goals (production behavior). Grading is always on real goals;
   * xG only shapes the strength estimates — it is pre-game-known history.
   */
  xgWeight: number;
  /**
   * Dixon-Coles low-score dependence correction. Independent Poisson
   * underrates 0-0/1-1 draws; the classic fix multiplies the four low-score
   * cells by tau(ρ) and renormalizes. Typical fitted values ρ ≈ -0.10 to
   * -0.15; 0 disables (production behavior).
   */
  dixonColesRho: number;
}

export const DEFAULT_SOCCER_OPTIONS: SoccerBacktestOptions = {
  minPriorMatches: 5,
  minLeagueMatches: 30,
  lambdaMin: 0.2,
  lambdaMax: 4.5,
  strengthShrinkMatches: 8,
  leaguePriorWeight: 30,
  maxGoals: 10,
  decay: 1,
  homeAwaySplit: false,
  xgWeight: 0,
  dixonColesRho: 0,
};

/** Side-specific rates need this many matches on that side before they engage */
const SPLIT_MIN_SIDE_MATCHES = 3;

// Cross-league scoring priors (goals per match) used until a league has data
const PRIOR_HOME_GOALS = 1.5;
const PRIOR_AWAY_GOALS = 1.2;

export type Outcome = 'home' | 'draw' | 'away';

export interface SoccerPredictionRecord {
  fixtureId: string;
  date: string;
  leagueCode: string;
  homeTeam: string;
  awayTeam: string;
  pHome: number;
  pDraw: number;
  pAway: number;
  outcome: Outcome;
  graded: boolean;
}

export interface ThreeWayMetrics {
  n: number;
  accuracy: number;          // argmax pick correct
  logLoss: number;
  brier: number;             // multiclass: sum over 3 classes, range 0-2
  rps: number;               // ranked probability score, range 0-1
  drawShare: { predicted: number; actual: number; pickedDraws: number };
  homeCalibration: CalibrationBin[];
}

export interface SoccerLeagueResult {
  leagueCode: string;
  counts: { fixtures: number; replayed: number; graded: number; skippedWarmup: number };
  actualRates: { home: number; draw: number; away: number };
  model: ThreeWayMetrics | null;
  leagueFrequencyBaseline: ThreeWayMetrics | null;
  uniformBaseline: ThreeWayMetrics | null;
  predictions: SoccerPredictionRecord[];
}

interface TeamState {
  // Decayed sums (equal to plain sums when decay = 1)
  matches: number;
  goalsFor: number;
  goalsAgainst: number;
  homeMatches: number;
  homeGoalsFor: number;
  homeGoalsAgainst: number;
  awayMatches: number;
  awayGoalsFor: number;
  awayGoalsAgainst: number;
  /** Real (undecayed) counts — warm-up gating and split thresholds */
  playedTotal: number;
  playedHome: number;
  playedAway: number;
}

interface GradedPoint3 {
  p: [number, number, number]; // [home, draw, away]
  outcome: Outcome;
}

const OUTCOME_INDEX: Record<Outcome, number> = { home: 0, draw: 1, away: 2 };

function outcomeOf(homeScore: number, awayScore: number): Outcome {
  if (homeScore > awayScore) return 'home';
  if (homeScore < awayScore) return 'away';
  return 'draw';
}

export function computeThreeWayMetrics(points: GradedPoint3[]): ThreeWayMetrics | null {
  const n = points.length;
  if (n === 0) return null;

  let correct = 0;
  let logLossSum = 0;
  let brierSum = 0;
  let rpsSum = 0;
  let predictedDrawMass = 0;
  let pickedDraws = 0;
  let actualDraws = 0;
  const epsilon = 1e-9;

  for (const point of points) {
    const observed = [0, 0, 0];
    observed[OUTCOME_INDEX[point.outcome]] = 1;
    if (point.outcome === 'draw') actualDraws++;

    const pickIndex = point.p.indexOf(Math.max(...point.p));
    if (pickIndex === OUTCOME_INDEX[point.outcome]) correct++;
    if (pickIndex === 1) pickedDraws++;

    const pOutcome = Math.max(epsilon, point.p[OUTCOME_INDEX[point.outcome]]);
    logLossSum += -Math.log(pOutcome);

    for (let k = 0; k < 3; k++) brierSum += (point.p[k] - observed[k]) ** 2;

    // RPS over the ordered outcomes home > draw > away
    let cumP = 0, cumO = 0, rps = 0;
    for (let k = 0; k < 2; k++) {
      cumP += point.p[k];
      cumO += observed[k];
      rps += (cumP - cumO) ** 2;
    }
    rpsSum += rps / 2;

    predictedDrawMass += point.p[1];
  }

  return {
    n,
    accuracy: correct / n,
    logLoss: logLossSum / n,
    brier: brierSum / n,
    rps: rpsSum / n,
    drawShare: {
      predicted: predictedDrawMass / n,
      actual: actualDraws / n,
      pickedDraws,
    },
    homeCalibration: calibrationCurve(
      points.map(pt => pt.p[0]),
      points.map(pt => (pt.outcome === 'home' ? 1 : 0)),
      10,
    ).map(bucket => ({
      range: bucket.binRange,
      count: bucket.count,
      avgForecast: bucket.avgForecast,
      observedRate: bucket.observedRate,
      gap: bucket.gap,
    })),
  };
}

/** Recompute aggregate model metrics over every graded prediction across leagues */
export function aggregateSoccerModelMetrics(results: SoccerLeagueResult[]): ThreeWayMetrics | null {
  const points: GradedPoint3[] = [];
  for (const result of results) {
    for (const record of result.predictions) {
      if (!record.graded) continue;
      points.push({ p: [record.pHome, record.pDraw, record.pAway], outcome: record.outcome });
    }
  }
  return computeThreeWayMetrics(points);
}

export function runSoccerBacktest(
  leagueCode: string,
  fixtures: SoccerFixture[],
  optionOverrides?: Partial<SoccerBacktestOptions>,
): SoccerLeagueResult {
  const options = { ...DEFAULT_SOCCER_OPTIONS, ...optionOverrides };

  const teams = new Map<string, TeamState>();
  function getTeam(id: string): TeamState {
    let team = teams.get(id);
    if (!team) {
      team = {
        matches: 0, goalsFor: 0, goalsAgainst: 0,
        homeMatches: 0, homeGoalsFor: 0, homeGoalsAgainst: 0,
        awayMatches: 0, awayGoalsFor: 0, awayGoalsAgainst: 0,
        playedTotal: 0, playedHome: 0, playedAway: 0,
      };
      teams.set(id, team);
    }
    return team;
  }

  // League scoring state (expanding, with cross-league prior).
  // Real goals anchor the lambda scale and baselines; "effective" goals
  // (xG-blended when available) feed the strength ratios.
  let leagueMatches = 0;
  let leagueHomeGoals = 0;
  let leagueAwayGoals = 0;
  let leagueHomeEffGoals = 0;
  let leagueAwayEffGoals = 0;
  // Expanding outcome frequencies for the baseline
  const outcomeCounts: Record<Outcome, number> = { home: 0, draw: 0, away: 0 };

  const predictions: SoccerPredictionRecord[] = [];
  const modelPoints: GradedPoint3[] = [];
  const frequencyPoints: GradedPoint3[] = [];
  const uniformPoints: GradedPoint3[] = [];
  const counts = { fixtures: fixtures.length, replayed: 0, graded: 0, skippedWarmup: 0 };

  for (const fixture of fixtures) {
    const home = getTeam(fixture.homeTeamId);
    const away = getTeam(fixture.awayTeamId);

    // ---- Predict from prior state ----
    const priorWeight = options.leaguePriorWeight;
    const avgHome = (PRIOR_HOME_GOALS * priorWeight + leagueHomeGoals) / (priorWeight + leagueMatches);
    const avgAway = (PRIOR_AWAY_GOALS * priorWeight + leagueAwayGoals) / (priorWeight + leagueMatches);
    // Effective (xG-blended) league averages normalize the strength ratios;
    // identical to the real averages when xgWeight is 0 or no xG exists
    const avgHomeEff = (PRIOR_HOME_GOALS * priorWeight + leagueHomeEffGoals) / (priorWeight + leagueMatches);
    const avgAwayEff = (PRIOR_AWAY_GOALS * priorWeight + leagueAwayEffGoals) / (priorWeight + leagueMatches);
    const avgPerTeam = (avgHomeEff + avgAwayEff) / 2;

    // Attack/defense multipliers vs league average, shrunk toward neutral 1.0
    function strength(state: TeamState, kind: 'attack' | 'defense'): number {
      if (state.matches === 0 || avgPerTeam <= 0) return 1;
      const perMatch = (kind === 'attack' ? state.goalsFor : state.goalsAgainst) / state.matches;
      const raw = perMatch / avgPerTeam;
      const weight = state.playedTotal / (state.playedTotal + options.strengthShrinkMatches);
      return 1 + (raw - 1) * weight;
    }

    // Side-specific multiplier: rates from only that side's matches,
    // normalized by that side's league average. Falls back to combined when
    // the side sample is thin.
    // sideAvg: league goals per match scored by the side in question.
    function sideStrength(
      state: TeamState,
      kind: 'attack' | 'defense',
      side: 'home' | 'away',
      sideAvg: number,
    ): number {
      const played = side === 'home' ? state.playedHome : state.playedAway;
      if (!options.homeAwaySplit || played < SPLIT_MIN_SIDE_MATCHES || sideAvg <= 0) {
        return strength(state, kind);
      }
      const matches = side === 'home' ? state.homeMatches : state.awayMatches;
      const goals = side === 'home'
        ? (kind === 'attack' ? state.homeGoalsFor : state.homeGoalsAgainst)
        : (kind === 'attack' ? state.awayGoalsFor : state.awayGoalsAgainst);
      if (matches <= 0) return strength(state, kind);
      const raw = (goals / matches) / sideAvg;
      const weight = played / (played + options.strengthShrinkMatches);
      return 1 + (raw - 1) * weight;
    }

    const clamp = (value: number) =>
      Math.min(options.lambdaMax, Math.max(options.lambdaMin, value));
    // Home scoring: home team's home attack × away team's on-the-road defense
    // (goals conceded away are goals scored by home sides → normalize by the
    // home-side effective average). Lambda scale stays on real goals.
    const homeLambda = clamp(avgHome *
      sideStrength(home, 'attack', 'home', avgHomeEff) *
      sideStrength(away, 'defense', 'away', avgHomeEff));
    const awayLambda = clamp(avgAway *
      sideStrength(away, 'attack', 'away', avgAwayEff) *
      sideStrength(home, 'defense', 'home', avgAwayEff));

    const grid = poissonMatchGrid(homeLambda, awayLambda, options.maxGoals);
    let { homeWin, draw, awayWin } = grid;
    const rho = options.dixonColesRho;
    if (rho !== 0 && grid.grid.length > 1) {
      // Dixon-Coles tau on the four low-score cells, then re-sum the grid
      const cells = grid.grid.map(row => [...row]);
      cells[0][0] *= 1 - homeLambda * awayLambda * rho;
      cells[0][1] *= 1 + homeLambda * rho;
      cells[1][0] *= 1 + awayLambda * rho;
      cells[1][1] *= 1 - rho;
      homeWin = 0; draw = 0; awayWin = 0;
      for (let h = 0; h < cells.length; h += 1) {
        for (let a = 0; a < cells[h].length; a += 1) {
          if (h > a) homeWin += cells[h][a];
          else if (h === a) draw += cells[h][a];
          else awayWin += cells[h][a];
        }
      }
    }
    const total = homeWin + draw + awayWin;
    const pHome = homeWin / total;
    const pDraw = draw / total;
    const pAway = awayWin / total;

    const outcome = outcomeOf(fixture.homeScore, fixture.awayScore);
    const graded =
      leagueMatches >= options.minLeagueMatches &&
      home.playedTotal >= options.minPriorMatches &&
      away.playedTotal >= options.minPriorMatches;

    predictions.push({
      fixtureId: fixture.fixtureId,
      date: fixture.date,
      leagueCode,
      homeTeam: fixture.homeTeamName,
      awayTeam: fixture.awayTeamName,
      pHome: Math.round(pHome * 1000) / 1000,
      pDraw: Math.round(pDraw * 1000) / 1000,
      pAway: Math.round(pAway * 1000) / 1000,
      outcome,
      graded,
    });

    if (graded) {
      counts.graded++;
      modelPoints.push({ p: [pHome, pDraw, pAway], outcome });

      const seen = outcomeCounts.home + outcomeCounts.draw + outcomeCounts.away;
      frequencyPoints.push({
        p: seen > 0
          ? [outcomeCounts.home / seen, outcomeCounts.draw / seen, outcomeCounts.away / seen]
          : [1 / 3, 1 / 3, 1 / 3],
        outcome,
      });
      uniformPoints.push({ p: [1 / 3, 1 / 3, 1 / 3], outcome });
    } else {
      counts.skippedWarmup++;
    }

    // ---- Update state ----
    // Decayed accumulation (identical to plain sums when decay = 1); side
    // sums decay on that side's matches only. Team strengths accumulate
    // effective goals (xG-blended when available); grading and lambda scale
    // always use the real score.
    const decay = options.decay;
    const w = options.xgWeight;
    const effHome = fixture.homeXg != null && w > 0
      ? w * fixture.homeXg + (1 - w) * fixture.homeScore
      : fixture.homeScore;
    const effAway = fixture.awayXg != null && w > 0
      ? w * fixture.awayXg + (1 - w) * fixture.awayScore
      : fixture.awayScore;

    home.matches = decay * home.matches + 1;
    home.goalsFor = decay * home.goalsFor + effHome;
    home.goalsAgainst = decay * home.goalsAgainst + effAway;
    home.homeMatches = decay * home.homeMatches + 1;
    home.homeGoalsFor = decay * home.homeGoalsFor + effHome;
    home.homeGoalsAgainst = decay * home.homeGoalsAgainst + effAway;
    home.playedTotal++;
    home.playedHome++;

    away.matches = decay * away.matches + 1;
    away.goalsFor = decay * away.goalsFor + effAway;
    away.goalsAgainst = decay * away.goalsAgainst + effHome;
    away.awayMatches = decay * away.awayMatches + 1;
    away.awayGoalsFor = decay * away.awayGoalsFor + effAway;
    away.awayGoalsAgainst = decay * away.awayGoalsAgainst + effHome;
    away.playedTotal++;
    away.playedAway++;

    leagueMatches++;
    leagueHomeGoals += fixture.homeScore;
    leagueAwayGoals += fixture.awayScore;
    leagueHomeEffGoals += effHome;
    leagueAwayEffGoals += effAway;
    outcomeCounts[outcome]++;
    counts.replayed++;
  }

  const totalOutcomes = outcomeCounts.home + outcomeCounts.draw + outcomeCounts.away;
  return {
    leagueCode,
    counts,
    actualRates: totalOutcomes > 0
      ? {
          home: outcomeCounts.home / totalOutcomes,
          draw: outcomeCounts.draw / totalOutcomes,
          away: outcomeCounts.away / totalOutcomes,
        }
      : { home: 0, draw: 0, away: 0 },
    model: computeThreeWayMetrics(modelPoints),
    leagueFrequencyBaseline: computeThreeWayMetrics(frequencyPoints),
    uniformBaseline: computeThreeWayMetrics(uniformPoints),
    predictions,
  };
}
