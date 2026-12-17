// Statistical probability distributions
// Pure TypeScript, zero dependencies
// Used for scoring simulations, win probability, and Bayesian analysis

// ============================================================
// Gamma function (Stirling approximation + Lanczos for small values)
// Required by Beta distribution and Poisson for large k
// ============================================================

const LANCZOS_COEFFICIENTS = [
  676.5203681218851, -1259.1392167224028, 771.32342877765313,
  -176.61502916214059, 12.507343278686905, -0.13857109526572012,
  9.9843695780195716e-6, 1.5056327351493116e-7,
];

/** Natural log of the Gamma function — numerically stable for large values */
export function lnGamma(z: number): number {
  if (z < 0.5) {
    // Reflection formula: Gamma(z) * Gamma(1-z) = pi / sin(pi*z)
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - lnGamma(1 - z);
  }

  z -= 1;
  let x = 0.99999999999980993;
  for (let i = 0; i < LANCZOS_COEFFICIENTS.length; i++) {
    x += LANCZOS_COEFFICIENTS[i] / (z + i + 1);
  }

  const t = z + LANCZOS_COEFFICIENTS.length - 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}

/** Gamma function */
export function gamma(z: number): number {
  return Math.exp(lnGamma(z));
}

// ============================================================
// Normal Distribution
// ============================================================

/** Standard normal PDF: phi(x) = (1/sqrt(2*pi)) * e^(-x^2/2) */
export function normalPDF(x: number, mean = 0, sd = 1): number {
  const z = (x - mean) / sd;
  return Math.exp(-0.5 * z * z) / (sd * Math.sqrt(2 * Math.PI));
}

/**
 * Standard normal CDF using Abramowitz & Stegun approximation (error < 1.5e-7)
 * P(X <= x) for X ~ N(mean, sd^2)
 */
export function normalCDF(x: number, mean = 0, sd = 1): number {
  const z = (x - mean) / sd;
  const a1 = 0.254829592, a2 = -0.284496736, a3 = 1.421413741;
  const a4 = -1.453152027, a5 = 1.061405429, p = 0.3275911;
  const sign = z < 0 ? -1 : 1;
  const ax = Math.abs(z) / Math.sqrt(2);
  const t = 1.0 / (1.0 + p * ax);
  const y = 1.0 - (((((a5 * t + a4) * t) + a3) * t + a2) * t + a1) * t * Math.exp(-ax * ax);
  return 0.5 * (1.0 + sign * y);
}

/**
 * Inverse normal CDF (quantile function) — Rational approximation (Beasley-Springer-Moro)
 * Given probability p, returns x such that P(X <= x) = p
 */
export function normalInverseCDF(p: number, mean = 0, sd = 1): number {
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  if (p === 0.5) return mean;

  // Rational approximation coefficients
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2,
    1.383577518672690e2, -3.066479806614716e1, 2.506628277459239e0];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2,
    6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838e0,
    -2.549732539343734e0, 4.374664141464968e0, 2.938163982698783e0];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996e0,
    3.754408661907416e0];

  const pLow = 0.02425;
  const pHigh = 1 - pLow;
  let q: number, r: number, z: number;

  if (p < pLow) {
    q = Math.sqrt(-2 * Math.log(p));
    z = (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
        ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  } else if (p <= pHigh) {
    q = p - 0.5;
    r = q * q;
    z = (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q /
        (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  } else {
    q = Math.sqrt(-2 * Math.log(1 - p));
    z = -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
         ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }

  return mean + sd * z;
}

// ============================================================
// Poisson Distribution
// ============================================================

/**
 * Poisson PMF: P(X = k) = (lambda^k * e^-lambda) / k!
 * Used for: soccer goals, hockey goals, baseball runs per game
 */
export function poissonPMF(k: number, lambda: number): number {
  if (k < 0 || !Number.isInteger(k)) return 0;
  if (lambda <= 0) return k === 0 ? 1 : 0;

  // Use log-space for numerical stability with large lambda or k
  return Math.exp(k * Math.log(lambda) - lambda - lnGamma(k + 1));
}

/** Poisson CDF: P(X <= k) = sum of PMF from 0 to k */
export function poissonCDF(k: number, lambda: number): number {
  if (k < 0) return 0;
  let sum = 0;
  for (let i = 0; i <= Math.floor(k); i++) {
    sum += poissonPMF(i, lambda);
  }
  return Math.min(sum, 1);
}

/** Poisson mean = lambda, variance = lambda */
export function poissonMean(lambda: number): number { return lambda; }
export function poissonVariance(lambda: number): number { return lambda; }

// ============================================================
// Binomial Distribution
// ============================================================

/**
 * Binomial PMF: P(X = k) over n Bernoulli(p) trials.
 * Used for: per-PA hitter props, where the trial count is small and bounded
 * (a hitter cannot record more hits than plate appearances — Poisson can).
 */
export function binomialPMF(k: number, n: number, p: number): number {
  if (k < 0 || k > n || !Number.isInteger(k) || !Number.isInteger(n)) return 0;
  if (p <= 0) return k === 0 ? 1 : 0;
  if (p >= 1) return k === n ? 1 : 0;
  const lnChoose = lnGamma(n + 1) - lnGamma(k + 1) - lnGamma(n - k + 1);
  return Math.exp(lnChoose + k * Math.log(p) + (n - k) * Math.log(1 - p));
}

/** Binomial tail: P(X >= k) over n Bernoulli(p) trials */
export function binomialAtLeast(k: number, n: number, p: number): number {
  if (k <= 0) return 1;
  if (k > n) return 0;
  // Sum the complement side, whichever is shorter
  if (k <= n / 2) {
    let below = 0;
    for (let i = 0; i < k; i++) below += binomialPMF(i, n, p);
    return Math.max(0, 1 - below);
  }
  let tail = 0;
  for (let i = k; i <= n; i++) tail += binomialPMF(i, n, p);
  return Math.min(tail, 1);
}

/**
 * Binomial tail with a fractional trial count: interpolates between
 * floor(n) and ceil(n) trials so the implied mean stays exactly n * p.
 * Expected PA per game is fractional (e.g. 4.3) — this keeps the prop
 * probability consistent with the projected count.
 */
export function binomialAtLeastFractionalN(k: number, n: number, p: number): number {
  const lo = Math.floor(n);
  const frac = n - lo;
  if (frac === 0) return binomialAtLeast(k, lo, p);
  return (1 - frac) * binomialAtLeast(k, lo, p) + frac * binomialAtLeast(k, lo + 1, p);
}

/**
 * Simulate a Poisson match between two teams
 * Returns probability grid: P(homeGoals=i, awayGoals=j) for i,j in [0, maxGoals]
 * Assumes independence between home and away scoring (standard Poisson model)
 */
export function poissonMatchGrid(
  homeLambda: number,
  awayLambda: number,
  maxGoals = 10,
): { grid: number[][]; homeWin: number; draw: number; awayWin: number } {
  const grid: number[][] = [];
  let homeWin = 0, draw = 0, awayWin = 0;

  for (let i = 0; i <= maxGoals; i++) {
    grid[i] = [];
    const pHome = poissonPMF(i, homeLambda);
    for (let j = 0; j <= maxGoals; j++) {
      const pAway = poissonPMF(j, awayLambda);
      const prob = pHome * pAway;
      grid[i][j] = prob;

      if (i > j) homeWin += prob;
      else if (i === j) draw += prob;
      else awayWin += prob;
    }
  }

  return { grid, homeWin, draw, awayWin };
}

/**
 * Get over/under probabilities from Poisson model
 * Returns P(total > line), P(total < line), P(total = line)
 */
export function poissonOverUnder(
  homeLambda: number,
  awayLambda: number,
  line: number,
  maxGoals = 15,
): { over: number; under: number; push: number } {
  let over = 0, under = 0, push = 0;

  for (let i = 0; i <= maxGoals; i++) {
    const pHome = poissonPMF(i, homeLambda);
    for (let j = 0; j <= maxGoals; j++) {
      const total = i + j;
      const prob = pHome * poissonPMF(j, awayLambda);
      if (total > line) over += prob;
      else if (total < line) under += prob;
      else push += prob;
    }
  }

  return { over, under, push };
}

// ============================================================
// Beta Distribution (for Bayesian win probability)
// ============================================================

/** Beta function: B(a, b) = Gamma(a) * Gamma(b) / Gamma(a+b) */
export function lnBeta(a: number, b: number): number {
  return lnGamma(a) + lnGamma(b) - lnGamma(a + b);
}

/** Beta PDF: f(x; a, b) = x^(a-1) * (1-x)^(b-1) / B(a, b) */
export function betaPDF(x: number, alpha: number, beta: number): number {
  if (x < 0 || x > 1) return 0;
  if (x === 0) return alpha < 1 ? Infinity : alpha === 1 ? Math.exp(-lnBeta(alpha, beta)) : 0;
  if (x === 1) return beta < 1 ? Infinity : beta === 1 ? Math.exp(-lnBeta(alpha, beta)) : 0;

  return Math.exp(
    (alpha - 1) * Math.log(x) +
    (beta - 1) * Math.log(1 - x) -
    lnBeta(alpha, beta),
  );
}

/**
 * Beta CDF using regularized incomplete beta function
 * Continued fraction approximation (Lentz's method)
 */
export function betaCDF(x: number, alpha: number, beta: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;

  // Use symmetry relation for efficiency
  if (x > (alpha + 1) / (alpha + beta + 2)) {
    return 1 - betaCDF(1 - x, beta, alpha);
  }

  const lnPrefix = alpha * Math.log(x) + beta * Math.log(1 - x) - Math.log(alpha) - lnBeta(alpha, beta);

  // Continued fraction (Lentz's algorithm)
  const maxIter = 200;
  const eps = 1e-14;
  let f = 1, C = 1, D = 0;

  for (let m = 0; m <= maxIter; m++) {
    let numerator: number;
    if (m === 0) {
      numerator = 1;
    } else if (m % 2 === 0) {
      const k = m / 2;
      numerator = (k * (beta - k) * x) / ((alpha + 2 * k - 1) * (alpha + 2 * k));
    } else {
      const k = (m - 1) / 2;
      numerator = -((alpha + k) * (alpha + beta + k) * x) / ((alpha + 2 * k) * (alpha + 2 * k + 1));
    }

    D = 1 + numerator * D;
    if (Math.abs(D) < 1e-30) D = 1e-30;
    D = 1 / D;

    C = 1 + numerator / C;
    if (Math.abs(C) < 1e-30) C = 1e-30;

    f *= C * D;
    if (Math.abs(C * D - 1) < eps) break;
  }

  return Math.exp(lnPrefix) * (f - 1);
}

/** Beta distribution mean = alpha / (alpha + beta) */
export function betaMean(alpha: number, beta: number): number {
  return alpha / (alpha + beta);
}

/** Beta distribution variance */
export function betaVariance(alpha: number, beta: number): number {
  const ab = alpha + beta;
  return (alpha * beta) / (ab * ab * (ab + 1));
}

/** Beta distribution mode (only defined when alpha > 1 and beta > 1) */
export function betaMode(alpha: number, beta: number): number {
  if (alpha <= 1 || beta <= 1) return NaN;
  return (alpha - 1) / (alpha + beta - 2);
}

/**
 * Beta credible interval: [lower, upper] such that
 * P(lower <= X <= upper) = 1 - alpha
 * Uses equal-tailed interval
 */
export function betaCredibleInterval(
  a: number, b: number, confidence = 0.90,
): { lower: number; upper: number } {
  const tail = (1 - confidence) / 2;
  // Binary search for quantiles of the Beta distribution
  const lower = betaQuantile(tail, a, b);
  const upper = betaQuantile(1 - tail, a, b);
  return { lower, upper };
}

/** Beta quantile function (inverse CDF) via bisection */
export function betaQuantile(p: number, alpha: number, beta: number): number {
  if (p <= 0) return 0;
  if (p >= 1) return 1;

  let lo = 0, hi = 1;
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2;
    if (betaCDF(mid, alpha, beta) < p) lo = mid;
    else hi = mid;
    if (hi - lo < 1e-10) break;
  }
  return (lo + hi) / 2;
}

// ============================================================
// Log-Normal Distribution (for high-scoring sports totals)
// ============================================================

/** Log-normal PDF */
export function logNormalPDF(x: number, mu: number, sigma: number): number {
  if (x <= 0) return 0;
  const lnx = Math.log(x);
  return Math.exp(-0.5 * ((lnx - mu) / sigma) ** 2) / (x * sigma * Math.sqrt(2 * Math.PI));
}

/** Log-normal CDF */
export function logNormalCDF(x: number, mu: number, sigma: number): number {
  if (x <= 0) return 0;
  return normalCDF(Math.log(x), mu, sigma);
}

/** Convert sample mean and variance to log-normal parameters */
export function fitLogNormal(sampleMean: number, sampleVariance: number): { mu: number; sigma: number } {
  const sigma2 = Math.log(1 + sampleVariance / (sampleMean * sampleMean));
  return {
    mu: Math.log(sampleMean) - sigma2 / 2,
    sigma: Math.sqrt(sigma2),
  };
}
