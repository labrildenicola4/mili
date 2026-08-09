// Walk-forward backtest harness — public API
// Pure computation: callers fetch games (see scripts/run-backtest.mjs) and
// feed them here in chronological order.

export { runWalkForwardBacktest, DEFAULT_OPTIONS } from './engine';
export { computeSourceMetrics, monthlySlices, type GradedPoint } from './metrics';
export { renderBacktestReport, type ReportMeta } from './report';
export type {
  BacktestGame, BacktestOptions, RegressionOptions,
  PredictionRecord, SourceMetrics, SportBacktestResult,
  CalibrationBin, ConfidenceBand, MonthlySlice,
} from './types';
