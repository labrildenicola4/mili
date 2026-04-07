// Regression models for sports prediction
// Logistic regression (IRLS) for win/loss modeling
// Linear regression (OLS) for point spread prediction
// Pure TypeScript, zero dependencies

// ============================================================
// Matrix utilities (minimal, for regression only)
// ============================================================

type Matrix = number[][];
type Vector = number[];

/** Create an m x n zero matrix */
function zeros(m: number, n: number): Matrix {
  return Array.from({ length: m }, () => new Array(n).fill(0));
}

/** Matrix transpose */
function transpose(A: Matrix): Matrix {
  const m = A.length, n = A[0].length;
  const T = zeros(n, m);
  for (let i = 0; i < m; i++)
    for (let j = 0; j < n; j++)
      T[j][i] = A[i][j];
  return T;
}

/** Matrix multiply: A (m x k) * B (k x n) → C (m x n) */
function matMul(A: Matrix, B: Matrix): Matrix {
  const m = A.length, k = A[0].length, n = B[0].length;
  const C = zeros(m, n);
  for (let i = 0; i < m; i++)
    for (let j = 0; j < n; j++)
      for (let p = 0; p < k; p++)
        C[i][j] += A[i][p] * B[p][j];
  return C;
}

/** Matrix-vector multiply: A (m x n) * v (n) → w (m) */
function matVecMul(A: Matrix, v: Vector): Vector {
  return A.map(row => row.reduce((s, a, j) => s + a * v[j], 0));
}

/** Solve Ax = b via LU decomposition with partial pivoting */
function solve(A: Matrix, b: Vector): Vector {
  const n = A.length;
  // Augmented matrix
  const aug = A.map((row, i) => [...row, b[i]]);

  // Forward elimination with partial pivoting
  for (let col = 0; col < n; col++) {
    // Find pivot
    let maxRow = col, maxVal = Math.abs(aug[col][col]);
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(aug[row][col]) > maxVal) {
        maxVal = Math.abs(aug[row][col]);
        maxRow = row;
      }
    }
    if (maxVal < 1e-12) throw new Error('Singular matrix in solve');
    [aug[col], aug[maxRow]] = [aug[maxRow], aug[col]];

    // Eliminate below
    for (let row = col + 1; row < n; row++) {
      const factor = aug[row][col] / aug[col][col];
      for (let j = col; j <= n; j++) {
        aug[row][j] -= factor * aug[col][j];
      }
    }
  }

  // Back substitution
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    x[i] = aug[i][n];
    for (let j = i + 1; j < n; j++) {
      x[i] -= aug[i][j] * x[j];
    }
    x[i] /= aug[i][i];
  }
  return x;
}

/** Matrix inverse via Gauss-Jordan elimination */
function invert(A: Matrix): Matrix {
  const n = A.length;
  const aug = A.map((row, i) => {
    const identity = new Array(n).fill(0);
    identity[i] = 1;
    return [...row, ...identity];
  });

  for (let col = 0; col < n; col++) {
    let maxRow = col, maxVal = Math.abs(aug[col][col]);
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(aug[row][col]) > maxVal) {
        maxVal = Math.abs(aug[row][col]);
        maxRow = row;
      }
    }
    [aug[col], aug[maxRow]] = [aug[maxRow], aug[col]];

    const pivot = aug[col][col];
    if (Math.abs(pivot) < 1e-12) throw new Error('Singular matrix in invert');
    for (let j = 0; j < 2 * n; j++) aug[col][j] /= pivot;

    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = aug[row][col];
      for (let j = 0; j < 2 * n; j++) {
        aug[row][j] -= factor * aug[col][j];
      }
    }
  }

  return aug.map(row => row.slice(n));
}

// ============================================================
// Feature Normalization
// ============================================================

export interface NormalizationParams {
  means: number[];
  stds: number[];
}

/** Z-score normalize features: (x - mean) / std */
export function normalizeFeatures(X: Matrix): { normalized: Matrix; params: NormalizationParams } {
  const n = X.length;
  const p = X[0].length;
  const means = new Array(p).fill(0);
  const stds = new Array(p).fill(0);

  // Compute means
  for (let j = 0; j < p; j++) {
    for (let i = 0; i < n; i++) means[j] += X[i][j];
    means[j] /= n;
  }

  // Compute standard deviations
  for (let j = 0; j < p; j++) {
    for (let i = 0; i < n; i++) stds[j] += (X[i][j] - means[j]) ** 2;
    stds[j] = Math.sqrt(stds[j] / (n - 1));
    if (stds[j] < 1e-10) stds[j] = 1; // Prevent division by zero for constant features
  }

  // Normalize
  const normalized = X.map(row =>
    row.map((val, j) => (val - means[j]) / stds[j]),
  );

  return { normalized, params: { means, stds } };
}

/** Apply pre-computed normalization to new data */
export function applyNormalization(X: Matrix, params: NormalizationParams): Matrix {
  return X.map(row =>
    row.map((val, j) => (val - params.means[j]) / params.stds[j]),
  );
}

// ============================================================
// Logistic Regression (IRLS — Iteratively Reweighted Least Squares)
// ============================================================

/** Sigmoid function: 1 / (1 + e^-z) */
function sigmoid(z: number): number {
  if (z > 500) return 1;
  if (z < -500) return 0;
  return 1 / (1 + Math.exp(-z));
}

export interface LogisticRegressionModel {
  coefficients: number[];  // [intercept, beta1, beta2, ...]
  standardErrors: number[];
  logLikelihood: number;
  iterations: number;
  featureNames?: string[];
  normParams?: NormalizationParams;
}

export interface LogisticPrediction {
  probability: number;
  confidence: { lower: number; upper: number };
  logOdds: number;
  featureContributions: { name: string; value: number; contribution: number }[];
}

/**
 * Fit logistic regression via IRLS (Iteratively Reweighted Least Squares)
 *
 * X: n x p feature matrix (without intercept column — added automatically)
 * y: n x 1 binary outcomes (0 or 1)
 * maxIter: maximum IRLS iterations (default 25)
 * tol: convergence tolerance on log-likelihood change
 */
export function fitLogistic(
  X: Matrix,
  y: Vector,
  options: {
    maxIter?: number;
    tol?: number;
    normalize?: boolean;
    featureNames?: string[];
  } = {},
): LogisticRegressionModel {
  const { maxIter = 25, tol = 1e-8, normalize = true, featureNames } = options;
  const n = X.length;
  const p = X[0].length;

  // Normalize features for numerical stability
  let normX = X;
  let normParams: NormalizationParams | undefined;
  if (normalize) {
    const result = normalizeFeatures(X);
    normX = result.normalized;
    normParams = result.params;
  }

  // Add intercept column (column of 1s)
  const Xaug: Matrix = normX.map(row => [1, ...row]);
  const pAug = p + 1;

  // Initialize coefficients to zero
  let beta = new Array(pAug).fill(0);
  let prevLL = -Infinity;
  let iterations = 0;

  for (let iter = 0; iter < maxIter; iter++) {
    iterations = iter + 1;

    // Compute predictions: p_i = sigmoid(X_i * beta)
    const pred = Xaug.map(row => {
      const z = row.reduce((s, x, j) => s + x * beta[j], 0);
      return sigmoid(z);
    });

    // Log-likelihood: sum(y_i * ln(p_i) + (1-y_i) * ln(1-p_i))
    let logLikelihood = 0;
    for (let i = 0; i < n; i++) {
      const pi = Math.max(1e-15, Math.min(1 - 1e-15, pred[i]));
      logLikelihood += y[i] * Math.log(pi) + (1 - y[i]) * Math.log(1 - pi);
    }

    // Check convergence
    if (Math.abs(logLikelihood - prevLL) < tol) break;
    prevLL = logLikelihood;

    // IRLS update: beta_new = (X^T W X)^{-1} X^T W z
    // where W = diag(p_i * (1-p_i)) and z = X*beta + W^{-1}(y - p)

    // Build X^T W X (p x p)
    const XtWX = zeros(pAug, pAug);
    const XtWz = new Array(pAug).fill(0);

    for (let i = 0; i < n; i++) {
      const pi = pred[i];
      const w = pi * (1 - pi);
      if (w < 1e-12) continue; // Skip near-certain predictions

      const z_i = Xaug[i].reduce((s, x, j) => s + x * beta[j], 0) + (y[i] - pi) / w;

      for (let j = 0; j < pAug; j++) {
        XtWz[j] += Xaug[i][j] * w * z_i;
        for (let k = 0; k <= j; k++) {
          const val = Xaug[i][j] * w * Xaug[i][k];
          XtWX[j][k] += val;
          if (j !== k) XtWX[k][j] += val;
        }
      }
    }

    // Solve for new beta
    try {
      beta = solve(XtWX, XtWz);
    } catch {
      // If matrix is singular, stop iteration
      break;
    }
  }

  // Compute standard errors from inverse of Fisher information (X^T W X)
  const pred = Xaug.map(row => {
    const z = row.reduce((s, x, j) => s + x * beta[j], 0);
    return sigmoid(z);
  });

  const XtWX = zeros(pAug, pAug);
  for (let i = 0; i < n; i++) {
    const pi = pred[i];
    const w = pi * (1 - pi);
    for (let j = 0; j < pAug; j++) {
      for (let k = 0; k <= j; k++) {
        const val = Xaug[i][j] * w * Xaug[i][k];
        XtWX[j][k] += val;
        if (j !== k) XtWX[k][j] += val;
      }
    }
  }

  let standardErrors: number[];
  try {
    const covMatrix = invert(XtWX);
    standardErrors = covMatrix.map((row, i) => Math.sqrt(Math.max(0, row[i])));
  } catch {
    standardErrors = new Array(pAug).fill(NaN);
  }

  // Final log-likelihood
  let logLikelihood = 0;
  for (let i = 0; i < n; i++) {
    const pi = Math.max(1e-15, Math.min(1 - 1e-15, pred[i]));
    logLikelihood += y[i] * Math.log(pi) + (1 - y[i]) * Math.log(1 - pi);
  }

  return {
    coefficients: beta,
    standardErrors,
    logLikelihood,
    iterations,
    featureNames: featureNames ? ['intercept', ...featureNames] : undefined,
    normParams,
  };
}

/**
 * Predict probability using a fitted logistic regression model
 * features: raw feature values (same order as training X)
 */
export function predictLogistic(
  model: LogisticRegressionModel,
  features: number[],
  alpha = 0.10, // 90% confidence interval
): LogisticPrediction {
  // Normalize features if model was trained with normalization
  let normFeatures = features;
  if (model.normParams) {
    normFeatures = features.map((v, j) =>
      (v - model.normParams!.means[j]) / model.normParams!.stds[j],
    );
  }

  // Compute log-odds
  const augFeatures = [1, ...normFeatures];
  const logOdds = augFeatures.reduce((s, x, j) => s + x * model.coefficients[j], 0);
  const probability = sigmoid(logOdds);

  // Standard error of prediction (delta method)
  const se = Math.sqrt(
    augFeatures.reduce((s, xi, i) =>
      s + augFeatures.reduce((s2, xj, j) =>
        s2 + xi * xj * (model.standardErrors[i] * model.standardErrors[j]), 0), 0),
  );

  const z = 1.645; // 90% CI (use normalInverseCDF for other levels)
  const lowerLogOdds = logOdds - z * se;
  const upperLogOdds = logOdds + z * se;

  // Feature contributions
  const featureContributions = augFeatures.map((val, j) => ({
    name: model.featureNames?.[j] || `feature_${j}`,
    value: j === 0 ? 1 : features[j - 1],
    contribution: val * model.coefficients[j],
  }));

  return {
    probability,
    confidence: {
      lower: sigmoid(lowerLogOdds),
      upper: sigmoid(upperLogOdds),
    },
    logOdds,
    featureContributions,
  };
}

// ============================================================
// Linear Regression (OLS via Normal Equations)
// ============================================================

export interface LinearRegressionModel {
  coefficients: number[];  // [intercept, beta1, beta2, ...]
  standardErrors: number[];
  rSquared: number;
  adjustedRSquared: number;
  residualStdError: number;
  featureNames?: string[];
  normParams?: NormalizationParams;
}

export interface LinearPrediction {
  predicted: number;
  confidence: { lower: number; upper: number };
  prediction: { lower: number; upper: number }; // Wider — includes residual variance
  featureContributions: { name: string; value: number; contribution: number }[];
}

/**
 * Fit linear regression via OLS: beta = (X^T X)^{-1} X^T y
 */
export function fitLinear(
  X: Matrix,
  y: Vector,
  options: { normalize?: boolean; featureNames?: string[] } = {},
): LinearRegressionModel {
  const { normalize = true, featureNames } = options;
  const n = X.length;
  const p = X[0].length;

  let normX = X;
  let normParams: NormalizationParams | undefined;
  if (normalize) {
    const result = normalizeFeatures(X);
    normX = result.normalized;
    normParams = result.params;
  }

  // Add intercept
  const Xaug: Matrix = normX.map(row => [1, ...row]);
  const pAug = p + 1;

  // Normal equations: (X^T X) beta = X^T y
  const Xt = transpose(Xaug);
  const XtX = matMul(Xt, Xaug);
  const Xty = matVecMul(Xt, y);

  const coefficients = solve(XtX, Xty);

  // Residuals and R-squared
  const yPred = matVecMul(Xaug, coefficients);
  const yMean = y.reduce((s, v) => s + v, 0) / n;
  let ssRes = 0, ssTot = 0;
  for (let i = 0; i < n; i++) {
    ssRes += (y[i] - yPred[i]) ** 2;
    ssTot += (y[i] - yMean) ** 2;
  }

  const rSquared = ssTot > 0 ? 1 - ssRes / ssTot : 0;
  const adjustedRSquared = 1 - (1 - rSquared) * (n - 1) / (n - pAug);
  const residualStdError = Math.sqrt(ssRes / (n - pAug));

  // Standard errors from (X^T X)^{-1} * sigma^2
  let standardErrors: number[];
  try {
    const sigma2 = ssRes / (n - pAug);
    const covMatrix = invert(XtX);
    standardErrors = covMatrix.map((row, i) => Math.sqrt(Math.max(0, row[i] * sigma2)));
  } catch {
    standardErrors = new Array(pAug).fill(NaN);
  }

  return {
    coefficients,
    standardErrors,
    rSquared,
    adjustedRSquared,
    residualStdError,
    featureNames: featureNames ? ['intercept', ...featureNames] : undefined,
    normParams,
  };
}

/**
 * Predict using a fitted linear regression model
 */
export function predictLinear(
  model: LinearRegressionModel,
  features: number[],
  alpha = 0.10,
): LinearPrediction {
  let normFeatures = features;
  if (model.normParams) {
    normFeatures = features.map((v, j) =>
      (v - model.normParams!.means[j]) / model.normParams!.stds[j],
    );
  }

  const augFeatures = [1, ...normFeatures];
  const predicted = augFeatures.reduce((s, x, j) => s + x * model.coefficients[j], 0);

  // Confidence interval for the mean response
  const z = 1.645; // 90% CI
  const seMean = Math.sqrt(
    augFeatures.reduce((s, xi, i) =>
      s + augFeatures.reduce((s2, xj, j) =>
        s2 + xi * xj * (model.standardErrors[i] ** 2) * (i === j ? 1 : 0), 0), 0),
  );

  // Prediction interval (includes residual variance)
  const sePred = Math.sqrt(seMean ** 2 + model.residualStdError ** 2);

  const featureContributions = augFeatures.map((val, j) => ({
    name: model.featureNames?.[j] || `feature_${j}`,
    value: j === 0 ? 1 : features[j - 1],
    contribution: val * model.coefficients[j],
  }));

  return {
    predicted,
    confidence: { lower: predicted - z * seMean, upper: predicted + z * seMean },
    prediction: { lower: predicted - z * sePred, upper: predicted + z * sePred },
    featureContributions,
  };
}
