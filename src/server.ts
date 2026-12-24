// Mili — Server entrypoint
// For API routes, cron jobs, and server-side code only. Never import from client components.

// API handler + tool registration
export { handleMiliChat, FREE_DAILY_LIMIT } from './api/chat-handler';
export { configureLimits, getLimits, getGlobalBudgetStatus } from './api/chat-handler';
export type { RateLimits, TokenUsage, ChatOutcome } from './api/chat-handler';
export { registerToolHandlers, TOOL_DECLARATIONS, executeToolCall } from './lib/tools';
export { fitToolResult, toModelResult, extractVisualizations, MAX_RESULT_SIZE } from './lib/tool-result';
export { createSupabaseHandlers } from './lib/supabase-handlers';
export { getGeminiClient, getSystemPrompt, GEMINI_MODEL } from './lib/gemini';

// Security
export { checkRateLimit, recordQuestion, validateChatInput, sanitizeToolArgs, sanitizeQueryArg, sanitizeToolOutput, filterResponseContent } from './lib/security';
export {
  withSecurityHeaders, withCorsHeaders, validateOrigin, handlePreflight,
  validateRequest, safeErrorResponse, secureJsonResponse, logSecurityEvent,
} from './lib/security-headers';
export { evaluatePolicyScope, type PolicyDecision, type PolicyDecisionLabel } from './lib/policy';

// Cache (for host app monitoring)
export { ResponseCache } from './lib/cache';

// Analytics (for direct use outside chat)
export { getSituationalSplits, getEloRatings, eloTeamList, predictMatchup, detectTrends } from './lib/analytics';

// Briefings & Predictions (for direct use / cron jobs)
export { generateDayBriefings, generateSingleBriefing } from './lib/briefings';
export { logPrediction, gradePredictions, getPredictionRecord } from './lib/predictions';

// Odds Aggregator
export { getAggregatedOdds, getAggregatedOddsForDay } from './lib/odds-aggregator';

// Daily Digest
export { generateDailyDigest, getMultiSportDigest } from './lib/daily-digest';

// Comparison & Simulation
export { compareTeams, simulateSeason } from './lib/comparison';
export { getTeamDashboard } from './lib/team-dashboard';
export { getSoccerTeamProcessProfile, type SoccerTeamProcessProfile } from './lib/soccer-process';
export { fetchNBAPlayerShotProfile, type NBAPlayerShotProfileResult, type NBAShotZoneProfile } from './lib/nba-player-stats';

// Convince Me
export { convinceMe } from './lib/convince-me';

// March Madness
export {
  getMarchMadnessBracket, getMarchMadnessUpsets, getCinderellaTracker,
  getMarchMadnessPredictions, getMarchMadnessRecap, getMarchMadnessStats,
} from './lib/march-madness';

// Tournament Analytics
export {
  buildTournamentProfiles, getTeamTournamentProfile, simulateBracket,
  log5Probability, trsAdjustedProbability,
  ARCHETYPE_PROFILES, HISTORICAL_BASELINES, HISTORICAL_SEED_WIN_RATES, AVG_TOURNAMENT_WINS_BY_SEED,
} from './lib/tournament-profile';

// Statistical Math Library
export {
  // Distributions
  poissonPMF, poissonCDF, poissonMatchGrid, poissonOverUnder,
  normalCDF, normalPDF, normalInverseCDF,
  betaPDF, betaCDF, betaMean, betaCredibleInterval,
  // Regression
  fitLogistic, predictLogistic, fitLinear, predictLinear,
  // Bayesian
  uninformativePrior, informativePrior, updateBeta, bayesianEloUpdate,
  shrinkRate, regressToMean,
  // Statistics
  mean, variance, stdDev, pearsonCorrelation, welchTTest,
  brierScore, brierSkillScore, calibrationReport,
  meanConfidenceInterval, proportionConfidenceInterval,
  // Value math
  expectedValue, kellyCriterion, closingLineValue, americanToDecimal,
  removeVig, calculatePerformance,
} from './lib/math';

// Multi-Sport Odds Engine
export { getMarketOdds, getModelVsMarket, scanForValue } from './lib/odds-engine';
export {
  fetchSportOdds, getAllSportOdds, getGameOdds, getOddsBudgetStatus,
  type OddsSport, type SportsbookOdds,
} from './lib/the-odds-api';

// Sport-Specific Advanced Metrics
export {
  pythagoreanExpectation, getPythagoreanAnalysis,
  getStrengthOfSchedule, getScheduleFactors,
  getNBAAdvancedStats, getNBALeagueAdvancedStats,
  parseLeagueShotLocations,
  getNFLAdvancedStats,
  getMLBAdvancedStats, simulateMLBGame,
  getLeagueGoalStats, simulateSoccerMatch,
  getNHLAdvancedStats, simulateNHLGame,
} from './lib/metrics';

// Multi-Factor Prediction Model
export { predictGame, resolveEloTeam, type EloTeamResolution, type ModelPrediction, type FeatureVector, type SportFeatures } from './lib/model';

// Value Detection Engine
export { logValueEdge, gradeValueEdges, getValueRecord } from './lib/value/scanner';

// Player Impact Engine
export { getPlayerImpact, type PlayerImpact, type PlayerAbsence } from './lib/player-impact';

// Line Movement Tracker
export { captureOddsSnapshot, captureOddsBatch, getLineMovement, type LineMovement, type OddsSnapshot } from './lib/line-movement';

// MLB Intelligence
export {
  analyzeMLBHitterProfile,
  analyzeMLBPitcherProfile,
  type MLBHitterContactProfile,
  type MLBPitcherProfile,
} from './lib/mlb-intelligence';

// Soccer Event Intelligence
export { analyzeSoccerProgressivePassingProfile, analyzeSoccerTeamSpatialProfile } from './lib/soccer-events/intelligence';
export type {
  SoccerProgressivePassingProfile,
  SoccerProgressivePassSample,
  SoccerPassConnectionSummary,
  SoccerFieldThird,
  SoccerLane,
  NormalizedSoccerEvent,
  SoccerSpatialZoneCell,
  SoccerTeamSpatialProfile,
} from './lib/soccer-events/types';

// Soccer Match Intelligence
export {
  analyzeSoccerMatch,
  analyzeSoccerStyleProfile,
  analyzeSoccerTeamStyle,
  compareSoccerTeamStyles,
  analyzeSoccerMatchup,
  type SoccerMatchIntelligence,
  type SoccerMatchupIntelligence,
  type SoccerMatchStyleProfile,
  type SoccerTeamStyleComparison,
  type SoccerTeamStyleReport,
  type SoccerTeamPassingProfile,
  type SoccerTeamStyleProfile,
} from './lib/soccer-intelligence';
