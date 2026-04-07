// Core statistical functions for sports analytics
// Calibration metrics, hypothesis testing, descriptive statistics
// Pure TypeScript, zero dependencies

import { normalCDF, normalInverseCDF } from './distributions';

// ============================================================
// Descriptive Statistics
// ============================================================

/** Arithmetic mean */
export function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((s, v) => s + v, 0) / values.length;
}

/** Sample variance (Bessel's correction: n-1 denominator) */
export function variance(values: number[]): number {
  if (values.length < 2) return 0;
  const m = mean(values);
  return values.reduce((s, v) => s + (v - m) ** 2, 0) / (values.length - 1);
}

/** Sample standard deviation */
export function stdDev(values: number[]): number {
  return Math.sqrt(variance(values));
}

/** Standard error of the mean: SD / sqrt(n) */
export function standardError(values: number[]): number {
  if (values.length < 2) return Infinity;
  return stdDev(values) / Math.sqrt(values.length);
}

/** Median (interpolated for even-length arrays) */
export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Percentile (linear interpolation) */
export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

/** Z-score: (value - mean) / std */
export function zScore(value: number, populationMean: number, populationStd: number): number {
  if (populationStd === 0) return 0;
  return (value - populationMean) / populationStd;
}

/** Percentile rank of a value within a population */
export function percentileRank(value: number, population: number[]): number {
  const below = population.filter(v => v < value).length;
  const equal = population.filter(v => v === value).length;
  return ((below + 0.5 * equal) / population.length) * 100;
}

// ============================================================
// Correlation & Covariance
// ============================================================

/** Pearson correlation coefficient between two variables */
export function pearsonCorrelation(x: number[], y: number[]): number {
  const n = Math.min(x.length, y.length);
  if (n < 3) return 0;

  const mx = mean(x.slice(0, n));
  const my = mean(y.slice(0, n));
  let sumXY = 0, sumX2 = 0, sumY2 = 0;

  for (let i = 0; i < n; i++) {
    const dx = x[i] - mx;
    const dy = y[i] - my;
    sumXY += dx * dy;
    sumX2 += dx * dx;
    sumY2 += dy * dy;
  }

  const denom = Math.sqrt(sumX2 * sumY2);
  return denom > 0 ? sumXY / denom : 0;
}

/** Sample covariance */
export function covariance(x: number[], y: number[]): number {
  const n = Math.min(x.length, y.length);
  if (n < 2) return 0;

  const mx = mean(x.slice(0, n));
  const my = mean(y.slice(0, n));
  let sum = 0;

  for (let i = 0; i < n; i++) {
    sum += (x[i] - mx) * (y[i] - my);
  }

  return sum / (n - 1);
}

/**
 * Interpret correlation strength
 * Based on Cohen's conventions for behavioral sciences
 */
export function correlationStrength(r: number): string {
  const abs = Math.abs(r);
  if (abs >= 0.7) return 'strong';
  if (abs >= 0.4) return 'moderate';
  if (abs >= 0.2) return 'weak';
  return 'negligible';
}

// ============================================================
// Confidence Intervals
// ============================================================

export interface ConfidenceInterval {
  lower: number;
  upper: number;
  pointEstimate: number;
  marginOfError: number;
  confidence: number;
}

/** Confidence interval for a mean (Z-interval for large n, or when sigma known) */
export function meanConfidenceInterval(
  values: number[],
  confidence = 0.90,
): ConfidenceInterval {
  const n = values.length;
  if (n === 0) return { lower: 0, upper: 0, pointEstimate: 0, marginOfError: 0, confidence };

  const m = mean(values);
  const se = standardError(values);
  const alpha = 1 - confidence;
  const z = normalInverseCDF(1 - alpha / 2);
  const moe = z * se;

  return {
    lower: m - moe,
    upper: m + moe,
    pointEstimate: m,
    marginOfError: moe,
    confidence,
  };
}

/** Confidence interval for a proportion: p +/- z * sqrt(p(1-p)/n) */
export function proportionConfidenceInterval(
  successes: number,
  trials: number,
  confidence = 0.90,
): ConfidenceInterval {
  if (trials === 0) return { lower: 0, upper: 0, pointEstimate: 0, marginOfError: 0, confidence };

  const p = successes / trials;
  const alpha = 1 - confidence;
  const z = normalInverseCDF(1 - alpha / 2);
  const se = Math.sqrt((p * (1 - p)) / trials);
  const moe = z * se;

  return {
    lower: Math.max(0, p - moe),
    upper: Math.min(1, p + moe),
    pointEstimate: p,
    marginOfError: moe,
    confidence,
  };
}

// ============================================================
// Hypothesis Testing
// ============================================================

export interface TTestResult {
  tStatistic: number;
  pValue: number;
  degreesOfFreedom: number;
  significant: boolean;
  effectSize: number; // Cohen's d
  interpretation: string;
}

/**
 * Welch's t-test: compare means of two independent groups
 * Does NOT assume equal variances (more robust than Student's t)
 *
 * Use cases:
 * - Is home scoring significantly different from away scoring?
 * - Do favorites cover the spread more than underdogs?
 * - Is team A's defense significantly better than team B's?
 */
export function welchTTest(
  group1: number[],
  group2: number[],
  alpha = 0.05,
): TTestResult {
  const n1 = group1.length, n2 = group2.length;
  const m1 = mean(group1), m2 = mean(group2);
  const v1 = variance(group1), v2 = variance(group2);

  const se = Math.sqrt(v1 / n1 + v2 / n2);
  if (se === 0) {
    return {
      tStatistic: 0, pValue: 1, degreesOfFreedom: n1 + n2 - 2,
      significant: false, effectSize: 0,
      interpretation: 'Groups are identical — no difference detected.',
    };
  }

  const t = (m1 - m2) / se;

  // Welch-Satterthwaite degrees of freedom
  const num = (v1 / n1 + v2 / n2) ** 2;
  const den = (v1 / n1) ** 2 / (n1 - 1) + (v2 / n2) ** 2 / (n2 - 1);
  const df = num / den;

  // Approximate p-value using normal distribution (good for df > 30)
  // For small df, this slightly underestimates p — acceptable for sports analytics
  const pValue = 2 * (1 - normalCDF(Math.abs(t)));

  // Cohen's d (pooled standard deviation version)
  const pooledSD = Math.sqrt(((n1 - 1) * v1 + (n2 - 1) * v2) / (n1 + n2 - 2));
  const effectSize = pooledSD > 0 ? Math.abs(m1 - m2) / pooledSD : 0;

  const significant = pValue < alpha;
  const direction = m1 > m2 ? 'higher' : 'lower';
  const effectLabel = effectSize >= 0.8 ? 'large' : effectSize >= 0.5 ? 'medium' : effectSize >= 0.2 ? 'small' : 'negligible';

  return {
    tStatistic: t,
    pValue,
    degreesOfFreedom: df,
    significant,
    effectSize,
    interpretation: significant
      ? `Group 1 is significantly ${direction} (p=${pValue.toFixed(4)}, d=${effectSize.toFixed(2)} — ${effectLabel} effect).`
      : `No significant difference detected (p=${pValue.toFixed(4)}, d=${effectSize.toFixed(2)} — ${effectLabel} effect).`,
  };
}

// ============================================================
// Prediction Calibration Metrics
// ============================================================

/**
 * Brier Score: measures accuracy of probabilistic predictions
 * BS = (1/n) * sum((forecast_i - outcome_i)^2)
 *
 * Range: 0 (perfect) to 1 (worst)
 * - BS < 0.15: Excellent calibration
 * - BS < 0.20: Good calibration
 * - BS < 0.25: Acceptable
 * - BS >= 0.25: Poor (coin flip = 0.25)
 *
 * forecasts: predicted probabilities (0-1)
 * outcomes: actual outcomes (0 or 1)
 */
export function brierScore(forecasts: number[], outcomes: number[]): number {
  const n = Math.min(forecasts.length, outcomes.length);
  if (n === 0) return 0;

  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += (forecasts[i] - outcomes[i]) ** 2;
  }
  return sum / n;
}

/**
 * Brier Skill Score: improvement over a reference forecast (usually climatology)
 * BSS = 1 - BS / BS_ref
 *
 * BSS > 0: Better than reference
 * BSS = 0: Same as reference
 * BSS < 0: Worse than reference
 */
export function brierSkillScore(
  forecasts: number[],
  outcomes: number[],
  referenceProb?: number,
): number {
  const n = Math.min(forecasts.length, outcomes.length);
  if (n === 0) return 0;

  const bs = brierScore(forecasts, outcomes);

  // Reference: always predict the base rate
  const ref = referenceProb ?? (outcomes.reduce((s, v) => s + v, 0) / n);
  const bsRef = brierScore(new Array(n).fill(ref), outcomes);

  return bsRef > 0 ? 1 - bs / bsRef : 0;
}

export interface CalibrationBucket {
  binCenter: number;       // Middle of the probability bin
  binRange: [number, number]; // [lower, upper]
  count: number;           // Number of predictions in this bin
  avgForecast: number;     // Average predicted probability
  observedRate: number;    // Actual outcome rate
  gap: number;             // |avgForecast - observedRate|
}

/**
 * Calibration curve: bucket predictions and compare predicted vs. actual rates
 *
 * Perfect calibration: when you predict 60%, outcomes should win 60% of the time
 * Returns buckets that can be plotted as a calibration diagram
 */
export function calibrationCurve(
  forecasts: number[],
  outcomes: number[],
  numBins = 10,
): CalibrationBucket[] {
  const n = Math.min(forecasts.length, outcomes.length);
  if (n === 0) return [];

  const binWidth = 1 / numBins;
  const buckets: CalibrationBucket[] = [];

  for (let b = 0; b < numBins; b++) {
    const lower = b * binWidth;
    const upper = (b + 1) * binWidth;
    const binCenter = (lower + upper) / 2;

    let count = 0, sumForecast = 0, sumOutcome = 0;
    for (let i = 0; i < n; i++) {
      if (forecasts[i] >= lower && (forecasts[i] < upper || (b === numBins - 1 && forecasts[i] <= upper))) {
        count++;
        sumForecast += forecasts[i];
        sumOutcome += outcomes[i];
      }
    }

    if (count > 0) {
      const avgForecast = sumForecast / count;
      const observedRate = sumOutcome / count;
      buckets.push({
        binCenter,
        binRange: [lower, upper],
        count,
        avgForecast,
        observedRate,
        gap: Math.abs(avgForecast - observedRate),
      });
    }
  }

  return buckets;
}

/**
 * Prediction sharpness: how decisive are the predictions?
 * Measured as variance of forecast probabilities.
 * Higher sharpness = more decisive (fewer 50/50 predictions)
 */
export function predictionSharpness(forecasts: number[]): number {
  return variance(forecasts);
}

/**
 * Full calibration report combining all metrics
 */
export interface CalibrationReport {
  brierScore: number;
  brierSkillScore: number;
  calibrationCurve: CalibrationBucket[];
  sharpness: number;
  totalPredictions: number;
  baseRate: number;
  rating: 'excellent' | 'good' | 'acceptable' | 'poor';
}

export function calibrationReport(
  forecasts: number[],
  outcomes: number[],
): CalibrationReport {
  const n = Math.min(forecasts.length, outcomes.length);
  const bs = brierScore(forecasts, outcomes);
  const bss = brierSkillScore(forecasts, outcomes);
  const curve = calibrationCurve(forecasts, outcomes);
  const sharpness = predictionSharpness(forecasts);
  const baseRate = n > 0 ? outcomes.reduce((s, v) => s + v, 0) / n : 0;

  const rating = bs < 0.15 ? 'excellent' : bs < 0.20 ? 'good' : bs < 0.25 ? 'acceptable' : 'poor';

  return {
    brierScore: bs,
    brierSkillScore: bss,
    calibrationCurve: curve,
    sharpness,
    totalPredictions: n,
    baseRate,
    rating,
  };
}
