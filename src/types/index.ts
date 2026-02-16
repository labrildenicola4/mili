// Types for the Mili AI chat system

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export type StreamChunkType = 'text' | 'tool_call' | 'tool_result' | 'done' | 'error' | 'rate_limited';

export interface StreamChunkText {
  type: 'text';
  content: string;
}

export interface StreamChunkToolCall {
  type: 'tool_call';
  name: string;
  displayName: string;
}

export interface StreamChunkToolResult {
  type: 'tool_result';
  name: string;
}

export interface StreamChunkDone {
  type: 'done';
  usage?: {
    input: number;
    output: number;
  };
}

export interface StreamChunkError {
  type: 'error';
  message: string;
}

export interface StreamChunkRateLimited {
  type: 'rate_limited';
  count: number;
  limit: number;
}

export type StreamChunk =
  | StreamChunkText
  | StreamChunkToolCall
  | StreamChunkToolResult
  | StreamChunkDone
  | StreamChunkError
  | StreamChunkRateLimited;

export interface ChatUsage {
  count: number;
  limit: number;
  tier: 'free' | 'pro';
}

// Tool display names for the UI
export const TOOL_DISPLAY_NAMES: Record<string, string> = {
  get_nba_games: 'NBA scores',
  get_nba_game_details: 'NBA box score',
  get_nba_standings: 'NBA standings',
  get_nba_leaders: 'NBA stat leaders',
  get_nba_team_details: 'NBA team info',
  get_nba_team_rankings: 'NBA rankings',
  get_nfl_games: 'NFL scores',
  get_nfl_game_details: 'NFL game details',
  get_nfl_standings: 'NFL standings',
  get_nfl_leaders: 'NFL stat leaders',
  get_nfl_team_stats: 'NFL team stats',
  get_mlb_games: 'MLB scores',
  get_mlb_game_details: 'MLB box score',
  get_mlb_standings: 'MLB standings',
  get_mlb_team_details: 'MLB team info',
  get_college_basketball_games: 'college basketball scores',
  get_college_basketball_game_details: 'college basketball box score',
  get_college_basketball_standings: 'college basketball standings',
  get_college_basketball_rankings: 'Top 25 rankings',
  get_college_football_games: 'college football scores',
  get_college_football_standings: 'college football standings',
  get_college_football_rankings: 'CFP rankings',
  get_soccer_fixtures: 'soccer fixtures',
  get_soccer_match_details: 'match details',
  get_soccer_standings: 'league table',
  get_soccer_top_scorers: 'top scorers',
  get_soccer_team_info: 'team info',
};

// Theme interface - Mili accepts this from the host app
export interface MiliTheme {
  bg: string;
  bgSecondary: string;
  bgTertiary: string;
  text: string;
  textSecondary: string;
  accent: string;
  gold: string;
  border: string;
}

// Configuration that the host app passes to Mili
export interface MiliConfig {
  apiEndpoint: string;       // e.g. '/api/mili/chat'
  usageEndpoint: string;     // e.g. '/api/mili/usage'
  theme: MiliTheme;
  darkMode: boolean;
  onUpgradeClick?: () => void;  // Called when user clicks "upgrade to pro"
}
