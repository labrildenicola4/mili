// Backtest types — walk-forward evaluation of the Mili prediction model
// Pure data shapes: no I/O, no Supabase coupling

/** One finished game, as stored in espn_games_cache */
export interface BacktestGame {
  gameId: string;
  date: string;              // YYYY-MM-DD
  kickoff?: string | null;   // ISO timestamp, used only for intra-day ordering upstream
  homeTeamId?: string | null;
  awayTeamId?: string | null;
  homeTeamName: string;
  awayTeamName: string;
  homeScore: number;
  awayScore: number;
  neutralSite?: boolean | null;
  /**
   * Pre-game-known extra features (e.g. pitcherFipDiff from announced
   * probables). Only keys named in RegressionOptions.features are used;
   * missing keys read as 0 (league average).
   */
  extras?: Record<string, number>;
}

export interface RegressionOptions {
  enabled: boolean;
  /** Minimum accumulated training rows before the first fit (mirrors production's 50-game floor) */
  minTrainingRows: number;
  /** Trailing training window (mirrors production's last-500-games window) */
  maxTrainingRows: number;
  /** Refit cadence, in accumulated training rows */
  refitEvery: number;
  /** IRLS iteration cap (mirrors production) */
  maxIter: number;
  /**
   * Feature vector, by name. Base features: eloDiff, momentumDiff,
   * marginDiff, pythLuckDiff. Any other name reads from game.extras.
   */
  features: string[];
}

export interface EnsembleWeights {
  elo: number;
  regression: number;
}

/**
 * Offseason Elo regression: when a team's gap between games exceeds gapDays,
 * its rating regresses toward 1500 (elo = retain*elo + (1-retain)*1500) and
 * its recent-form history resets. Standard practice for multi-season Elo
 * (rosters change over an offseason); off by default to match production.
 */
export interface SeasonRegressionOptions {
  enabled: boolean;
  gapDays: number;
  retain: number;
}

export interface BacktestOptions {
  /** Both teams need this many completed prior games before a prediction is graded */
  minPriorGames: number;
  regression: RegressionOptions;
  /**
   * Blend weights. Defaults to the production per-sport weights
   * (src/lib/model/weights.ts). regression=0 means the ensemble is Elo-only
   * while the regression source is still trained and reported for comparison.
   */
  ensembleWeights?: EnsembleWeights;
  seasonRegression?: SeasonRegressionOptions;
}

/** Per-game walk-forward prediction record. Probabilities are P(home win). */
export interface PredictionRecord {
  gameId: string;
  date: string;
  homeTeam: string;
  awayTeam: string;
  neutralSite: boolean;
  /** Elo-source probability (3-decimal, matching production rounding) */
  pElo: number;
  /** Regression-source probability, null before the model first activates */
  pReg: number | null;
  /** Ensemble probability (production weights: Elo 0.4, regression 0.35, renormalized) */
  pEnsemble: number;
  /** Expanding home-win base rate at prediction time (climatology baseline) */
  pHomeBase: number;
  homeWon: boolean;
  tie: boolean;
  /** False during warm-up (either team under minPriorGames) — ungraded games still update state */
  graded: boolean;
  homePriorGames: number;
  awayPriorGames: number;
}

export interface CalibrationBin {
  range: [number, number];
  count: number;
  avgForecast: number;
  observedRate: number;
  gap: number;
}

export interface ConfidenceBand {
  range: [number, number];
  n: number;
  correct: number;
  accuracy: number | null;
  avgConfidence: number | null;
}

export interface MonthlySlice {
  month: string;             // YYYY-MM
  n: number;
  accuracy: number;
  brier: number;
}

/** Metrics for one probability source over the graded set it covers */
export interface SourceMetrics {
  n: number;
  correct: number;
  accuracy: number;
  /** Wilson-style 90% CI on accuracy */
  accuracyCI: { lower: number; upper: number };
  brier: number;
  /** Brier skill vs. the graded set's base rate (0 = no skill, higher is better) */
  brierSkill: number;
  logLoss: number;
  /** Expected calibration error: bin-count-weighted |forecast − observed| */
  ece: number;
  sharpness: number;
  calibration: CalibrationBin[];
  confidenceBands: ConfidenceBand[];
}

export interface SportBacktestResult {
  sport: string;
  sportType: string;
  /** CLI-set label distinguishing model variants (e.g. "pitcher-adjusted") */
  variant?: string;
  options: BacktestOptions;
  counts: {
    totalGames: number;
    replayed: number;        // games that updated Elo state
    skippedNoScore: number;  // 0-0 rows skipped entirely (production behavior)
    ties: number;            // replayed but never graded
    graded: number;
    skippedWarmup: number;
  };
  homeWinRate: number;       // among replayed, non-tie games
  sources: {
    elo: SourceMetrics | null;
    regression: SourceMetrics | null;   // over the subset where the model was active
    ensemble: SourceMetrics | null;
    homeBaseline: SourceMetrics | null; // expanding home-rate climatology
  };
  regressionInfo: {
    refits: number;
    trainingRows: number;
    /** Graded games covered by the regression source */
    coverage: number;
  };
  monthly: MonthlySlice[];   // ensemble source, by calendar month
  finalRatings: { name: string; elo: number; gamesPlayed: number; wins: number }[];
  predictions: PredictionRecord[];
}
