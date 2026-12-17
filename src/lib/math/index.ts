// Mili Statistical Math Library
// Pure TypeScript, zero dependencies
// Foundation for Moneyball-level sports analytics

// Probability Distributions
export {
  // Gamma
  lnGamma, gamma,
  // Normal
  normalPDF, normalCDF, normalInverseCDF,
  // Poisson
  poissonPMF, poissonCDF, poissonMean, poissonVariance,
  poissonMatchGrid, poissonOverUnder,
  // Binomial
  binomialPMF, binomialAtLeast, binomialAtLeastFractionalN,
  // Beta
  lnBeta, betaPDF, betaCDF, betaMean, betaVariance, betaMode,
  betaCredibleInterval, betaQuantile,
  // Log-Normal
  logNormalPDF, logNormalCDF, fitLogNormal,
} from './distributions';

// Regression Models
export {
  // Feature handling
  normalizeFeatures, applyNormalization,
  // Logistic regression (win/loss prediction)
  fitLogistic, predictLogistic,
  // Linear regression (point spread prediction)
  fitLinear, predictLinear,
  // Types
  type NormalizationParams,
  type LogisticRegressionModel, type LogisticPrediction,
  type LinearRegressionModel, type LinearPrediction,
} from './regression';

// Bayesian Methods
export {
  // Beta-Binomial priors
  uninformativePrior, informativePrior, leaguePrior,
  // Bayesian updating
  updateBeta, probAGreaterThanB,
  // Bayesian Elo
  bayesianEloUpdate, bayesianEloPrediction,
  // Empirical Bayes shrinkage
  shrinkRate, regressToMean,
  // Types
  type BetaPrior, type BetaPosterior,
  type BayesianEloTeam,
} from './bayesian';

// Core Statistics
export {
  // Descriptive
  mean, variance, stdDev, standardError, median, percentile,
  zScore, percentileRank,
  // Correlation
  pearsonCorrelation, covariance, correlationStrength,
  // Confidence intervals
  meanConfidenceInterval, proportionConfidenceInterval,
  // Hypothesis testing
  welchTTest,
  // Calibration
  brierScore, brierSkillScore, calibrationCurve,
  predictionSharpness, calibrationReport,
  // Types
  type ConfidenceInterval, type TTestResult,
  type CalibrationBucket, type CalibrationReport,
} from './statistics';

// Betting Value Mathematics
export {
  // Odds conversion
  americanToDecimal, decimalToAmerican,
  americanToImplied, decimalToImplied,
  removeVig, removeVig3Way,
  // Expected value
  expectedValue, expectedValueAmerican,
  // Kelly criterion
  kellyCriterion, kellyCriterionAmerican,
  // Closing line value
  closingLineValue,
  // Performance tracking
  calculatePerformance,
  // Types
  type EVResult, type KellyResult, type CLVResult, type PerformanceMetrics,
} from './value';
