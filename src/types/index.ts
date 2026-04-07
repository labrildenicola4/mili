// Types for the Mili AI chat system

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export type StreamChunkType = 'text' | 'tool_call' | 'tool_result' | 'done' | 'error' | 'rate_limited' | 'warning';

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

export interface StreamChunkWarning {
  type: 'warning';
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
  | StreamChunkWarning
  | StreamChunkRateLimited;

export interface ChatUsage {
  count: number;
  limit: number;
  tier: 'free' | 'pro';
}

// Tool display names for the UI
export const TOOL_DISPLAY_NAMES: Record<string, string> = {
  // NBA
  get_nba_games: 'NBA scores',
  get_nba_game_details: 'NBA box score',
  get_nba_standings: 'NBA standings',
  get_nba_leaders: 'NBA stat leaders',
  get_nba_team_details: 'NBA team info',
  get_nba_team_rankings: 'NBA rankings',
  // NFL
  get_nfl_games: 'NFL scores',
  get_nfl_game_details: 'NFL game details',
  get_nfl_standings: 'NFL standings',
  get_nfl_leaders: 'NFL stat leaders',
  get_nfl_team_stats: 'NFL team stats',
  // MLB
  get_mlb_games: 'MLB scores',
  get_mlb_game_details: 'MLB box score',
  get_mlb_standings: 'MLB standings',
  get_mlb_team_details: 'MLB team info',
  get_mlb_player_stats: 'MLB player stats',
  get_mlb_live_play: 'MLB live play-by-play',
  get_mlb_leaders: 'MLB stat leaders',
  get_mlb_roster: 'MLB roster',
  get_mlb_matchup: 'MLB matchup sim',
  // MLB Statcast
  get_mlb_statcast_leaders: 'Statcast leaders',
  get_mlb_expected_stats: 'expected stats (xBA/xSLG)',
  get_mlb_percentiles: 'Statcast percentiles',
  get_mlb_sprint_speed: 'sprint speed leaders',
  get_mlb_pitch_arsenal: 'pitch arsenal breakdown',
  // College Basketball
  get_college_basketball_games: 'college basketball scores',
  get_college_basketball_game_details: 'college basketball box score',
  get_college_basketball_standings: 'college basketball standings',
  get_college_basketball_rankings: 'Top 25 rankings',
  // College Football
  get_college_football_games: 'college football scores',
  get_college_football_standings: 'college football standings',
  get_college_football_rankings: 'CFP rankings',
  // Soccer
  get_soccer_fixtures: 'soccer fixtures',
  get_soccer_match_details: 'match details',
  get_soccer_match_intelligence: 'match intelligence',
  get_soccer_match_style_profile: 'style profile',
  get_soccer_standings: 'league table',
  get_soccer_top_scorers: 'top scorers',
  get_soccer_team_info: 'team info',
  get_soccer_team_style_profile: 'team style',
  compare_soccer_team_styles: 'style comparison',
  get_soccer_matchup_intelligence: 'matchup preview',
  // Odds & Betting
  get_game_odds: 'game odds',
  get_odds_comparison: 'odds comparison',
  // Search & Analysis
  search_players: 'searching players',
  search_teams: 'searching teams',
  get_head_to_head: 'head-to-head history',
  get_injuries: 'injury report',
  // Analytics
  get_situational_splits: 'analyzing situational splits',
  get_elo_ratings: 'computing Elo power ratings',
  predict_matchup: 'predicting matchup',
  detect_trends: 'detecting trends',
  // Broadcast Stats & Win Probability
  get_broadcast_stats: 'crunching team stats',
  get_win_probability: 'calculating win probability',
  // Briefings & Predictions
  get_day_briefings: 'generating game briefings',
  get_single_briefing: 'building game preview',
  get_prediction_record: 'pulling prediction record',
  // Aggregated Odds
  get_aggregated_odds: 'aggregating odds sources',
  // Daily Digest
  get_daily_digest: 'compiling daily digest',
  // Comparison & Simulation
  compare_teams: 'comparing teams',
  simulate_season: 'simulating season',
  // Convince Me
  convince_me: 'building the case',
  // March Madness
  get_march_madness_bracket: 'loading bracket',
  get_march_madness_upsets: 'tracking upsets',
  get_march_madness_cinderellas: 'finding Cinderellas',
  get_march_madness_predictions: 'predicting tournament games',
  get_march_madness_recap: 'recapping the day',
  get_march_madness_stats: 'tournament overview',
  // Tournament Analytics
  get_tournament_profiles: 'profiling tournament teams',
  get_team_tournament_profile: 'building team profile',
  simulate_bracket: 'simulating the bracket',
  // Advanced Analytics (Moneyball Engine)
  get_advanced_stats: 'computing advanced stats',
  get_market_odds: 'scanning sportsbook odds',
  find_value_opportunities: 'scanning for value edges',
  get_model_probability: 'running ensemble model',
  get_prediction_calibration: 'checking calibration',
  run_scoring_simulation: 'simulating scores',
  get_schedule_factors: 'analyzing schedule factors',
  // Moneyball — Player Impact, Line Movement, Performance
  get_player_impact: 'analyzing player impact',
  get_line_movement: 'tracking line movement',
  get_value_record: 'pulling value edge record',
  get_model_performance: 'loading Moneyball dashboard',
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
