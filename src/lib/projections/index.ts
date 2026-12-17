// Player projection engines — walk-forward measured before anything ships.
// v1: MLB starting pitchers (strikeouts, innings) from mili_mlb_pitcher_gamelogs.

export {
  PitcherProjectionTracker, runPitcherBacktest, DEFAULT_PITCHER_OPTIONS, inGradeWindow, type GradeWindow,
  type PitcherAppearance, type ProbableStart,
  type PitcherProjection, type PitcherProjectionOptions, type PitcherBacktestResult,
} from './pitcher';
export {
  HitterProjectionTracker, runHitterBacktest, DEFAULT_HITTER_OPTIONS,
  type HitterAppearance, type Hand,
  type HitterProjection, type HitterProjectionOptions, type HitterBacktestResult,
} from './hitter';
