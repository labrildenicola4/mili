// Walk-forward backtest engine
//
// Replays finished games in chronological order. For each game it predicts
// from state built ONLY from earlier games, grades the prediction, then
// updates state with the result. No-lookahead holds by construction: the
// prediction for game i is identical whether the engine runs on games[0..i]
// or the full list (see scripts/backtest-selftest.mjs, which asserts this).
//
// The model under test mirrors src/lib/model/predictor.ts and the Elo engine
// in src/lib/analytics.ts:
//   - Elo source: same K factors, home advantages, margin-of-victory
//     multiplier, and integer rounding as getEloRatings — computed
//     incrementally instead of over the full table.
//   - Regression source: fitLogistic on the same base feature set the
//     production model trains on ([eloDiff, momentumDiff, marginDiff,
//     pythLuckDiff]), refit periodically on a trailing window of
//     prediction-time feature snapshots (production trains on end-of-window
//     stats, which leaks; the walk-forward fit is the honest equivalent).
//   - Ensemble: production weights (Elo 0.4, regression 0.35), renormalized.
//     The market source (weight 0.35) never activates because historical odds
//     were not captured — reports should say so.
//
// Differences from production, on purpose:
//   - Teams are keyed by ESPN team id (exact), not fuzzy name matching.
//     This measures the model math, not the name-resolution layer.
//   - Neutral-site games get no home-court Elo bonus in the prediction,
//     matching the Elo update rule in getEloRatings (predictGame currently
//     always adds the bonus).

import { fitLogistic, predictLogistic, type LogisticRegressionModel } from '../math';
import { pythagoreanExpectation } from '../metrics/common';
import { getSourceWeights } from '../model/weights';
import type {
  BacktestGame, BacktestOptions, EnsembleWeights, PredictionRecord, SportBacktestResult,
} from './types';
import { computeSourceMetrics, monthlySlices } from './metrics';

// Constants mirrored from src/lib/analytics.ts (keyed by sport_type there)
// and src/lib/model/predictor.ts (keyed by sport key). Keep in sync.
const SPORT_TYPE_MAP: Record<string, string> = {
  nba: 'basketball_nba', nfl: 'football_nfl', mlb: 'baseball',
  ncaab: 'basketball', cfb: 'football_college', nhl: 'hockey_nhl',
};

const ELO_K_FACTORS: Record<string, number> = {
  nba: 20, nfl: 25, mlb: 8, ncaab: 20, cfb: 30, nhl: 15,
};

const ELO_HOME_ADVANTAGE: Record<string, number> = {
  nba: 65, nfl: 50, mlb: 30, ncaab: 65, cfb: 75, nhl: 40,
};

const BASE_ELO = 1500;

export const BASE_FEATURE_NAMES = ['eloDiff', 'momentumDiff', 'marginDiff', 'pythLuckDiff'];

export const DEFAULT_OPTIONS: BacktestOptions = {
  minPriorGames: 5,
  regression: {
    enabled: true,
    minTrainingRows: 50,   // production: needs 50 games before training
    maxTrainingRows: 500,  // production: trains on last 500 games
    refitEvery: 50,
    maxIter: 25,           // production: fitLogistic({ maxIter: 25 })
    features: BASE_FEATURE_NAMES,
  },
};

interface TeamState {
  name: string;
  elo: number;
  eloHistory: number[];    // Elo after each completed game
  gamesPlayed: number;
  wins: number;
  pf: number;
  pa: number;
  marginSum: number;
  lastGameDate: string;    // for offseason-gap detection
  // Welford running variance of game margins (scoring consistency)
  marginMean: number;
  marginM2: number;
  // Close-game record (one-score games; threshold set per sport)
  oneScoreGames: number;
  oneScoreWins: number;
}

/** Sample stddev of a team's margins from its Welford accumulators */
function marginStdDev(team: TeamState): number {
  if (team.gamesPlayed < 2) return 0;
  return Math.sqrt(team.marginM2 / (team.gamesPlayed - 1));
}

/** Close-game win rate; 0.5 (league-neutral) until any close games exist */
function oneScoreWinPct(team: TeamState): number {
  if (team.oneScoreGames === 0) return 0.5;
  return team.oneScoreWins / team.oneScoreGames;
}

/** "One score" margin per sport (production nfl.ts uses 8 points) */
const ONE_SCORE_MARGIN: Record<string, number> = {
  nfl: 8, cfb: 8, nba: 5, ncaab: 5, mlb: 1, nhl: 1,
};

function daysBetween(fromISO: string, toISO: string): number {
  return Math.round((Date.parse(toISO) - Date.parse(fromISO)) / 86_400_000);
}

/** Elo change over the trailing window, as getEloRatings computes recentForm */
function recentForm(team: TeamState): number {
  const hist = team.eloHistory;
  if (hist.length < 5) return 0;
  return team.elo - hist[hist.length - 5];
}

/** wins − Pythagorean expected wins, same rounding as the production helper */
function pythLuck(team: TeamState, sport: string): number {
  if (team.gamesPlayed === 0) return 0;
  const pyth = pythagoreanExpectation(team.pf, team.pa, team.gamesPlayed, sport);
  return team.wins - pyth.expectedWins;
}

/** Production rounds each source to 0.1% before ensembling — replicate exactly */
function roundProb(p: number): number {
  return Math.round(p * 1000) / 1000;
}

function clampProb(p: number): number {
  return Math.min(1 - 1e-9, Math.max(1e-9, p));
}

export function runWalkForwardBacktest(
  sport: string,
  games: BacktestGame[],
  optionOverrides?: Partial<BacktestOptions> & { regression?: Partial<BacktestOptions['regression']> },
): SportBacktestResult {
  const sportType = SPORT_TYPE_MAP[sport];
  if (!sportType) throw new Error(`Unknown sport: ${sport}`);

  const options: BacktestOptions = {
    minPriorGames: optionOverrides?.minPriorGames ?? DEFAULT_OPTIONS.minPriorGames,
    regression: { ...DEFAULT_OPTIONS.regression, ...optionOverrides?.regression },
    ensembleWeights: optionOverrides?.ensembleWeights,
    seasonRegression: optionOverrides?.seasonRegression,
  };
  // Ensemble mirrors production: per-sport measured weights unless overridden
  const prodWeights = getSourceWeights(sport);
  const blend: EnsembleWeights = options.ensembleWeights ?? {
    elo: prodWeights.elo,
    regression: prodWeights.regression,
  };
  const featureNames = options.regression.features;

  const K = ELO_K_FACTORS[sport] ?? 20;
  const homeAdv = ELO_HOME_ADVANTAGE[sport] ?? 50;

  const teams = new Map<string, TeamState>();
  function getTeam(id: string | null | undefined, name: string): TeamState {
    const key = (id && String(id).trim()) || `name:${name.trim().toLowerCase()}`;
    let team = teams.get(key);
    if (!team) {
      team = {
        name, elo: BASE_ELO, eloHistory: [], gamesPlayed: 0, wins: 0,
        pf: 0, pa: 0, marginSum: 0, lastGameDate: '',
        marginMean: 0, marginM2: 0, oneScoreGames: 0, oneScoreWins: 0,
      };
      teams.set(key, team);
    }
    return team;
  }
  const oneScoreMargin = ONE_SCORE_MARGIN[sport] ?? 5;

  const seasonRegression = options.seasonRegression;
  /** Regress a team toward 1500 across an offseason gap (before predicting) */
  function applySeasonRegression(team: TeamState, gameDate: string): void {
    if (!seasonRegression?.enabled || !team.lastGameDate) return;
    if (daysBetween(team.lastGameDate, gameDate) <= seasonRegression.gapDays) return;
    team.elo = seasonRegression.retain * team.elo + (1 - seasonRegression.retain) * BASE_ELO;
    team.eloHistory = []; // recent form does not survive an offseason
  }

  // Regression state: rows accumulate as the walk advances; the model refits
  // on a trailing window every refitEvery rows. Rows only exist for games
  // past the warm-up gate so the fit sees the same distribution it predicts.
  const trainX: number[][] = [];
  const trainY: number[] = [];
  let model: LogisticRegressionModel | null = null;
  let rowsAtLastFit = -1;
  let refits = 0;

  // Expanding home-rate climatology (non-tie replayed games so far)
  let baseHomeWins = 0;
  let baseGames = 0;

  const predictions: PredictionRecord[] = [];
  const counts = {
    totalGames: games.length,
    replayed: 0,
    skippedNoScore: 0,
    ties: 0,
    graded: 0,
    skippedWarmup: 0,
  };

  for (const game of games) {
    const homeScore = game.homeScore ?? 0;
    const awayScore = game.awayScore ?? 0;

    // getEloRatings skips score-less rows entirely
    if (homeScore === 0 && awayScore === 0) {
      counts.skippedNoScore++;
      continue;
    }

    const home = getTeam(game.homeTeamId, game.homeTeamName);
    const away = getTeam(game.awayTeamId, game.awayTeamName);
    applySeasonRegression(home, game.date);
    applySeasonRegression(away, game.date);
    const neutral = game.neutralSite === true;
    const advantage = neutral ? 0 : homeAdv;

    // ---- Predict from pre-game state ----

    // Refit check happens before the prediction and depends only on the row
    // count from earlier games, so prefix invariance is preserved.
    const reg = options.regression;
    if (
      reg.enabled &&
      trainX.length >= reg.minTrainingRows &&
      (model === null || trainX.length - rowsAtLastFit >= reg.refitEvery)
    ) {
      const start = Math.max(0, trainX.length - reg.maxTrainingRows);
      try {
        model = fitLogistic(trainX.slice(start), trainY.slice(start), {
          featureNames,
          maxIter: reg.maxIter,
        });
        refits++;
      } catch {
        // Singular fit — keep the previous model (production returns null)
      }
      rowsAtLastFit = trainX.length;
    }

    // Named feature values; unnamed lookups (extras not present) read as 0.
    // marginStdDevDiff / oneScoreWinPctDiff are the sport-specific features
    // production computes but never trains on — here they are walk-forward
    // and available to any variant's feature list.
    const featureValues: Record<string, number> = {
      eloDiff: home.elo + advantage - away.elo,
      momentumDiff: recentForm(home) - recentForm(away),
      marginDiff:
        (home.gamesPlayed > 0 ? home.marginSum / home.gamesPlayed : 0) -
        (away.gamesPlayed > 0 ? away.marginSum / away.gamesPlayed : 0),
      pythLuckDiff: pythLuck(home, sport) - pythLuck(away, sport),
      marginStdDevDiff: marginStdDev(home) - marginStdDev(away),
      oneScoreWinPctDiff: oneScoreWinPct(home) - oneScoreWinPct(away),
      ...game.extras,
    };
    const features = featureNames.map(name => featureValues[name] ?? 0);

    const pEloRaw = 1 / (1 + Math.pow(10, (away.elo - (home.elo + advantage)) / 400));
    const pElo = roundProb(pEloRaw);

    let pReg: number | null = null;
    if (model) {
      try {
        const prediction = predictLogistic(model, features);
        if (Number.isFinite(prediction.probability)) {
          pReg = roundProb(prediction.probability);
        }
      } catch {
        pReg = null;
      }
    }

    // Ensemble with per-sport weights, renormalized over available sources.
    // The regression source is still measured even when its blend weight is 0.
    let pEnsemble: number;
    if (pReg != null && blend.regression > 0) {
      const total = blend.elo + blend.regression;
      pEnsemble = (pElo * blend.elo + pReg * blend.regression) / total;
    } else {
      pEnsemble = pElo;
    }
    pEnsemble = roundProb(pEnsemble);

    const pHomeBase = baseGames > 0 ? roundProb(baseHomeWins / baseGames) : 0.5;

    const homeWon = homeScore > awayScore;
    const tie = homeScore === awayScore;
    const pastWarmup =
      home.gamesPlayed >= options.minPriorGames &&
      away.gamesPlayed >= options.minPriorGames;
    const graded = pastWarmup && !tie;

    if (tie) counts.ties++;
    else if (!pastWarmup) counts.skippedWarmup++;
    if (graded) counts.graded++;

    predictions.push({
      gameId: game.gameId,
      date: game.date,
      homeTeam: game.homeTeamName,
      awayTeam: game.awayTeamName,
      neutralSite: neutral,
      pElo,
      pReg,
      pEnsemble,
      pHomeBase,
      homeWon,
      tie,
      graded,
      homePriorGames: home.gamesPlayed,
      awayPriorGames: away.gamesPlayed,
    });

    // ---- Accumulate the training row (post-prediction, pre-update) ----
    // Ties train as label 0, matching production's y = homeScore > awayScore.
    if (reg.enabled && pastWarmup) {
      trainX.push(features);
      trainY.push(homeWon ? 1 : 0);
    }

    // ---- Update state with the result (exact getEloRatings math) ----
    const expectedHome = 1 / (1 + Math.pow(10, (away.elo - (home.elo + advantage)) / 400));
    const margin = Math.abs(homeScore - awayScore);
    const movMultiplier = Math.log(Math.max(margin, 1) + 1) * 0.7 + 0.6;
    const homeChange = Math.round(K * movMultiplier * ((homeWon ? 1 : 0) - expectedHome));

    home.elo += homeChange;
    away.elo -= homeChange;
    home.eloHistory.push(home.elo);
    away.eloHistory.push(away.elo);

    home.gamesPlayed++;
    away.gamesPlayed++;
    if (homeWon) home.wins++;
    else if (!tie) away.wins++;
    // Ties: getEloRatings counts them as away wins in the W/L record; the
    // walk-forward record keeps them out of both teams' win counts, but the
    // Elo transfer above already matches production (actualHome = 0).
    home.pf += homeScore; home.pa += awayScore;
    away.pf += awayScore; away.pa += homeScore;
    home.marginSum += homeScore - awayScore;
    away.marginSum += awayScore - homeScore;
    for (const [team, margin] of [[home, homeScore - awayScore], [away, awayScore - homeScore]] as [TeamState, number][]) {
      // Welford update (gamesPlayed was already incremented above)
      const delta = margin - team.marginMean;
      team.marginMean += delta / team.gamesPlayed;
      team.marginM2 += delta * (margin - team.marginMean);
      if (Math.abs(margin) <= oneScoreMargin && margin !== 0) {
        team.oneScoreGames++;
        if (margin > 0) team.oneScoreWins++;
      }
    }
    home.lastGameDate = game.date;
    away.lastGameDate = game.date;

    counts.replayed++;
    if (!tie) {
      baseGames++;
      if (homeWon) baseHomeWins++;
    }
  }

  // ---- Grade each source over the games it covers ----
  const gradedRecords = predictions.filter(p => p.graded);
  const outcome = (p: PredictionRecord) => (p.homeWon ? 1 : 0) as 0 | 1;

  const eloPoints = gradedRecords.map(p => ({ p: p.pElo, won: outcome(p) }));
  const regPoints = gradedRecords
    .filter(p => p.pReg != null)
    .map(p => ({ p: p.pReg as number, won: outcome(p) }));
  const ensemblePoints = gradedRecords.map(p => ({ p: p.pEnsemble, won: outcome(p) }));
  const basePoints = gradedRecords.map(p => ({ p: clampProb(p.pHomeBase), won: outcome(p) }));

  const finalRatings = Array.from(teams.values())
    .filter(t => t.gamesPlayed >= 3)
    .sort((a, b) => b.elo - a.elo)
    .map(t => ({ name: t.name, elo: Math.round(t.elo), gamesPlayed: t.gamesPlayed, wins: t.wins }));

  return {
    sport,
    sportType,
    options,
    counts,
    homeWinRate: baseGames > 0 ? baseHomeWins / baseGames : 0,
    sources: {
      elo: computeSourceMetrics(eloPoints),
      regression: computeSourceMetrics(regPoints),
      ensemble: computeSourceMetrics(ensemblePoints),
      homeBaseline: computeSourceMetrics(basePoints),
    },
    regressionInfo: {
      refits,
      trainingRows: trainX.length,
      coverage: regPoints.length,
    },
    monthly: monthlySlices(gradedRecords),
    finalRatings,
    predictions,
  };
}
