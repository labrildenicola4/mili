// Per-sport ensemble source weights.
//
// Measured by the walk-forward backtest (qa/backtest/), not guessed. The
// original one-size weights (Elo 0.4 / regression 0.35 / market 0.35) are
// kept where the regression source earns its seat; where the measured data
// says it hurts, its weight is zero and the source is skipped entirely.
//
// Aug 2026 walk-forward measurements that set these values:
//   MLB:  Elo 54.1% acc / 0.2495 Brier vs regression 52.1% / 0.2532 —
//         game-level features carry no pitcher information; regression is
//         pure noise on top of Elo. Regression weight -> 0.
//   NBA:  Elo 69.0% vs regression 68.4%, ensemble 69.2% — regression is
//         neutral-to-slightly-positive in the blend. Keep.
//   NHL:  ensemble 57.9% beats Elo 56.4% AND regression 54.7% — the blend
//         genuinely diversifies. Keep.
//   NCAAB: ensemble Brier 0.2145 beats both sources. Keep.
//
// Re-run `npm run backtest` after model changes and update these if the
// measurements move.

export interface SourceWeights {
  elo: number;
  regression: number;
  market: number;
}

const DEFAULT_WEIGHTS: SourceWeights = { elo: 0.4, regression: 0.35, market: 0.35 };

export const SPORT_SOURCE_WEIGHTS: Record<string, SourceWeights> = {
  nba: DEFAULT_WEIGHTS,
  ncaab: DEFAULT_WEIGHTS,
  nhl: DEFAULT_WEIGHTS,
  nfl: DEFAULT_WEIGHTS,
  cfb: DEFAULT_WEIGHTS,
  mlb: { elo: 0.45, regression: 0, market: 0.35 },
};

export function getSourceWeights(sport: string): SourceWeights {
  return SPORT_SOURCE_WEIGHTS[sport] || DEFAULT_WEIGHTS;
}
