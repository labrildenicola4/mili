// Mili - AI Sports Intelligence Engine
// Main entry point — exports everything the host app needs

// Components
export { MiliChat } from './components/MiliChat';
export { MiliMessage, ToolCallIndicator } from './components/MiliMessage';
export { MiliInput } from './components/MiliInput';
export { MiliUsageBadge } from './components/MiliUsageBadge';

// Hooks
export { useChat } from './hooks/use-chat';
export { useSubscription } from './hooks/use-subscription';

// Server-side: API handler + tool registration
export { handleMiliChat, FREE_DAILY_LIMIT } from './api/chat-handler';
export { configureLimits, getLimits, getGlobalBudgetStatus } from './api/chat-handler';
export type { RateLimits } from './api/chat-handler';
export { registerToolHandlers, TOOL_DECLARATIONS, executeToolCall } from './lib/tools';
export { createSupabaseHandlers } from './lib/supabase-handlers';
export { getGeminiClient, getSystemPrompt, GEMINI_MODEL } from './lib/gemini';

// Security
export { checkRateLimit, validateChatInput, sanitizeToolArgs, sanitizeQueryArg } from './lib/security';

// Cache (for host app monitoring)
export { ResponseCache } from './lib/cache';

// Analytics (for direct use outside chat)
export { getSituationalSplits, getEloRatings, predictMatchup, detectTrends } from './lib/analytics';

// Briefings & Predictions (for direct use / cron jobs)
export { generateDayBriefings, generateSingleBriefing } from './lib/briefings';
export { logPrediction, gradePredictions, getPredictionRecord } from './lib/predictions';

// Odds Aggregator
export { getAggregatedOdds, getAggregatedOddsForDay } from './lib/odds-aggregator';

// Daily Digest
export { generateDailyDigest, getMultiSportDigest } from './lib/daily-digest';

// Comparison & Simulation
export { compareTeams, simulateSeason } from './lib/comparison';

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

// Types
export type {
  ChatMessage,
  ChatUsage,
  StreamChunk,
  MiliTheme,
  MiliConfig,
} from './types';
export { TOOL_DISPLAY_NAMES } from './types';

// CSS path (host app imports this in their globals.css or layout)
// import '@ball-knowledge/mili/src/styles/mili.css';
