// MLB hitter projections — per-PA shrunk rates x expected plate appearances,
// walk-forward honest, with platoon awareness (vs the opposing starter's
// throwing hand).
//
// Targets are the prop staples: hits, total bases, home runs per game.
// Rates shrink toward league by PA using stabilization-sized constants;
// platoon rates shrink toward the hitter's OWN overall rate (a platoon split
// is a small-sample correction on top of true talent, not a separate skill).
// Prop probabilities use a dispersion-matched Poisson/binomial mixture for
// hit and HR counts, and a compound hits-times-singles-fraction model for
// the TB 1.5 line — both grid-picked on prop Brier and calibration.
//
// Everything is walk-forward: a projection consumes only games strictly
// before its date, and the backtest grades against actual lines plus the fan
// baseline (the hitter's own season-to-date per-game averages).

import { mean, poissonCDF, binomialAtLeastFractionalN, calibrationCurve } from '../math';
import type { CalibrationBin } from '../backtest/types';
import { inGradeWindow, type GradeWindow, type ProbableStart } from './pitcher';

export interface HitterAppearance {
  batterId: number;
  gamePk: number;
  date: string;          // YYYY-MM-DD
  teamId: number | null;
  pa: number;
  hits: number;
  singles: number;
  totalBases: number;
  homeRuns: number;
}

export type Hand = 'L' | 'R' | 'S';

export interface HitterProjectionOptions {
  /** Per-game recency decay on hitter sums */
  decay: number;
  /** Shrinkage PA toward league rates */
  hitShrinkPA: number;
  tbShrinkPA: number;
  hrShrinkPA: number;
  /** Shrinkage games for expected PA per game */
  paShrinkGames: number;
  /** Platoon: blend vs-hand rates (0 = off) shrunk by this many PA toward the hitter's overall rate */
  platoonShrinkPA: number;
  usePlatoon: boolean;
  /**
   * Weight on the binomial(PA, rate) count model for hits/HR props; the
   * remainder stays Poisson (a probability mixture of the two counts).
   * Hits are measured under-dispersed vs Poisson (Var/Mean 0.91), but a
   * fixed-PA binomial over-corrects (1 - p = 0.76) because game-to-game PA
   * and matchup variance add dispersion back. The mixture's Var/Mean is
   * 1 - w*p, so dispersion-matching predicts w = 0.375; the grid decides.
   * TB props stay Poisson at any weight — one PA can be worth 1-4 bases,
   * so TB is not a Bernoulli count.
   */
  binomialWeight: number;
  /**
   * Compound TB O1.5 model: P(TB >= 2) = P(H >= 1) - P(H = 1) * P(single | hit),
   * an exact identity (a no-hit game has 0 TB; a multi-hit game always has 2+)
   * given the hit-count model and the hitter's shrunk singles-per-hit rate.
   * Off = Poisson on the projected TB mean.
   */
  tbCompound: boolean;
  minPriorGames: number;
  minLeaguePA: number;
}

/**
 * Defaults = walk-forward winners (Aug 2026, 73,461 graded hitter-games):
 * hits MAE 0.6843 and TB MAE 1.3145 both beat the fan baseline (0.6874 /
 * 1.3200); platoon earns its seat on TB/HR. HR MAE nominally trails the fan
 * baseline — MAE rewards always-guessing-low on rare events; the HR prop
 * Brier is the honest metric there.
 *
 * Count model (grid-picked): binomialWeight 0.375 — pure Poisson leaves
 * 30-50% forecasts ~6 points hot (hits Var/Mean 0.91), pure binomial
 * over-corrects to a hot 50-60% bin; the mixture's Var/Mean is 1 - w*p, and
 * the dispersion-matched w=0.375 also won the Brier grid. tbCompound fixed
 * the worst prop: TB O1.5 Brier 0.2240 -> 0.2187, and every calibration bin
 * with n > 1000 landed within 1.1 points (was ~6 hot in 30-50%).
 */
export const DEFAULT_HITTER_OPTIONS: HitterProjectionOptions = {
  decay: 0.99,
  hitShrinkPA: 200,
  tbShrinkPA: 200,
  hrShrinkPA: 170,
  paShrinkGames: 5,
  platoonShrinkPA: 120,
  usePlatoon: true,
  binomialWeight: 0.375,
  tbCompound: true,
  minPriorGames: 15,
  minLeaguePA: 5000,
};

export interface HitterProjection {
  expectedPA: number;
  projectedHits: number;
  projectedTotalBases: number;
  projectedHomeRuns: number;
  /** Over-probabilities for staple prop lines (see binomialWeight/tbCompound) */
  overProbabilities: {
    hits_0_5: number;
    hits_1_5: number;
    totalBases_1_5: number;
    homeRun: number;      // P(HR >= 1)
  };
  vsHand: Hand | null;    // opposing starter hand used (null = overall rates)
  priorGames: number;
}

interface RateSums { pa: number; hits: number; singles: number; tb: number; hr: number }

interface HitterState {
  overall: RateSums;      // decayed
  vsL: RateSums;          // decayed, games where the opposing starter threw L
  vsR: RateSums;
  gamesW: number;         // decayed game count (with PA > 0)
  paW: number;
  games: number;          // undecayed (gating)
  seasonPA: number;       // fan-baseline inputs (undecayed)
  seasonHits: number;
  seasonTB: number;
  seasonHR: number;
  seasonGames: number;
}

function emptySums(): RateSums {
  return { pa: 0, hits: 0, singles: 0, tb: 0, hr: 0 };
}

export class HitterProjectionTracker {
  private appearances: Array<HitterAppearance & { starterHand: Hand | null }>;
  private cursor = 0;
  private hitters = new Map<number, HitterState>();
  private league = { pa: 0, hits: 0, singles: 0, tb: 0, hr: 0, games: 0 };
  private options: HitterProjectionOptions;
  private pitcherHand: Map<number, Hand>;

  constructor(
    appearances: HitterAppearance[],
    probables: ProbableStart[],
    pitcherHand: Map<number, Hand>,
    options?: Partial<HitterProjectionOptions>,
  ) {
    this.options = { ...DEFAULT_HITTER_OPTIONS, ...options };
    this.pitcherHand = pitcherHand;

    // Opposing starter's hand per appearance: the batter's team decides which
    // side of the probables pairing they faced
    const gameByPk = new Map(probables.map(p => [p.gamePk, p]));
    this.appearances = appearances
      .map(appearance => {
        const game = gameByPk.get(appearance.gamePk);
        let starterHand: Hand | null = null;
        if (game && appearance.teamId != null) {
          const starterId = appearance.teamId === game.awayTeamId
            ? game.homeProbId
            : appearance.teamId === game.homeTeamId
              ? game.awayProbId
              : null;
          starterHand = (starterId != null && this.pitcherHand.get(starterId)) || null;
        }
        return { ...appearance, starterHand };
      })
      .sort((a, b) => a.date.localeCompare(b.date) || a.gamePk - b.gamePk);
  }

  /** Consume all appearances strictly before `date` */
  advanceTo(date: string): void {
    const { decay } = this.options;
    while (this.cursor < this.appearances.length && this.appearances[this.cursor].date < date) {
      const appearance = this.appearances[this.cursor++];
      if (!Number.isFinite(appearance.pa) || appearance.pa <= 0) continue;

      let hitter = this.hitters.get(appearance.batterId);
      if (!hitter) {
        hitter = {
          overall: emptySums(), vsL: emptySums(), vsR: emptySums(),
          gamesW: 0, paW: 0, games: 0,
          seasonPA: 0, seasonHits: 0, seasonTB: 0, seasonHR: 0, seasonGames: 0,
        };
        this.hitters.set(appearance.batterId, hitter);
      }

      const applyDecay = (sums: RateSums) => {
        sums.pa *= decay; sums.hits *= decay; sums.singles *= decay; sums.tb *= decay; sums.hr *= decay;
      };
      const add = (sums: RateSums) => {
        sums.pa += appearance.pa;
        sums.hits += appearance.hits;
        sums.singles += appearance.singles;
        sums.tb += appearance.totalBases;
        sums.hr += appearance.homeRuns;
      };

      applyDecay(hitter.overall);
      applyDecay(hitter.vsL);
      applyDecay(hitter.vsR);
      add(hitter.overall);
      if (appearance.starterHand === 'L') add(hitter.vsL);
      else if (appearance.starterHand === 'R') add(hitter.vsR);

      hitter.gamesW = decay * hitter.gamesW + 1;
      hitter.paW = decay * hitter.paW + appearance.pa;
      hitter.games += 1;
      hitter.seasonPA += appearance.pa;
      hitter.seasonHits += appearance.hits;
      hitter.seasonTB += appearance.totalBases;
      hitter.seasonHR += appearance.homeRuns;
      hitter.seasonGames += 1;

      this.league.pa += appearance.pa;
      this.league.hits += appearance.hits;
      this.league.singles += appearance.singles;
      this.league.tb += appearance.totalBases;
      this.league.hr += appearance.homeRuns;
      this.league.games += 1;
    }
  }

  leagueReady(): boolean {
    return this.league.pa >= this.options.minLeaguePA;
  }

  priorGames(batterId: number): number {
    return this.hitters.get(batterId)?.games ?? 0;
  }

  /** Fan baseline: the hitter's own unshrunk season-to-date per-game averages */
  naive(batterId: number): { hits: number; tb: number; hr: number } | null {
    const hitter = this.hitters.get(batterId);
    if (!hitter || hitter.seasonGames === 0) return null;
    return {
      hits: hitter.seasonHits / hitter.seasonGames,
      tb: hitter.seasonTB / hitter.seasonGames,
      hr: hitter.seasonHR / hitter.seasonGames,
    };
  }

  leaguePerGame(): { hits: number; tb: number; hr: number } {
    const games = Math.max(1, this.league.games);
    return {
      hits: this.league.hits / games,
      tb: this.league.tb / games,
      hr: this.league.hr / games,
    };
  }

  /** P(count >= k) as a binomialWeight mixture of binomial(PA, rate) and Poisson(mean) */
  private mixedAtLeast(k: number, meanCount: number, expectedPA: number, rate: number): number {
    const poisson = 1 - poissonCDF(k - 1, meanCount);
    const w = this.options.binomialWeight;
    if (w <= 0) return poisson;
    const binomial = binomialAtLeastFractionalN(k, expectedPA, rate);
    return w * binomial + (1 - w) * poisson;
  }

  /** Shrinkage hits for the singles-per-hit fraction in the compound TB model */
  private static readonly SINGLES_SHRINK_HITS = 100;

  private tbOver1_5(
    hitter: HitterState, projectedHits: number, projectedTotalBases: number,
    expectedPA: number, hitRate: number,
  ): number {
    if (!this.options.tbCompound) return 1 - poissonCDF(1, projectedTotalBases);
    const pGe1 = this.mixedAtLeast(1, projectedHits, expectedPA, hitRate);
    const pGe2 = this.mixedAtLeast(2, projectedHits, expectedPA, hitRate);
    const leagueSingleFraction = this.league.hits > 0 ? this.league.singles / this.league.hits : 0.65;
    const shrink = HitterProjectionTracker.SINGLES_SHRINK_HITS;
    const singleFraction = (hitter.overall.singles + shrink * leagueSingleFraction)
      / (hitter.overall.hits + shrink);
    // P(TB >= 2) = P(H >= 1) - P(H = 1) * P(single | hit): exact given the
    // count model — 0 hits is 0 TB, 2+ hits is always 2+ TB
    return pGe1 - (pGe1 - pGe2) * singleFraction;
  }

  project(batterId: number, opposingStarterId: number | null): HitterProjection | null {
    const hitter = this.hitters.get(batterId);
    if (!hitter || !this.leagueReady()) return null;

    const {
      hitShrinkPA, tbShrinkPA, hrShrinkPA, paShrinkGames,
      usePlatoon, platoonShrinkPA,
    } = this.options;

    const leagueHitRate = this.league.hits / this.league.pa;
    const leagueTBRate = this.league.tb / this.league.pa;
    const leagueHRRate = this.league.hr / this.league.pa;
    const leaguePAPerGame = this.league.pa / Math.max(1, this.league.games);

    // Expected PA: decayed per-game average shrunk toward league
    const gamesW = Math.max(hitter.gamesW, 1e-6);
    const shrinkPA = gamesW / (gamesW + paShrinkGames);
    const expectedPA = shrinkPA * (hitter.paW / gamesW) + (1 - shrinkPA) * leaguePAPerGame;

    // Overall shrunk rates
    const shrunk = (sums: RateSums, pick: (s: RateSums) => number, leagueRate: number, c: number) =>
      (pick(sums) + c * leagueRate) / (sums.pa + c);
    let hitRate = shrunk(hitter.overall, s => s.hits, leagueHitRate, hitShrinkPA);
    let tbRate = shrunk(hitter.overall, s => s.tb, leagueTBRate, tbShrinkPA);
    let hrRate = shrunk(hitter.overall, s => s.hr, leagueHRRate, hrShrinkPA);

    // Platoon: vs-hand sums shrink toward the hitter's own overall rate
    let vsHand: Hand | null = null;
    if (usePlatoon && opposingStarterId != null) {
      const hand = this.pitcherHand.get(opposingStarterId);
      if (hand === 'L' || hand === 'R') {
        vsHand = hand;
        const sums = hand === 'L' ? hitter.vsL : hitter.vsR;
        hitRate = (sums.hits + platoonShrinkPA * hitRate) / (sums.pa + platoonShrinkPA);
        tbRate = (sums.tb + platoonShrinkPA * tbRate) / (sums.pa + platoonShrinkPA);
        hrRate = (sums.hr + platoonShrinkPA * hrRate) / (sums.pa + platoonShrinkPA);
      }
    }

    const projectedHits = expectedPA * hitRate;
    const projectedTotalBases = expectedPA * tbRate;
    const projectedHomeRuns = expectedPA * hrRate;

    return {
      expectedPA,
      projectedHits,
      projectedTotalBases,
      projectedHomeRuns,
      overProbabilities: {
        hits_0_5: this.mixedAtLeast(1, projectedHits, expectedPA, hitRate),
        hits_1_5: this.mixedAtLeast(2, projectedHits, expectedPA, hitRate),
        totalBases_1_5: this.tbOver1_5(hitter, projectedHits, projectedTotalBases, expectedPA, hitRate),
        homeRun: this.mixedAtLeast(1, projectedHomeRuns, expectedPA, hrRate),
      },
      vsHand,
      priorGames: hitter.games,
    };
  }
}

// ============================================================
// Walk-forward backtest
// ============================================================

export interface HitterBacktestResult {
  variant: string;
  options: HitterProjectionOptions;
  counts: { appearances: number; graded: number; skippedWarmup: number; platoonKnown: number };
  hits: { mae: number; naiveMae: number; leagueMae: number };
  totalBases: { mae: number; naiveMae: number; leagueMae: number };
  homeRuns: { mae: number; naiveMae: number; leagueMae: number };
  propBrier: number;
  propBrierByType: { hits_0_5: number; hits_1_5: number; totalBases_1_5: number; homeRun: number };
  propCalibration: CalibrationBin[];
  hitsDispersionRatio: number;
}

export function runHitterBacktest(
  appearances: HitterAppearance[],
  probables: ProbableStart[],
  pitcherHand: Map<number, Hand>,
  variant = 'platoon',
  optionOverrides?: Partial<HitterProjectionOptions>,
  gradeWindow?: GradeWindow,
): HitterBacktestResult {
  const options = { ...DEFAULT_HITTER_OPTIONS, ...optionOverrides };
  const tracker = new HitterProjectionTracker(appearances, probables, pitcherHand, options);
  const gameByPk = new Map(probables.map(p => [p.gamePk, p]));
  const sorted = [...appearances].sort((a, b) => a.date.localeCompare(b.date) || a.gamePk - b.gamePk);

  const counts = { appearances: sorted.length, graded: 0, skippedWarmup: 0, platoonKnown: 0 };
  const errs = { hits: [] as number[], tb: [] as number[], hr: [] as number[] };
  const naiveErrs = { hits: [] as number[], tb: [] as number[], hr: [] as number[] };
  const leagueErrs = { hits: [] as number[], tb: [] as number[], hr: [] as number[] };
  const actualHits: number[] = [];
  const projectedHits: number[] = [];
  const propForecasts: number[] = [];
  const propOutcomes: number[] = [];

  for (const appearance of sorted) {
    tracker.advanceTo(appearance.date);
    if (!inGradeWindow(appearance.date, gradeWindow)) continue;
    if (appearance.pa <= 0) continue;
    if (tracker.priorGames(appearance.batterId) < options.minPriorGames || !tracker.leagueReady()) {
      counts.skippedWarmup += 1;
      continue;
    }

    // The opposing starter, from the probables pairing
    const game = gameByPk.get(appearance.gamePk);
    let starterId: number | null = null;
    if (game && appearance.teamId != null) {
      starterId = appearance.teamId === game.awayTeamId ? game.homeProbId
        : appearance.teamId === game.homeTeamId ? game.awayProbId : null;
    }

    const projection = tracker.project(appearance.batterId, starterId);
    const naive = tracker.naive(appearance.batterId);
    if (!projection || !naive) {
      counts.skippedWarmup += 1;
      continue;
    }
    if (projection.vsHand != null) counts.platoonKnown += 1;

    counts.graded += 1;
    const league = tracker.leaguePerGame();
    errs.hits.push(Math.abs(projection.projectedHits - appearance.hits));
    errs.tb.push(Math.abs(projection.projectedTotalBases - appearance.totalBases));
    errs.hr.push(Math.abs(projection.projectedHomeRuns - appearance.homeRuns));
    naiveErrs.hits.push(Math.abs(naive.hits - appearance.hits));
    naiveErrs.tb.push(Math.abs(naive.tb - appearance.totalBases));
    naiveErrs.hr.push(Math.abs(naive.hr - appearance.homeRuns));
    leagueErrs.hits.push(Math.abs(league.hits - appearance.hits));
    leagueErrs.tb.push(Math.abs(league.tb - appearance.totalBases));
    leagueErrs.hr.push(Math.abs(league.hr - appearance.homeRuns));

    actualHits.push(appearance.hits);
    projectedHits.push(projection.projectedHits);
    propForecasts.push(
      projection.overProbabilities.hits_0_5,
      projection.overProbabilities.hits_1_5,
      projection.overProbabilities.totalBases_1_5,
      projection.overProbabilities.homeRun,
    );
    propOutcomes.push(
      appearance.hits > 0.5 ? 1 : 0,
      appearance.hits > 1.5 ? 1 : 0,
      appearance.totalBases > 1.5 ? 1 : 0,
      appearance.homeRuns >= 1 ? 1 : 0,
    );
  }

  const meanActualHits = mean(actualHits);
  const varActualHits = actualHits.length > 1
    ? actualHits.reduce((s, v) => s + (v - meanActualHits) ** 2, 0) / (actualHits.length - 1)
    : 0;
  const propBrier = propForecasts.length
    ? propForecasts.reduce((s, p, i) => s + (p - propOutcomes[i]) ** 2, 0) / propForecasts.length
    : 0;
  // Forecasts were pushed in a fixed 4-cycle: hits_0_5, hits_1_5, totalBases_1_5, homeRun
  const brierOfStride = (offset: number) => {
    let sum = 0;
    let n = 0;
    for (let i = offset; i < propForecasts.length; i += 4) {
      sum += (propForecasts[i] - propOutcomes[i]) ** 2;
      n += 1;
    }
    return n ? sum / n : 0;
  };

  return {
    variant,
    options,
    counts,
    hits: { mae: mean(errs.hits), naiveMae: mean(naiveErrs.hits), leagueMae: mean(leagueErrs.hits) },
    totalBases: { mae: mean(errs.tb), naiveMae: mean(naiveErrs.tb), leagueMae: mean(leagueErrs.tb) },
    homeRuns: { mae: mean(errs.hr), naiveMae: mean(naiveErrs.hr), leagueMae: mean(leagueErrs.hr) },
    propBrier,
    propBrierByType: {
      hits_0_5: brierOfStride(0),
      hits_1_5: brierOfStride(1),
      totalBases_1_5: brierOfStride(2),
      homeRun: brierOfStride(3),
    },
    propCalibration: calibrationCurve(propForecasts, propOutcomes, 10).map(bucket => ({
      range: bucket.binRange,
      count: bucket.count,
      avgForecast: bucket.avgForecast,
      observedRate: bucket.observedRate,
      gap: bucket.gap,
    })),
    hitsDispersionRatio: meanActualHits > 0 ? varActualHits / meanActualHits : 0,
  };
}
