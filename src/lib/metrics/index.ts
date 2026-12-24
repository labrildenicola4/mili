// Sport-Specific Advanced Metrics
// Each module derives stats from existing espn_games_cache data

// Cross-sport
export {
  pythagoreanExpectation, getPythagoreanAnalysis,
  getStrengthOfSchedule, getScheduleFactors,
  type PythagoreanResult, type SOSResult, type ScheduleFactors,
} from './common';

// NBA
export {
  getNBAAdvancedStats, getNBALeagueAdvancedStats,
  type NBAAdvancedStats,
} from './nba';

export {
  getNBAShotValue, getNBALeagueShotValueTable, parseLeagueShotLocations,
  type NBATeamShotValue, type TeamZoneStats,
} from './nba-shot-value';

export {
  getNBAClutchProfile,
  type NBAClutchProfile,
} from './nba-clutch';

// NFL
export {
  getNFLAdvancedStats,
  type NFLAdvancedStats,
} from './nfl';

// MLB
export {
  getMLBAdvancedStats, simulateMLBGame,
  type MLBAdvancedStats, type MLBPoissonMatchResult,
} from './mlb';

// Soccer
export {
  getLeagueGoalStats, simulateSoccerMatch,
  type PoissonMatchResult, type LeagueGoalStats,
} from './soccer';

// NHL
export {
  getNHLAdvancedStats, simulateNHLGame,
  type NHLAdvancedStats, type NHLPoissonResult,
} from './hockey';
