// Grading for walk-forward predictions.
// All probability math comes from src/lib/math — this file only aggregates.

import {
  brierScore, brierSkillScore, calibrationCurve,
  proportionConfidenceInterval, variance,
} from '../math';
import type {
  CalibrationBin, ConfidenceBand, MonthlySlice, PredictionRecord, SourceMetrics,
} from './types';

export interface GradedPoint {
  /** P(home win) from one source */
  p: number;
  /** 1 if home won */
  won: 0 | 1;
}

/**
 * A source "picks" home when p >= 0.5 (production picks the higher-probability
 * side and lists home first, so an exact 0.5 resolves to home).
 */
function pickedCorrectly(point: GradedPoint): boolean {
  return point.p >= 0.5 ? point.won === 1 : point.won === 0;
}

const LOG_LOSS_EPSILON = 1e-9;

/** Confidence-band edges over pick confidence max(p, 1-p) */
const BAND_EDGES: [number, number][] = [
  [0.5, 0.55],
  [0.55, 0.65],
  [0.65, 0.75],
  [0.75, 1.0],
];

export function computeSourceMetrics(points: GradedPoint[]): SourceMetrics | null {
  const n = points.length;
  if (n === 0) return null;

  const forecasts = points.map(pt => pt.p);
  const outcomes = points.map(pt => pt.won);

  let correct = 0;
  let logLossSum = 0;
  for (const pt of points) {
    if (pickedCorrectly(pt)) correct++;
    const p = Math.min(1 - LOG_LOSS_EPSILON, Math.max(LOG_LOSS_EPSILON, pt.p));
    logLossSum += pt.won === 1 ? -Math.log(p) : -Math.log(1 - p);
  }

  const curve = calibrationCurve(forecasts, outcomes, 10);
  const calibration: CalibrationBin[] = curve.map(bucket => ({
    range: bucket.binRange,
    count: bucket.count,
    avgForecast: bucket.avgForecast,
    observedRate: bucket.observedRate,
    gap: bucket.gap,
  }));
  const ece = calibration.reduce((s, bin) => s + (bin.count / n) * bin.gap, 0);

  const confidenceBands: ConfidenceBand[] = BAND_EDGES.map(([lo, hi]) => {
    const inBand = points.filter(pt => {
      const conf = Math.max(pt.p, 1 - pt.p);
      return conf >= lo && (conf < hi || (hi === 1.0 && conf <= 1.0));
    });
    const bandCorrect = inBand.filter(pickedCorrectly).length;
    return {
      range: [lo, hi],
      n: inBand.length,
      correct: bandCorrect,
      accuracy: inBand.length > 0 ? bandCorrect / inBand.length : null,
      avgConfidence: inBand.length > 0
        ? inBand.reduce((s, pt) => s + Math.max(pt.p, 1 - pt.p), 0) / inBand.length
        : null,
    };
  });

  const accuracyCI = proportionConfidenceInterval(correct, n, 0.90);

  return {
    n,
    correct,
    accuracy: correct / n,
    accuracyCI: { lower: accuracyCI.lower, upper: accuracyCI.upper },
    brier: brierScore(forecasts, outcomes),
    brierSkill: brierSkillScore(forecasts, outcomes),
    logLoss: logLossSum / n,
    ece,
    sharpness: variance(forecasts),
    calibration,
    confidenceBands,
  };
}

/** Ensemble accuracy/Brier by calendar month, for season-arc trends */
export function monthlySlices(graded: PredictionRecord[]): MonthlySlice[] {
  const byMonth = new Map<string, { n: number; correct: number; brierSum: number }>();

  for (const record of graded) {
    const month = record.date.slice(0, 7);
    let slice = byMonth.get(month);
    if (!slice) {
      slice = { n: 0, correct: 0, brierSum: 0 };
      byMonth.set(month, slice);
    }
    const won = record.homeWon ? 1 : 0;
    slice.n++;
    if (record.pEnsemble >= 0.5 ? record.homeWon : !record.homeWon) slice.correct++;
    slice.brierSum += (record.pEnsemble - won) ** 2;
  }

  return Array.from(byMonth.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, slice]) => ({
      month,
      n: slice.n,
      accuracy: slice.correct / slice.n,
      brier: slice.brierSum / slice.n,
    }));
}
