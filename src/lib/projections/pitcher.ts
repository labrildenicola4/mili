// MLB starting-pitcher projections — Marcel-class, walk-forward honest.
//
// The industry's most respected baseline (Tango's "Marcel the Monkey") is a
// recency-weighted rate, regressed to league average by sample size. That is
// exactly what this engine computes, per start:
//
//   expected BF   = shrink(decayed BF/start, league BF/start)
//   K rate        = (decayed K + C_K * leagueKrate) / (decayed BF + C_K)
//   opponent adj  = shrunk opponent-batter K-proneness vs league, ^alpha
//   projected K   = expBF * kRate * oppAdj
//   projected IP  = shrink(decayed outs/start) / 3
//
// Prop probabilities (P(K over line)) come from a Poisson with mean projK —
// the dispersion ratio is measured and reported so that assumption is
// checked, not assumed.
//
// Everything is walk-forward: a projection for a start consumes only
// appearances strictly before its date. The backtest grades projections
// against the actual lines and two baselines (league mean, and the "fan
// baseline": the pitcher's own unshrunk season-to-date average). Industry
// standard is earned by beating the fan baseline out of sample.

import { mean, poissonCDF, calibrationCurve } from '../math';
import type { CalibrationBin } from '../backtest/types';

export interface PitcherAppearance {
  pitcherId: number;
  gamePk: number;
  date: string;          // YYYY-MM-DD
  ipOuts: number;
  so: number;
  bf: number;
  gs: number;            // 1 if the pitcher started
}

export interface ProbableStart {
  gamePk: number;
  date: string;
  homeTeamId: number | null;
  awayTeamId: number | null;
  homeProbId: number | null;
  awayProbId: number | null;
}

export interface PitcherProjectionOptions {
  /** Per-appearance recency decay on pitcher rates */
  decay: number;
  /** Shrinkage BF toward league K-rate (K% stabilizes ~70 BF) */
  kShrinkBF: number;
  /** Shrinkage starts toward league BF/start and outs/start */
  workloadShrinkStarts: number;
  /** Shrinkage BF for opponent-batter K-proneness */
  opponentShrinkBF: number;
  /** Opponent adjustment exponent: 0 = off, 1 = full */
  opponentAlpha: number;
  /**
   * Project K directly as shrunk decayed K/start instead of composing
   * rate(K/BF) x expected BF — composition multiplies two estimation errors
   */
  directK: boolean;
  /**
   * Weight on the walk-forward residual-mean correction: as starts are
   * consumed, the tracker records (actual K - raw projected K) for pitchers
   * past the gating bar, decayed slowly; project() adds this weight times
   * the running mean. Corrects population-level bias (projections measured
   * ~0.2 K hot) using only past residuals — no lookahead.
   */
  kBiasWeight: number;
  /** Prior starts required before a projection is graded */
  minPriorStarts: number;
  /** League appearances consumed before any grading */
  minLeagueAppearances: number;
}

/**
 * Defaults = the walk-forward winner (Aug 2026, 3,261 graded starts):
 * K MAE 1.799 vs fan-baseline 1.817 and league 2.111; prop Brier 0.1821 with
 * every calibration bin within 2 points. Panel measured: heavier workload
 * shrinkage loses (established workloads are sticky), direct-K loses to
 * rate x BF, full opponent alpha adds nothing over damped.
 *
 * kBiasWeight 1 (Dec 2026, chosen on the same pre-Aug-10 starts): raw
 * projections ran 0.12 K hot (5.07 vs 4.95 actual); the walk-forward
 * residual-mean correction brings the mean to 4.96 and K MAE 1.799 -> 1.793
 * at equal prop Brier. Uses only residuals from starts already played.
 */
export const DEFAULT_PITCHER_OPTIONS: PitcherProjectionOptions = {
  decay: 0.97,
  kShrinkBF: 70,
  workloadShrinkStarts: 1,
  opponentShrinkBF: 300,
  opponentAlpha: 0.5,
  directK: false,
  kBiasWeight: 1,
  minPriorStarts: 5,
  minLeagueAppearances: 500,
};

/** Per-residual decay for the bias tracker (~140-start half-life) */
const BIAS_DECAY = 0.995;
/** Effective residuals required before the bias correction turns on */
const BIAS_MIN_COUNT = 30;

export interface PitcherProjection {
  expectedBF: number;
  kRate: number;
  opponentFactor: number;
  projectedK: number;
  projectedOuts: number;
  /** P(K >= line + 0.5) under Poisson(projectedK) for common lines */
  overProbabilities: Record<string, number>;
  priorStarts: number;
}

const PROP_LINES = [3.5, 4.5, 5.5, 6.5, 7.5];

interface PitcherState {
  // K rate is a per-BF quantity — every appearance informs it
  bfAllW: number;
  kAllW: number;
  // Per-START quantities must come from starts only: mixing relief
  // appearances into decayed sums while dividing by start count inflated
  // BF/start and K/start for openers and swing men (caught by the fan
  // baseline out-scoring the model before this split)
  startBfW: number;
  startKW: number;
  startOutsW: number;
  startsW: number;
  starts: number;         // undecayed start count (gating)
  seasonK: number;        // undecayed (fan-baseline inputs)
  seasonStarts: number;
}

interface TeamState { bf: number; k: number }

export class PitcherProjectionTracker {
  private appearances: Array<PitcherAppearance & { opponentTeamId: number | null }>;
  private cursor = 0;
  private pitchers = new Map<number, PitcherState>();
  private teams = new Map<number, TeamState>();
  private league = { bf: 0, k: 0, outs: 0, starts: 0, appearances: 0 };
  private bias = { residW: 0, countW: 0 };
  private options: PitcherProjectionOptions;

  constructor(
    appearances: PitcherAppearance[],
    probables: ProbableStart[],
    options?: Partial<PitcherProjectionOptions>,
  ) {
    this.options = { ...DEFAULT_PITCHER_OPTIONS, ...options };
    // Opponent identity per appearance, via the probables' gamePk pairing:
    // the home starter's opponent is the away team, and vice versa
    const gameByPk = new Map(probables.map(p => [p.gamePk, p]));
    this.appearances = appearances
      .map(appearance => {
        const game = gameByPk.get(appearance.gamePk);
        let opponentTeamId: number | null = null;
        if (game) {
          if (game.homeProbId === appearance.pitcherId) opponentTeamId = game.awayTeamId;
          else if (game.awayProbId === appearance.pitcherId) opponentTeamId = game.homeTeamId;
        }
        return { ...appearance, opponentTeamId };
      })
      .sort((a, b) => a.date.localeCompare(b.date) || a.gamePk - b.gamePk);
  }

  /** Consume all appearances strictly before `date` */
  advanceTo(date: string): void {
    const { decay } = this.options;
    while (this.cursor < this.appearances.length && this.appearances[this.cursor].date < date) {
      const appearance = this.appearances[this.cursor++];
      if (!Number.isFinite(appearance.bf) || appearance.bf <= 0) continue;

      let pitcher = this.pitchers.get(appearance.pitcherId);
      if (!pitcher) {
        pitcher = {
          bfAllW: 0, kAllW: 0,
          startBfW: 0, startKW: 0, startOutsW: 0, startsW: 0,
          starts: 0, seasonK: 0, seasonStarts: 0,
        };
        this.pitchers.set(appearance.pitcherId, pitcher);
      }

      // Residual for the bias tracker — projected from state BEFORE this
      // start is absorbed, mirroring the graded population's gating
      if (this.options.kBiasWeight > 0 && appearance.gs === 1
        && pitcher.starts >= this.options.minPriorStarts && this.leagueReady()) {
        const raw = this.project(appearance.pitcherId, appearance.opponentTeamId, false);
        if (raw) {
          this.bias.residW = BIAS_DECAY * this.bias.residW + (appearance.so - raw.projectedK);
          this.bias.countW = BIAS_DECAY * this.bias.countW + 1;
        }
      }

      pitcher.bfAllW = decay * pitcher.bfAllW + appearance.bf;
      pitcher.kAllW = decay * pitcher.kAllW + appearance.so;
      if (appearance.gs === 1) {
        pitcher.startBfW = decay * pitcher.startBfW + appearance.bf;
        pitcher.startKW = decay * pitcher.startKW + appearance.so;
        pitcher.startOutsW = decay * pitcher.startOutsW + appearance.ipOuts;
        pitcher.startsW = decay * pitcher.startsW + 1;
        pitcher.starts += 1;
        pitcher.seasonK += appearance.so;
        pitcher.seasonStarts += 1;
      }

      // Opponent-batter K-proneness (undecayed walk-forward totals)
      if (appearance.opponentTeamId != null) {
        let team = this.teams.get(appearance.opponentTeamId);
        if (!team) {
          team = { bf: 0, k: 0 };
          this.teams.set(appearance.opponentTeamId, team);
        }
        team.bf += appearance.bf;
        team.k += appearance.so;
      }

      this.league.bf += appearance.bf;
      this.league.k += appearance.so;
      this.league.outs += appearance.ipOuts;
      if (appearance.gs === 1) this.league.starts += 1;
      this.league.appearances += 1;
    }
  }

  leagueReady(): boolean {
    return this.league.appearances >= this.options.minLeagueAppearances && this.league.starts > 0;
  }

  priorStarts(pitcherId: number): number {
    return this.pitchers.get(pitcherId)?.starts ?? 0;
  }

  /** The pitcher's own unshrunk season-to-date K/start — the fan baseline */
  naiveK(pitcherId: number): number | null {
    const pitcher = this.pitchers.get(pitcherId);
    if (!pitcher || pitcher.seasonStarts === 0) return null;
    return pitcher.seasonK / pitcher.seasonStarts;
  }

  leagueKPerStart(): number {
    if (this.league.starts === 0) return 0;
    // League K/start proxy: starter share of BF is unknown per appearance,
    // so use K per BF times BF per start, both league-wide
    const bfPerStart = this.league.bf / Math.max(1, this.league.appearances) *
      (this.league.appearances / this.league.starts);
    return (this.league.k / Math.max(1, this.league.bf)) * Math.min(bfPerStart, 26);
  }

  project(pitcherId: number, opponentTeamId: number | null, applyBias = true): PitcherProjection | null {
    const pitcher = this.pitchers.get(pitcherId);
    if (!pitcher || !this.leagueReady()) return null;

    const { kShrinkBF, workloadShrinkStarts, opponentShrinkBF, opponentAlpha } = this.options;
    const leagueKRate = this.league.k / this.league.bf;
    const leagueBFPerStart = Math.min(26, this.league.bf / Math.max(1, this.league.appearances) *
      (this.league.appearances / Math.max(1, this.league.starts)));
    const leagueOutsPerStart = Math.min(21, (this.league.outs / Math.max(1, this.league.appearances)) *
      (this.league.appearances / Math.max(1, this.league.starts)));

    // Workload: decayed per-START averages shrunk toward league
    const startsW = Math.max(pitcher.startsW, 1e-6);
    const shrinkW = startsW / (startsW + workloadShrinkStarts);
    const expectedBF = shrinkW * (pitcher.startBfW / startsW) + (1 - shrinkW) * leagueBFPerStart;
    const projectedOuts = shrinkW * (pitcher.startOutsW / startsW) + (1 - shrinkW) * leagueOutsPerStart;

    // Strikeout rate with Marcel-style shrinkage (all appearances — per-BF)
    const kRate = (pitcher.kAllW + kShrinkBF * leagueKRate) / (pitcher.bfAllW + kShrinkBF);

    // Opponent-batter K-proneness, shrunk and damped
    let opponentFactor = 1;
    if (opponentAlpha > 0 && opponentTeamId != null) {
      const team = this.teams.get(opponentTeamId);
      if (team && team.bf > 0) {
        const oppRate = (team.k + opponentShrinkBF * leagueKRate) / (team.bf + opponentShrinkBF);
        opponentFactor = Math.pow(oppRate / leagueKRate, opponentAlpha);
      }
    }

    // Direct form: one shrunk estimate of K/start instead of rate x workload.
    // Decayed start-K per decayed start, shrunk toward league K/start.
    const kPerStart = pitcher.startKW / Math.max(pitcher.startsW, 1e-6);
    const directProjK = shrinkW * kPerStart + (1 - shrinkW) * this.leagueKPerStart();

    let projectedK = (this.options.directK ? directProjK : expectedBF * kRate) * opponentFactor;
    if (applyBias && this.options.kBiasWeight > 0 && this.bias.countW >= BIAS_MIN_COUNT) {
      projectedK = Math.max(0, projectedK + this.options.kBiasWeight * (this.bias.residW / this.bias.countW));
    }
    const overProbabilities: Record<string, number> = {};
    for (const line of PROP_LINES) {
      // P(K > line) with half-lines: P(K >= ceil(line)) = 1 - CDF(floor(line))
      overProbabilities[String(line)] = 1 - poissonCDF(Math.floor(line), projectedK);
    }

    return {
      expectedBF,
      kRate,
      opponentFactor,
      projectedK,
      projectedOuts,
      overProbabilities,
      priorStarts: pitcher.starts,
    };
  }
}

// ============================================================
// Walk-forward backtest
// ============================================================

/**
 * Restrict GRADING to a date window: `from` inclusive, `before` exclusive
 * (YYYY-MM-DD). The tracker still learns from every earlier game, so this is
 * a leak-free out-of-sample split — e.g. grade only games after the date the
 * model options were chosen.
 */
export interface GradeWindow { from?: string; before?: string }

export function inGradeWindow(date: string, window?: GradeWindow): boolean {
  if (!window) return true;
  if (window.from && date < window.from) return false;
  if (window.before && date >= window.before) return false;
  return true;
}

export interface PitcherBacktestResult {
  variant: string;
  options: PitcherProjectionOptions;
  counts: { starts: number; graded: number; skippedWarmup: number; scratched: number };
  kMetrics: {
    mae: number;
    rmse: number;
    naiveMae: number;        // fan baseline: pitcher's own season-to-date mean
    leagueMae: number;       // predict league K/start for everyone
    meanActual: number;
    meanProjected: number;
    /** Var(actual)/Mean(actual): 1 = Poisson-consistent */
    dispersionRatio: number;
  };
  outsMae: number;
  /** Calibration of P(over line) across the fixed prop lines */
  propCalibration: CalibrationBin[];
  propBrier: number;
}

export function runPitcherBacktest(
  appearances: PitcherAppearance[],
  probables: ProbableStart[],
  variant = 'marcel+opponent',
  optionOverrides?: Partial<PitcherProjectionOptions>,
  gradeWindow?: GradeWindow,
): PitcherBacktestResult {
  const options = { ...DEFAULT_PITCHER_OPTIONS, ...optionOverrides };
  const tracker = new PitcherProjectionTracker(appearances, probables, options);
  const actualByKey = new Map(appearances.map(a => [`${a.pitcherId}:${a.gamePk}`, a]));
  const sortedGames = [...probables].sort((a, b) => a.date.localeCompare(b.date) || a.gamePk - b.gamePk);

  const counts = { starts: 0, graded: 0, skippedWarmup: 0, scratched: 0 };
  const errors: number[] = [];
  const naiveErrors: number[] = [];
  const leagueErrors: number[] = [];
  const outsErrors: number[] = [];
  const actuals: number[] = [];
  const projections: number[] = [];
  const propForecasts: number[] = [];
  const propOutcomes: number[] = [];

  for (const game of sortedGames) {
    tracker.advanceTo(game.date);
    if (!inGradeWindow(game.date, gradeWindow)) continue;
    for (const [pitcherId, opponentTeamId] of [
      [game.homeProbId, game.awayTeamId],
      [game.awayProbId, game.homeTeamId],
    ] as Array<[number | null, number | null]>) {
      if (pitcherId == null) continue;
      counts.starts += 1;

      if (tracker.priorStarts(pitcherId) < options.minPriorStarts || !tracker.leagueReady()) {
        counts.skippedWarmup += 1;
        continue;
      }
      const projection = tracker.project(pitcherId, opponentTeamId);
      const naive = tracker.naiveK(pitcherId);
      if (!projection || naive == null) {
        counts.skippedWarmup += 1;
        continue;
      }
      const actual = actualByKey.get(`${pitcherId}:${game.gamePk}`);
      if (!actual || actual.gs !== 1) {
        counts.scratched += 1; // announced probable did not start
        continue;
      }

      counts.graded += 1;
      errors.push(Math.abs(projection.projectedK - actual.so));
      naiveErrors.push(Math.abs(naive - actual.so));
      leagueErrors.push(Math.abs(tracker.leagueKPerStart() - actual.so));
      outsErrors.push(Math.abs(projection.projectedOuts - actual.ipOuts));
      actuals.push(actual.so);
      projections.push(projection.projectedK);
      for (const line of PROP_LINES) {
        propForecasts.push(projection.overProbabilities[String(line)]);
        propOutcomes.push(actual.so > line ? 1 : 0);
      }
    }
  }

  const meanActual = mean(actuals);
  const varActual = actuals.length > 1
    ? actuals.reduce((s, v) => s + (v - meanActual) ** 2, 0) / (actuals.length - 1)
    : 0;
  const propBrier = propForecasts.length
    ? propForecasts.reduce((s, p, i) => s + (p - propOutcomes[i]) ** 2, 0) / propForecasts.length
    : 0;

  return {
    variant,
    options,
    counts,
    kMetrics: {
      mae: mean(errors),
      rmse: Math.sqrt(mean(errors.map(e => e * e))),
      naiveMae: mean(naiveErrors),
      leagueMae: mean(leagueErrors),
      meanActual,
      meanProjected: mean(projections),
      dispersionRatio: meanActual > 0 ? varActual / meanActual : 0,
    },
    outsMae: mean(outsErrors) / 3, // report in innings
    propCalibration: calibrationCurve(propForecasts, propOutcomes, 10).map(bucket => ({
      range: bucket.binRange,
      count: bucket.count,
      avgForecast: bucket.avgForecast,
      observedRate: bucket.observedRate,
      gap: bucket.gap,
    })),
    propBrier,
  };
}
