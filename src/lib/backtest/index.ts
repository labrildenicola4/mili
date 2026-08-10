// Walk-forward backtest harness — public API
// Pure computation: callers fetch games (see scripts/run-backtest.mjs) and
// feed them here in chronological order.

export { runWalkForwardBacktest, DEFAULT_OPTIONS, BASE_FEATURE_NAMES } from './engine';
export { computeSourceMetrics, monthlySlices, type GradedPoint } from './metrics';
export { renderBacktestReport, renderSoccerReport, type ReportMeta } from './report';
export {
  runSoccerBacktest, aggregateSoccerModelMetrics, computeThreeWayMetrics,
  DEFAULT_SOCCER_OPTIONS,
  type SoccerFixture, type SoccerBacktestOptions, type SoccerLeagueResult,
  type SoccerPredictionRecord, type ThreeWayMetrics, type Outcome,
} from './soccer';
export {
  buildPitcherFeatureProvider, PitcherQualityTracker,
  type ProbableGame, type PitcherLog, type PitcherProviderDiagnostics,
} from './mlb-pitchers';
export type {
  BacktestGame, BacktestOptions, RegressionOptions, EnsembleWeights,
  PredictionRecord, SourceMetrics, SportBacktestResult,
  CalibrationBin, ConfidenceBand, MonthlySlice,
} from './types';
