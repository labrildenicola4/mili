// Mili Tool declarations and executor
// Tools query the Supabase database (populated by crons) or use built-in handlers

import type { FunctionDeclaration } from '@google/genai';
import { TOOL_DISPLAY_NAMES } from '../types';

// ============================================================
// Tool handler registry
// ============================================================

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ToolHandler = (args: any) => Promise<any>;

const TOOL_REGISTRY: Map<string, ToolHandler> = new Map();

/**
 * Register tool handlers. Called once during app startup.
 * Handlers should query Supabase directly — no external API calls needed.
 *
 * Example:
 *   registerToolHandlers({
 *     get_nba_games: async (args) => {
 *       const { data } = await supabase
 *         .from('nba_games')
 *         .select('*')
 *         .eq('date', args.date || todayET())
 *       return data
 *     },
 *   });
 */
export function registerToolHandlers(handlers: Record<string, ToolHandler>): void {
  for (const [name, handler] of Object.entries(handlers)) {
    TOOL_REGISTRY.set(name, handler);
  }
}

// ============================================================
// NBA Tool Declarations
// ============================================================

const get_nba_games: FunctionDeclaration = {
  name: 'get_nba_games',
  description: 'Get NBA games for a specific date. Returns scores, game status, teams, venue, broadcast info, and records.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      date: { type: 'string', description: 'Date in YYYY-MM-DD format. Omit for today\'s games.' },
    },
  },
};

const get_nba_game_details: FunctionDeclaration = {
  name: 'get_nba_game_details',
  description: 'Get detailed box score for a specific NBA game, including per-player stats (points, rebounds, assists, FG%, 3P%, FT%, minutes) and team totals.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      game_id: { type: 'string', description: 'ESPN game ID' },
    },
    required: ['game_id'],
  },
};

const get_nba_standings: FunctionDeclaration = {
  name: 'get_nba_standings',
  description: 'Get current NBA standings by conference (Eastern and Western), including wins, losses, win percentage, games behind, streak, and last 10 record.',
  parametersJsonSchema: { type: 'object', properties: {} },
};

const get_nba_leaders: FunctionDeclaration = {
  name: 'get_nba_leaders',
  description: 'Get current NBA per-game leaders in points, rebounds, assists, steals, and blocks. Uses current-season player data with a minimum-games filter to avoid tiny-sample noise.',
  parametersJsonSchema: { type: 'object', properties: {} },
};

const get_nba_team_details: FunctionDeclaration = {
  name: 'get_nba_team_details',
  description: 'Get NBA team info including roster with per-player season stats (PPG, RPG, APG, FG%, 3P%, FT%), team record, and team color/logo.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      team_id: { type: 'string', description: 'ESPN team ID (e.g. "13" for Lakers, "2" for Celtics)' },
    },
    required: ['team_id'],
  },
};

const get_nba_player_stats: FunctionDeclaration = {
  name: 'get_nba_player_stats',
  description: 'Get an NBA player\'s season averages, team, position, and resolution details. Supports natural inputs like "2021 Steph", "Luka Mavs", or "Shai Thunder", with optional historical season lookup when data is available.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      player_name: { type: 'string', description: 'Player name, optionally including natural season or team hints like "2021 Steph" or "Luka Mavs".' },
      season: { type: 'number', description: 'Optional explicit season start year, e.g. 2021 for the 2021-22 NBA season.' },
    },
    required: ['player_name'],
  },
};

const get_nba_player_shot_profile: FunctionDeclaration = {
  name: 'get_nba_player_shot_profile',
  description: 'Get an NBA player\'s shot profile from stats.nba.com. Returns shot-diet mix, zone accuracy, rim vs mid-range vs three-point share, league-relative zone FG%, and chart-ready visuals. Supports natural inputs like "Steph", "2021 KD", or "Brunson Knicks".',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      player_name: { type: 'string', description: 'Player name, optionally including natural season or team hints like "2021 Steph" or "Brunson Knicks".' },
      season: { type: 'number', description: 'Optional explicit season start year, e.g. 2021 for the 2021-22 NBA season.' },
    },
    required: ['player_name'],
  },
};

const get_nba_team_rankings: FunctionDeclaration = {
  name: 'get_nba_team_rankings',
  description: 'Get NBA team power rankings built from current-season advanced metrics: net rating, offensive/defensive rating, pace, scoring margin, and Pythagorean over/under-performance.',
  parametersJsonSchema: { type: 'object', properties: {} },
};

const get_nba_shot_value: FunctionDeclaration = {
  name: 'get_nba_shot_value',
  description: 'Baseball-Savant-style shot-value breakdown for an NBA team. Decomposes offense into two Moneyball signals: shot quality (xPPS vs league — shot-diet edge) and shot making (actual PPS above or below expected — finishing/regression signal). Returns zone-by-zone attempt shares vs league, make-rate vs league, and chart-ready visuals. Use for "how good is this team\'s shot profile?", "are their makes sustainable?", "who takes the best/worst shots in the NBA?"',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      team: { type: 'string', description: 'NBA team name, e.g. "Celtics", "Thunder", "Knicks".' },
      season_type: { type: 'string', description: 'Optional: "Regular Season" (default) or "Playoffs".' },
    },
    required: ['team'],
  },
};

const get_nba_clutch_profile: FunctionDeclaration = {
  name: 'get_nba_clutch_profile',
  description: 'Analyzes an NBA team\'s close-game record vs overall record. Identifies regression candidates — teams with unsustainably high or low close-game winPct (which historically regresses to ~50%). Returns close-game record, blowout record, clutch edge, and a regression verdict. Use for "are they really clutch or just lucky?", "which team is due to fall off?", or "is this hot streak real?"',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      team: { type: 'string', description: 'NBA team name, e.g. "Nuggets", "Lakers".' },
    },
    required: ['team'],
  },
};

const compare_nba_players: FunctionDeclaration = {
  name: 'compare_nba_players',
  description: 'Compare two NBA players side by side with chart-ready visualizations. Supports natural phrases like "2021 Steph vs 2025 Brunson", "2018 KD vs 2025 Wemby", or "Luka Mavs vs Shai Thunder". Optional season_1 and season_2 let Mili compare different seasons, including same-player season vs season. Returns per-game production, shooting efficiency, workload context, and radar-style profile visuals.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      player_1: { type: 'string', description: 'First player name, optionally including natural season or team hints like "2021 Steph" or "Luka Mavs".' },
      player_2: { type: 'string', description: 'Second player name, optionally including natural season or team hints like "2025 Brunson" or "Shai Thunder".' },
      season_1: { type: 'number', description: 'Optional explicit season start year for player_1, e.g. 2021 for the 2021-22 NBA season.' },
      season_2: { type: 'number', description: 'Optional explicit season start year for player_2, e.g. 2025 for the 2025-26 NBA season.' },
    },
    required: ['player_1', 'player_2'],
  },
};

// ============================================================
// NFL Tool Declarations
// ============================================================

const get_nfl_games: FunctionDeclaration = {
  name: 'get_nfl_games',
  description: 'Get NFL games for a specific date or the current week. Returns scores, quarters, venue, and broadcast info.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      date: { type: 'string', description: 'Date in YYYY-MM-DD format. Omit for current week.' },
    },
  },
};

const get_nfl_game_details: FunctionDeclaration = {
  name: 'get_nfl_game_details',
  description: 'Get detailed summary for a specific NFL game including scoring plays, key stats, and game recap.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      game_id: { type: 'string', description: 'ESPN game ID' },
    },
    required: ['game_id'],
  },
};

const get_nfl_standings: FunctionDeclaration = {
  name: 'get_nfl_standings',
  description: 'Get current NFL standings by conference and division, including W-L-T, win percentage, points for/against, and division record.',
  parametersJsonSchema: { type: 'object', properties: {} },
};

const get_nfl_leaders: FunctionDeclaration = {
  name: 'get_nfl_leaders',
  description: 'Get NFL stat leaders in passing yards, passing TDs, rushing yards, rushing TDs, receiving yards, receiving TDs, receptions, sacks, interceptions, and tackles.',
  parametersJsonSchema: { type: 'object', properties: {} },
};

const get_nfl_team_stats: FunctionDeclaration = {
  name: 'get_nfl_team_stats',
  description: 'Get comprehensive NFL team stats including passing, rushing, receiving yards, completion %, turnovers, sacks, and 20+ stat categories with league rankings.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      team_id: { type: 'string', description: 'ESPN NFL team ID' },
    },
    required: ['team_id'],
  },
};

// ============================================================
// MLB Tool Declarations
// ============================================================

const get_mlb_games: FunctionDeclaration = {
  name: 'get_mlb_games',
  description: 'Get MLB games for a specific date or today. Returns scores, probable pitchers, linescore (inning-by-inning), current inning state, count, and outs for live games.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      date: { type: 'string', description: 'Date in YYYY-MM-DD format. Omit for today.' },
    },
  },
};

const get_mlb_game_details: FunctionDeclaration = {
  name: 'get_mlb_game_details',
  description: 'Get detailed MLB box score including full batting order with per-player stats (AVG, HR, RBI, H, R, BB, K, OBP, SLG, OPS) and pitching lines (IP, ERA, K, BB, H, R, ER, pitch count, W/L/S).',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      game_id: { type: 'string', description: 'MLB game ID (gamePk). Get this from get_mlb_games.' },
    },
    required: ['game_id'],
  },
};

const get_mlb_standings: FunctionDeclaration = {
  name: 'get_mlb_standings',
  description: 'Get current MLB standings by division (AL/NL East, Central, West) with W-L, win percentage, games behind, run differential, streak, last 10 record, and wild card GB.',
  parametersJsonSchema: { type: 'object', properties: {} },
};

const get_mlb_team_details: FunctionDeclaration = {
  name: 'get_mlb_team_details',
  description: 'Get MLB team recent game history. For active roster, use get_mlb_roster instead.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      team_id: { type: 'string', description: 'ESPN MLB team ID' },
    },
    required: ['team_id'],
  },
};

const get_mlb_player_stats: FunctionDeclaration = {
  name: 'get_mlb_player_stats',
  description: 'Get MLB player season stats. Searches naturally by name and common shorthand, then returns batting stats (AVG, HR, RBI, OBP, SLG, OPS, H, R, BB, K, SB) or pitching stats (W, L, ERA, WHIP, IP, K, BB, SV). Automatically resolves likely player matches.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      player_name: { type: 'string', description: 'Player name to search (e.g. "Aaron Judge", "Ohtani")' },
      group: { type: 'string', description: '"hitting" or "pitching". Defaults to "hitting".' },
    },
    required: ['player_name'],
  },
};

const get_mlb_live_play: FunctionDeclaration = {
  name: 'get_mlb_live_play',
  description: 'Get live pitch-by-pitch data for an MLB game in progress. Returns current batter/pitcher matchup, pitch sequence (type, speed, call), count, recent plays, and live score.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      game_id: { type: 'string', description: 'MLB game ID (gamePk). Get this from get_mlb_games.' },
    },
    required: ['game_id'],
  },
};

const get_mlb_leaders: FunctionDeclaration = {
  name: 'get_mlb_leaders',
  description: 'Get MLB stat leaders. Available categories: homeRuns, battingAverage, earnedRunAverage, wins, strikeouts, saves, stolenBases, rbi, onBasePercentage, sluggingPercentage, ops, whip, hits, runs, doubles, triples, walks.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      categories: {
        type: 'string',
        description: 'Comma-separated stat categories (e.g. "homeRuns,battingAverage,earnedRunAverage"). Defaults to "homeRuns,battingAverage,earnedRunAverage".',
      },
    },
  },
};

const get_mlb_roster: FunctionDeclaration = {
  name: 'get_mlb_roster',
  description: 'Get the active 26-man MLB roster for a team. Returns player names, positions, jersey numbers, and status.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      team_name: { type: 'string', description: 'Team name, abbreviation, or city (e.g. "Yankees", "NYY", "New York Yankees")' },
    },
    required: ['team_name'],
  },
};

const get_mlb_matchup: FunctionDeclaration = {
  name: 'get_mlb_matchup',
  description: 'Simulate an MLB matchup using a Poisson run model. Returns win probabilities, extra-innings probability, most likely scores, and over/under lines (6.5-9.5). Uses real-time season stats from the MLB API.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      home_team: { type: 'string', description: 'Home team name or abbreviation' },
      away_team: { type: 'string', description: 'Away team name or abbreviation' },
    },
    required: ['home_team', 'away_team'],
  },
};

// ============================================================
// MLB Statcast Tool Declarations (Baseball Savant)
// ============================================================

const get_mlb_statcast_leaders: FunctionDeclaration = {
  name: 'get_mlb_statcast_leaders',
  description: 'Get Statcast batted ball quality leaders — exit velocity, barrel rate, hard hit %, max distance. The gold standard for measuring raw hitting quality beyond traditional stats.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      type: { type: 'string', description: '"batter" or "pitcher". Defaults to "batter".' },
    },
  },
};

const get_mlb_expected_stats: FunctionDeclaration = {
  name: 'get_mlb_expected_stats',
  description: 'Get expected stats (xBA, xSLG, xwOBA) for an MLB player. Compares actual vs expected performance to identify luck, regression candidates, and sustainable production. Also returns xERA for pitchers.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      player_name: { type: 'string', description: 'Player name (e.g. "Aaron Judge", "Ohtani")' },
      type: { type: 'string', description: '"batter" or "pitcher". Defaults to "batter".' },
    },
    required: ['player_name'],
  },
};

const get_mlb_hitter_contact_profile: FunctionDeclaration = {
  name: 'get_mlb_hitter_contact_profile',
  description: 'Build a full MLB hitter profile from season stats plus Statcast expected stats, percentiles, and sprint-speed data. Returns contact quality, plate discipline, athleticism, stolen bases, bolts, home-to-first time, regression signals, style tags, and a plain-English scouting summary.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      player_name: { type: 'string', description: 'Hitter name (e.g. "Aaron Judge", "Bobby Witt Jr.")' },
    },
    required: ['player_name'],
  },
};

const get_mlb_percentiles: FunctionDeclaration = {
  name: 'get_mlb_percentiles',
  description: 'Get Statcast percentile rankings for an MLB player across 15+ metrics: xwOBA, exit velocity, barrel rate, sprint speed, chase rate, whiff rate, bat speed, OAA, and more. Shows where a player ranks league-wide (0-100 percentile).',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      player_name: { type: 'string', description: 'Player name (e.g. "Aaron Judge")' },
      type: { type: 'string', description: '"batter" or "pitcher". Defaults to "batter".' },
    },
    required: ['player_name'],
  },
};

const get_mlb_sprint_speed: FunctionDeclaration = {
  name: 'get_mlb_sprint_speed',
  description: 'Get MLB sprint speed leaders. Returns top 30 fastest players with sprint speed (ft/s), competitive runs, bolts (30+ ft/s runs), and home-to-first times.',
  parametersJsonSchema: { type: 'object', properties: {} },
};

const get_mlb_pitch_arsenal: FunctionDeclaration = {
  name: 'get_mlb_pitch_arsenal',
  description: 'Get a pitcher\'s full pitch arsenal breakdown — pitch types, average velocity, spin rate, and usage percentage for each pitch. Shows the complete pitching toolkit.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      pitcher_name: { type: 'string', description: 'Pitcher name (e.g. "Gerrit Cole", "Skenes")' },
    },
    required: ['pitcher_name'],
  },
};

const get_mlb_pitcher_profile: FunctionDeclaration = {
  name: 'get_mlb_pitcher_profile',
  description: 'Build a full MLB pitcher profile from season stats plus Statcast expected stats, pitcher percentiles, and pitch-arsenal data. Returns bat-missing ability, contact management, command proxy, arsenal depth, regression signals, style tags, and a scouting-style summary.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      pitcher_name: { type: 'string', description: 'Pitcher name (e.g. "Paul Skenes", "Gerrit Cole")' },
    },
    required: ['pitcher_name'],
  },
};

const compare_mlb_players: FunctionDeclaration = {
  name: 'compare_mlb_players',
  description: 'Compare two MLB players side by side and generate chart-ready visualizations. Supports hitters and pitchers. Optional season_1 and season_2 let Mili compare different years, including same-player season vs season. The player strings can also include natural hints like "Lindor 2022", "Perdomo Dbacks", or shorthand like "Vladdy" and "deGrom". Returns stat comparison, category edges, and visualization payloads for Statcast percentile radar charts, slash lines, expected stats, production totals, or pitcher prevention/contact metrics.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      player_1: { type: 'string', description: 'First player name' },
      player_2: { type: 'string', description: 'Second player name' },
      group: { type: 'string', description: '"hitting" or "pitching". Defaults to "hitting".' },
      season_1: { type: 'number', description: 'Optional season year for the first player, e.g. 2022.' },
      season_2: { type: 'number', description: 'Optional season year for the second player, e.g. 2025.' },
    },
    required: ['player_1', 'player_2'],
  },
};

// ============================================================
// NCAA Basketball Tool Declarations
// ============================================================

const get_college_basketball_games: FunctionDeclaration = {
  name: 'get_college_basketball_games',
  description: 'Get NCAA men\'s basketball games for a specific date or today. Returns scores, halftime/final status, teams with rankings, venue.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      date: { type: 'string', description: 'Date in YYYY-MM-DD format. Omit for today.' },
    },
  },
};

const get_college_basketball_game_details: FunctionDeclaration = {
  name: 'get_college_basketball_game_details',
  description: 'Get detailed box score for a college basketball game including per-player stats.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      game_id: { type: 'string', description: 'ESPN game ID' },
    },
    required: ['game_id'],
  },
};

const get_college_basketball_standings: FunctionDeclaration = {
  name: 'get_college_basketball_standings',
  description: 'Get NCAA basketball conference standings. Returns conference and overall records.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      conference_id: { type: 'number', description: 'Conference group ID (e.g. 2 for ACC, 8 for SEC, 4 for Big Ten). Omit for top conferences.' },
    },
  },
};

const get_college_basketball_rankings: FunctionDeclaration = {
  name: 'get_college_basketball_rankings',
  description: 'Get the current AP Top 25 men\'s college basketball rankings with team records, previous rank, and points.',
  parametersJsonSchema: { type: 'object', properties: {} },
};

// ============================================================
// College Football Tool Declarations
// ============================================================

const get_college_football_games: FunctionDeclaration = {
  name: 'get_college_football_games',
  description: 'Get college football games for a specific date or the current week.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      date: { type: 'string', description: 'Date in YYYY-MM-DD format. Omit for current week.' },
    },
  },
};

const get_college_football_standings: FunctionDeclaration = {
  name: 'get_college_football_standings',
  description: 'Get college football conference standings with conference and overall records.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      conference_id: { type: 'number', description: 'Conference group ID. Omit for top conferences.' },
    },
  },
};

const get_college_football_rankings: FunctionDeclaration = {
  name: 'get_college_football_rankings',
  description: 'Get the current CFP/AP Top 25 college football rankings with records.',
  parametersJsonSchema: { type: 'object', properties: {} },
};

// ============================================================
// Soccer Tool Declarations
// ============================================================

const get_soccer_fixtures: FunctionDeclaration = {
  name: 'get_soccer_fixtures',
  description: 'Get soccer matches/fixtures for a specific date. Optionally filter by league. Covers Premier League, La Liga, Serie A, Bundesliga, Ligue 1, Champions League.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      date: { type: 'string', description: 'Date in YYYY-MM-DD format (required)' },
      league_id: { type: 'number', description: 'League ID. 39=Premier League, 140=La Liga, 135=Serie A, 78=Bundesliga, 61=Ligue 1, 2=Champions League, 3=Europa League. Omit for all.' },
    },
    required: ['date'],
  },
};

const get_soccer_match_details: FunctionDeclaration = {
  name: 'get_soccer_match_details',
  description: 'Get detailed soccer match data including events (goals, cards, subs), lineups with formations, and match statistics (possession, shots, passes).',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      fixture_id: { type: 'number', description: 'API-Football fixture ID' },
    },
    required: ['fixture_id'],
  },
};

const get_soccer_match_intelligence: FunctionDeclaration = {
  name: 'get_soccer_match_intelligence',
  description: 'Analyze a soccer match beyond the scoreline. Returns control share, possession and shot drivers, passing distribution, chance-creation profile, formations, and key event talking points. Use for questions like "who controlled the match?" or "how did they move the ball?"',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      fixture_id: { type: 'number', description: 'API-Football fixture ID' },
    },
    required: ['fixture_id'],
  },
};

const get_soccer_match_style_profile: FunctionDeclaration = {
  name: 'get_soccer_match_style_profile',
  description: 'Break down how each soccer team played in a specific match. Returns circulation, directness, crossing reliance, box access, set-piece pressure, style tags, and clear limitations when spatial tracking is not available. Use for questions like "how did they attack?" or "were they direct or patient?"',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      fixture_id: { type: 'number', description: 'API-Football fixture ID' },
    },
    required: ['fixture_id'],
  },
};

const get_soccer_standings: FunctionDeclaration = {
  name: 'get_soccer_standings',
  description: 'Get league table/standings for a soccer league. Returns position, team, points, W/D/L, goals for/against, goal difference, and form.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      league_id: { type: 'number', description: 'League ID. 39=Premier League, 140=La Liga, 135=Serie A, 78=Bundesliga, 61=Ligue 1' },
    },
    required: ['league_id'],
  },
};

const get_soccer_top_scorers: FunctionDeclaration = {
  name: 'get_soccer_top_scorers',
  description: 'Get top goal scorers for a soccer league. Returns player name, team, goals scored, and assists.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      league_id: { type: 'number', description: 'League ID. 39=Premier League, 140=La Liga, 135=Serie A, 78=Bundesliga, 61=Ligue 1' },
    },
    required: ['league_id'],
  },
};

const get_soccer_team_info: FunctionDeclaration = {
  name: 'get_soccer_team_info',
  description: 'Get soccer team info including squad, recent fixtures, and league statistics.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      team_id: { type: 'number', description: 'API-Football team ID' },
    },
    required: ['team_id'],
  },
};

const get_soccer_team_style_profile: FunctionDeclaration = {
  name: 'get_soccer_team_style_profile',
  description: 'Profile a soccer team across recent completed matches. Returns its circulation, directness, crossing reliance, chance creation, style tags, and recent match-by-match style samples. Use for questions like "what is this team\'s identity?" or "are they cross-heavy over time?"',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      team_id: { type: 'number', description: 'API-Football team ID' },
      sample_size: { type: 'number', description: 'How many recent completed matches to analyze. Defaults to 6, max 12.' },
    },
    required: ['team_id'],
  },
};

const compare_soccer_team_styles: FunctionDeclaration = {
  name: 'compare_soccer_team_styles',
  description: 'Compare two soccer teams stylistically across recent completed matches. Returns circulation, directness, crossing reliance, chance volume/quality, box access, set-piece pressure, a stylistic clash summary, and radar-chart visualization data. Use for questions like "how do these teams differ?" or "what kind of matchup is this?"',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      first_team_id: { type: 'number', description: 'API-Football team ID for the first team' },
      second_team_id: { type: 'number', description: 'API-Football team ID for the second team' },
      sample_size: { type: 'number', description: 'How many recent completed matches to analyze per team. Defaults to 6, max 12.' },
    },
    required: ['first_team_id', 'second_team_id'],
  },
};

const get_soccer_matchup_intelligence: FunctionDeclaration = {
  name: 'get_soccer_matchup_intelligence',
  description: 'Preview a soccer fixture using both teams\' recent style profiles plus a Poisson scoring outlook when league history is available. Returns control outlook, tactical clash, likely scoring shape, and matchup-level probabilities. Use for questions like "how does this matchup set up?" or "what kind of game should we expect?"',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      fixture_id: { type: 'number', description: 'API-Football fixture ID' },
      sample_size: { type: 'number', description: 'How many recent completed matches to analyze per team. Defaults to 6, max 12.' },
    },
    required: ['fixture_id'],
  },
};

const get_soccer_progressive_passing_profile: FunctionDeclaration = {
  name: 'get_soccer_progressive_passing_profile',
  description: 'Analyze a soccer player\'s progressive passing from recent fixtures. Returns total progressive passes, completion, per-90 estimate, lane split, and sample passes. Requires coordinate-rich event data; if that data is missing, it will say so clearly.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      player_name: { type: 'string', description: 'Player name (e.g. "Pedri", "Lamine Yamal")' },
      team_id: { type: 'number', description: 'API-Football team ID for the player\'s team' },
      competition_id: { type: 'number', description: 'Optional league/competition filter' },
      sample_size: { type: 'number', description: 'Recent completed matches to analyze. Defaults to 6, max 12.' },
      start_zone: { type: 'string', description: '"defensive_third", "middle_third", "attacking_third", or "any". Defaults to "any".' },
    },
    required: ['player_name', 'team_id'],
  },
};

const get_soccer_team_spatial_profile: FunctionDeclaration = {
  name: 'get_soccer_team_spatial_profile',
  description: 'Analyze a soccer team\'s coordinate-rich event footprint across recent completed matches. Returns heat-map style zone usage, lane shares, final-third entries by lane, progressive pass/carry mix, shot-location bias, and a best-effort pass network when receiver data exists.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      team_id: { type: 'number', description: 'API-Football team ID' },
      competition_id: { type: 'number', description: 'Optional league/competition filter' },
      sample_size: { type: 'number', description: 'Recent completed matches to analyze. Defaults to 6, max 12.' },
    },
    required: ['team_id'],
  },
};

// ============================================================
// Soccer xG Tool Declarations (Understat)
// ============================================================

const get_soccer_xg_table: FunctionDeclaration = {
  name: 'get_soccer_xg_table',
  description: 'Get xG league table — expected points vs actual points, xG, xGA, PPDA (pressing intensity), deep completions. Shows which teams are overperforming or getting lucky. Supports historical seasons for the major Understat leagues.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      league: { type: 'string', description: 'League: "EPL", "La_Liga", "Bundesliga", "Serie_A", or "Ligue_1"' },
      season: { type: 'number', description: 'Optional season start year, e.g. 2021 for the 2021-22 season.' },
    },
    required: ['league'],
  },
};

const get_soccer_player_xg: FunctionDeclaration = {
  name: 'get_soccer_player_xg',
  description: 'Get a soccer player\'s xG and xA breakdown — goals vs expected goals, assists vs expected assists, NPxG, xG per shot, xG per 90, shot volume, key passes, and match-by-match log. Supports natural player shorthand like "KDB" or "Vini", identifies luck and regression candidates, and supports historical seasons.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      player_name: { type: 'string', description: 'Player name (e.g. "Saka", "Haaland", "Mbappé")' },
      league: { type: 'string', description: 'Optional league filter: "EPL", "La_Liga", etc.' },
      season: { type: 'number', description: 'Optional season start year, e.g. 2021 for the 2021-22 season.' },
    },
    required: ['player_name'],
  },
};

const compare_soccer_players: FunctionDeclaration = {
  name: 'compare_soccer_players',
  description: 'Compare two soccer players side by side using Understat attacking and creation data, including historical season-vs-season comparisons like "2021 Kimmich vs 2025 Camavinga". Supports optional per-player season selection, optional league filters, and common shorthand like "KDB" or "Vini Jr". Returns numeric comparison plus chart-ready visualizations for per-90 profile shape, expected output, and involvement volume.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      player_1: { type: 'string', description: 'First player name, optionally including a natural season hint like "2021 Kimmich".' },
      player_2: { type: 'string', description: 'Second player name, optionally including a natural season hint like "2025 Camavinga".' },
      season_1: { type: 'number', description: 'Optional explicit season start year for player_1.' },
      season_2: { type: 'number', description: 'Optional explicit season start year for player_2.' },
      league_1: { type: 'string', description: 'Optional Understat league filter for player_1: "EPL", "La_Liga", "Bundesliga", "Serie_A", or "Ligue_1".' },
      league_2: { type: 'string', description: 'Optional Understat league filter for player_2: "EPL", "La_Liga", "Bundesliga", "Serie_A", or "Ligue_1".' },
    },
    required: ['player_1', 'player_2'],
  },
};

const get_soccer_xg_leaders: FunctionDeclaration = {
  name: 'get_soccer_xg_leaders',
  description: 'Get top xG, xA, or NPxG leaders in a league. Shows who creates the highest-quality chances beyond just goal/assist counts. Includes xGChain and xGBuildup for involvement metrics, with optional historical season selection.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      league: { type: 'string', description: 'League: "EPL", "La_Liga", "Bundesliga", "Serie_A", or "Ligue_1"' },
      season: { type: 'number', description: 'Optional season start year, e.g. 2021 for the 2021-22 season.' },
      sort_by: { type: 'string', description: '"xG", "xA", or "npxG". Defaults to "xG".' },
    },
    required: ['league'],
  },
};

const get_soccer_match_xg: FunctionDeclaration = {
  name: 'get_soccer_match_xg',
  description: 'Get xG data for a specific soccer match — per-player xG/xA, team totals, and whether the result was deserved. Prefer fixture_id in normal Mili chat; match_id is only for direct Understat lookups. Best for questions about deserved winners, clinical finishing, and xG-based match reviews.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      fixture_id: { type: 'number', description: 'Preferred: Mili fixture ID from get_soccer_fixtures or get_soccer_match_details' },
      match_id: { type: 'number', description: 'Optional direct Understat match ID if you already know it' },
    },
  },
};

const get_soccer_team_process_profile: FunctionDeclaration = {
  name: 'get_soccer_team_process_profile',
  description: 'Get a soccer team\'s league-relative process profile from Understat. Returns xG, xGA, xPTS, PPDA, deep completions, regression/luck context, and chart-ready visualization data. Best for questions like "is this team real?", "are they overperforming?", or "what does the underlying process say?".',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      team: { type: 'string', description: 'Team name (e.g. "Arsenal", "Inter", "Bayern")' },
      league: { type: 'string', description: 'Optional Understat league name/key: "EPL", "La_Liga", "Bundesliga", "Serie_A", or "Ligue_1".' },
      season: { type: 'number', description: 'Optional season start year, e.g. 2025 for the 2025-26 season.' },
      competition_id: { type: 'number', description: 'Optional API-Football competition ID like 39 for Premier League.' },
      team_id: { type: 'number', description: 'Optional API-Football team ID for easier resolution.' },
    },
    required: ['team'],
  },
};

// ============================================================
// Odds & Betting Tool Declarations
// ============================================================

const get_game_odds: FunctionDeclaration = {
  name: 'get_game_odds',
  description: 'Get betting odds for a specific game including spread, moneyline, and over/under from multiple sportsbooks. Also returns line movement history when available.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      sport: { type: 'string', description: 'Sport key: nba, nfl, mlb, ncaab, ncaaf, soccer' },
      game_id: { type: 'string', description: 'Game/event ID. If omitted, returns odds for all upcoming games in the sport.' },
    },
    required: ['sport'],
  },
};

const get_odds_comparison: FunctionDeclaration = {
  name: 'get_odds_comparison',
  description: 'Compare odds across multiple sportsbooks for a specific game to find the best available line or identify discrepancies between books.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      sport: { type: 'string', description: 'Sport key: nba, nfl, mlb, ncaab, ncaaf, soccer' },
      game_id: { type: 'string', description: 'Game/event ID' },
    },
    required: ['sport', 'game_id'],
  },
};

// ============================================================
// Cross-Sport Search & Analysis Tools
// ============================================================

const search_players: FunctionDeclaration = {
  name: 'search_players',
  description: 'Search for a player by name across all sports. Supports partial names and, for supported sports, common shorthand like "KD", "Wemby", "Vladdy", or "KDB". Returns matching players with their current team, position, and key stats.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Player name to search for (partial match supported)' },
      sport: { type: 'string', description: 'Optionally filter by sport: nba, nfl, mlb, ncaab, ncaaf, soccer' },
    },
    required: ['query'],
  },
};

const search_teams: FunctionDeclaration = {
  name: 'search_teams',
  description: 'Search for a team by name or city across all sports. Returns matching teams with their current record and conference/division. Use this to resolve team IDs before calling other tools.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Team name or city to search for' },
      sport: { type: 'string', description: 'Optionally filter by sport: nba, nfl, mlb, ncaab, ncaaf, soccer' },
    },
    required: ['query'],
  },
};

const get_head_to_head: FunctionDeclaration = {
  name: 'get_head_to_head',
  description: 'Get head-to-head history between two teams including recent matchups, all-time record, and scoring trends. Useful for rivalry context and matchup analysis.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      sport: { type: 'string', description: 'Sport: nba, nfl, mlb, ncaab, ncaaf, soccer' },
      team_1: { type: 'string', description: 'First team name or ID' },
      team_2: { type: 'string', description: 'Second team name or ID' },
    },
    required: ['sport', 'team_1', 'team_2'],
  },
};

const get_injuries: FunctionDeclaration = {
  name: 'get_injuries',
  description: 'Get current injury report for a team or league. Returns player name, injury type, status (out/doubtful/questionable/probable), and expected return date when available.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      sport: { type: 'string', description: 'Sport: nba, nfl, mlb, ncaab, soccer' },
      team_id: { type: 'string', description: 'Team ID. If omitted, returns injuries for all teams in the sport.' },
    },
    required: ['sport'],
  },
};

// ============================================================
// Analytics Tools (Situational Splits, Elo, Trends)
// ============================================================

const get_situational_splits: FunctionDeclaration = {
  name: 'get_situational_splits',
  description: 'Get detailed situational splits for a team — home vs away, as favorite vs underdog, close games, blowouts, conference games, scoring thresholds, and recent form. The kind of deep splits that broadcast analysts reference. Example: "The Chiefs are 12-1 when scoring 24+ but 2-4 when held under 17."',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      sport: { type: 'string', description: 'Sport key: nba, nfl, mlb, ncaab, cfb' },
      team: { type: 'string', description: 'Team name' },
    },
    required: ['sport', 'team'],
  },
};

const get_elo_ratings: FunctionDeclaration = {
  name: 'get_elo_ratings',
  description: 'Get Elo power ratings for all teams in a sport. Computed from game results with margin-of-victory and home advantage adjustments. Shows ranking, current Elo, peak Elo, recent form (Elo change over last 5 games), and identifies the hottest and coldest teams. More responsive to recent performance than AP/Coaches polls.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      sport: { type: 'string', description: 'Sport key: nba, nfl, mlb, ncaab, cfb' },
    },
    required: ['sport'],
  },
};

const predict_matchup: FunctionDeclaration = {
  name: 'predict_matchup',
  description: 'Predict the outcome of a matchup between two teams using Elo ratings. Returns win probability for each team accounting for home advantage. Use this alongside odds data to identify potential value.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      sport: { type: 'string', description: 'Sport key: nba, nfl, mlb, ncaab, cfb' },
      team_1: { type: 'string', description: 'Home team name (or first team if neutral site)' },
      team_2: { type: 'string', description: 'Away team name (or second team if neutral site)' },
      neutral_site: { type: 'boolean', description: 'Set to true for neutral site games (bowl games, tournament, etc.)' },
    },
    required: ['sport', 'team_1', 'team_2'],
  },
};

const detect_trends: FunctionDeclaration = {
  name: 'detect_trends',
  description: 'Automatically detect statistical trends for a team — win/loss streaks, scoring hot/cold streaks, over/under patterns, margin trends, and more. Flags them as notable, strong, or extreme. Example: "The over has hit in 8 of their last 10" or "Offense is cold — averaging 95.2 over the last 5 (season avg: 112.1)."',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      sport: { type: 'string', description: 'Sport key: nba, nfl, mlb, ncaab, cfb' },
      team: { type: 'string', description: 'Team name' },
    },
    required: ['sport', 'team'],
  },
};

// ============================================================
// Broadcast Stats & Win Probability Tools
// ============================================================

const get_broadcast_stats: FunctionDeclaration = {
  name: 'get_broadcast_stats',
  description: 'Get broadcast-style derived stats for a team — the kind of stats you see on ESPN/TNT game broadcasts. Includes record splits (home/away), current streak, last 10, average margin, close game record, blowout wins, and Pythagorean expected wins (luck analysis). Example: "The Celtics are 8-2 in games decided by 5 or fewer points" or "Their expected record is 42-18 but they\'re actually 45-15 — they\'ve been winning close games at an unsustainable rate."',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      sport: { type: 'string', description: 'Sport key: nba, nfl, mlb, ncaab, cfb' },
      team: { type: 'string', description: 'Team name (e.g. "Lakers", "Chiefs", "Yankees")' },
    },
    required: ['sport', 'team'],
  },
};

const get_win_probability: FunctionDeclaration = {
  name: 'get_win_probability',
  description: 'Get live win probability for an in-progress game based on current score, period, and time remaining. Uses sport-specific models. Also works for completed games (shows final result) and scheduled games (shows baseline home advantage). The kind of real-time win probability ticker you see on broadcasts.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      sport: { type: 'string', description: 'Sport key: nba, nfl, mlb, ncaab, cfb' },
      game_id: { type: 'string', description: 'ESPN game ID' },
    },
    required: ['sport', 'game_id'],
  },
};

// ============================================================
// Pre-Game Briefing Tools
// ============================================================

const get_day_briefings: FunctionDeclaration = {
  name: 'get_day_briefings',
  description: 'Generate pre-game briefings for all games in a sport on a given date. Combines Elo ratings, head-to-head history, trend detection, and key factors to produce broadcast-style previews. Classifies games as marquee, compelling, or standard.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      sport: { type: 'string', description: 'Sport key: nba, nfl, mlb, ncaab, cfb, nhl' },
      date: { type: 'string', description: 'Date in YYYY-MM-DD format. Omit for today.' },
    },
    required: ['sport'],
  },
};

const get_single_briefing: FunctionDeclaration = {
  name: 'get_single_briefing',
  description: 'Generate a detailed pre-game briefing for a specific matchup. Includes Elo win probability, head-to-head record, team trends, key factors, and interest level assessment.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      sport: { type: 'string', description: 'Sport key: nba, nfl, mlb, ncaab, cfb, nhl' },
      game_id: { type: 'string', description: 'ESPN game ID' },
    },
    required: ['sport', 'game_id'],
  },
};

// ============================================================
// Prediction Tracking Tools
// ============================================================

const get_prediction_record: FunctionDeclaration = {
  name: 'get_prediction_record',
  description: 'Get Mili\'s prediction accuracy stats — overall record, accuracy by sport, by confidence level, by method (Elo/Polymarket/combined), and recent form. Shows how well Mili\'s predictions have performed.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      sport: { type: 'string', description: 'Filter by sport. Omit for all sports.' },
    },
  },
};

// ============================================================
// Aggregated Odds Tools
// ============================================================

const get_aggregated_odds: FunctionDeclaration = {
  name: 'get_aggregated_odds',
  description: 'Get tiered odds from multiple sources — Elo model (always available) + Polymarket prediction markets. Returns consensus probability, confidence level, and identifies discrepancies between sources that may indicate value. More reliable than any single source.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      sport: { type: 'string', description: 'Sport key: nba, nfl, mlb, ncaab, cfb, nhl' },
      date: { type: 'string', description: 'Date in YYYY-MM-DD format. Omit for today.' },
    },
    required: ['sport'],
  },
};

// ============================================================
// Daily Digest Tool
// ============================================================

const get_daily_digest: FunctionDeclaration = {
  name: 'get_daily_digest',
  description: 'Get a complete daily digest for a sport — yesterday\'s results with headlines, today\'s schedule, top storylines, biggest upset, closest game, and biggest blowout. The morning briefing a sports fan needs.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      sport: { type: 'string', description: 'Sport key: nba, nfl, mlb, ncaab, cfb, nhl. Omit for a multi-sport overview.' },
    },
  },
};

// ============================================================
// Team Comparison Tool
// ============================================================

const compare_teams: FunctionDeclaration = {
  name: 'compare_teams',
  description: 'Compare two teams side by side — Elo rating, offense, defense, recent momentum, home/away splits, trends, and head-to-head record. Returns categorical advantages, a verdict, and radar-chart visualization data built from league-relative team percentiles. Great for "who\'s better?" questions.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      sport: { type: 'string', description: 'Sport key: nba, nfl, mlb, ncaab, cfb, nhl' },
      team_1: { type: 'string', description: 'First team name' },
      team_2: { type: 'string', description: 'Second team name' },
    },
    required: ['sport', 'team_1', 'team_2'],
  },
};

const get_team_dashboard: FunctionDeclaration = {
  name: 'get_team_dashboard',
  description: 'Build a chart-rich single-team dashboard for NBA, MLB, or soccer. Returns a scouting-style summary, key performance signals, and visualization payloads for profile wheels and supporting bar/pie charts. For soccer, optional competition_id narrows the sample and optional sample_size controls how many recent completed matches are analyzed, and major leagues add league-relative xG/xPTS regression context.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      sport: { type: 'string', description: 'Sport key: nba, mlb, or soccer' },
      team: { type: 'string', description: 'Team name (e.g. "Thunder", "Yankees", "Arsenal")' },
      team_id: { type: 'number', description: 'Optional soccer team ID for exact resolution.' },
      competition_id: { type: 'number', description: 'Optional soccer competition/league ID filter.' },
      sample_size: { type: 'number', description: 'Optional soccer sample size for recent completed matches. Defaults to 6, max 12.' },
    },
    required: ['sport', 'team'],
  },
};

// ============================================================
// Season Simulation Tool
// ============================================================

const simulate_season: FunctionDeclaration = {
  name: 'simulate_season',
  description: 'Run a Monte Carlo simulation of the remaining season using Elo-based win probabilities. Returns projected final records with floor/ceiling ranges for each team. Shows where each team is likely to end up. Use for "will they make the playoffs?" or "how many games will they win?" questions.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      sport: { type: 'string', description: 'Sport key: nba, nfl, mlb, ncaab, cfb, nhl' },
      simulations: { type: 'number', description: 'Number of simulations to run (default: 1000, max: 2000). More = more accurate but slower.' },
    },
    required: ['sport'],
  },
};

// ============================================================
// Convince Me Tool
// ============================================================

const convince_me: FunctionDeclaration = {
  name: 'convince_me',
  description: 'Build a structured argument for or against a team winning. Pulls evidence from Elo ratings, situational splits, trend analysis, and recent form to make the case. Returns supporting arguments, counterarguments, and an overall assessment. Great for "convince me the Lakers will win tonight" questions.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      sport: { type: 'string', description: 'Sport key: nba, nfl, mlb, ncaab, cfb, nhl' },
      team: { type: 'string', description: 'Team name to argue for/against' },
      will_win: { type: 'boolean', description: 'true = argue they WILL win, false = argue they WON\'T win' },
      opponent: { type: 'string', description: 'Optional opponent name for matchup-specific arguments' },
    },
    required: ['sport', 'team', 'will_win'],
  },
};

// ============================================================
// March Madness Tool Declarations
// ============================================================

const get_march_madness_bracket: FunctionDeclaration = {
  name: 'get_march_madness_bracket',
  description: 'Get the full March Madness bracket state — all games organized by round, with scores, seeds, winners, and upset flags. Shows completed results, live games, and upcoming matchups. The go-to tool for "how does the bracket look?" questions.',
  parametersJsonSchema: { type: 'object', properties: {} },
};

const get_march_madness_upsets: FunctionDeclaration = {
  name: 'get_march_madness_upsets',
  description: 'Track every upset in the tournament so far — ranked by magnitude with seed performance stats and historical upset rates for context. Shows which seeds are busting brackets.',
  parametersJsonSchema: { type: 'object', properties: {} },
};

const get_march_madness_cinderellas: FunctionDeclaration = {
  name: 'get_march_madness_cinderellas',
  description: 'Track Cinderella teams (seeds 7+) making tournament runs. Shows their path, wins, current round, and whether they\'re still alive. Rates runs as "glass slipper", "legit run", or "all-timer".',
  parametersJsonSchema: { type: 'object', properties: {} },
};

const get_march_madness_predictions: FunctionDeclaration = {
  name: 'get_march_madness_predictions',
  description: 'Get Elo-based predictions for upcoming March Madness games on a given date. All predictions use neutral-site Elo (no home advantage). Flags upset potential as low/sneaky/moderate/high. Identifies the most volatile matchups.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      date: { type: 'string', description: 'Date in YYYY-MM-DD format. Omit for today.' },
    },
  },
};

const get_march_madness_recap: FunctionDeclaration = {
  name: 'get_march_madness_recap',
  description: 'Get the daily March Madness recap — completed results with upset flags, live game scores, upcoming tip times, biggest upset, closest game, and biggest blowout for a given day.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      date: { type: 'string', description: 'Date in YYYY-MM-DD format. Omit for today.' },
    },
  },
};

const get_march_madness_stats: FunctionDeclaration = {
  name: 'get_march_madness_stats',
  description: 'Get overall tournament statistics — teams remaining, average margin by round, highest scoring games, closest games, and the full list of teams still alive. The big-picture tournament overview.',
  parametersJsonSchema: { type: 'object', properties: {} },
};

const get_tournament_profiles: FunctionDeclaration = {
  name: 'get_tournament_profiles',
  description: 'Get Tournament Readiness Scores (TRS) and Upset Vulnerability Index (UVI) for all tournament teams. Based on 12 years of March Madness data — computes defensive efficiency, strength of schedule, consistency, tempo, close-game luck, and classifies teams into archetypes: Buzzsaw, Fortress, Grinder, Chaos Agent, Fraudulent Favorite, Mid-Major Darling, or Balanced. Also compares each team to historical Sweet 16/Elite 8/Final Four/Champion profiles.',
  parametersJsonSchema: { type: 'object', properties: {} },
};

const get_team_tournament_profile: FunctionDeclaration = {
  name: 'get_team_tournament_profile',
  description: 'Get a specific team\'s full tournament profile — TRS score, UVI, archetype, historical ceiling comparison, raw metrics, and projected tournament wins. Use for "how does [team] profile for March Madness?" questions.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      team: { type: 'string', description: 'Team name (e.g. "Duke", "Gonzaga", "Houston")' },
    },
    required: ['team'],
  },
};

const simulate_bracket: FunctionDeclaration = {
  name: 'simulate_bracket',
  description: 'Run a Monte Carlo simulation of the remaining March Madness bracket using TRS-adjusted Log5 probabilities. Returns championship odds, Final Four odds, Sweet 16 odds, and expected additional wins for every team. More sophisticated than seed-based or raw Elo projections.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      simulations: { type: 'number', description: 'Number of simulations (default 1000, max 2000). More = more accurate.' },
    },
  },
};

// ============================================================
// Advanced Analytics Tools (Moneyball Engine)
// ============================================================

const get_advanced_stats: FunctionDeclaration = {
  name: 'get_advanced_stats',
  description: 'Get advanced analytics for a team: Offensive/Defensive Rating, Net Rating, Four Factors (NBA), Pythagorean expected wins, scoring distributions, Poisson goal models (soccer/hockey/MLB), margin analysis, and consistency metrics. For soccer, this now includes Understat process context like xG, xGA, xPTS, PPDA, and regression signals.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      sport: { type: 'string', description: 'Sport key: nba, nfl, mlb, ncaab, cfb, nhl, soccer' },
      team: { type: 'string', description: 'Team name (e.g., "Lakers", "Chiefs", "Yankees")' },
    },
    required: ['sport', 'team'],
  },
};

const get_market_odds: FunctionDeclaration = {
  name: 'get_market_odds',
  description: 'Get multi-sportsbook odds analysis for all games in a sport. Returns consensus lines, best available odds per book, vig analysis (which books are sharpest), spreads, and totals from 10+ sportsbooks. Works for NBA, NFL, MLB, NHL, NCAAB, CFB, and soccer.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      sport: { type: 'string', description: 'Sport key: nba, nfl, mlb, ncaab, cfb, nhl, soccer' },
    },
    required: ['sport'],
  },
};

const find_value_opportunities: FunctionDeclaration = {
  name: 'find_value_opportunities',
  description: 'Scan today\'s games for value: compares Mili\'s model probability to sportsbook consensus. Returns expected value (EV), Kelly fraction, and edge magnitude for games where the model disagrees with the market by 3%+. This is statistical analysis, not betting advice.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      sport: { type: 'string', description: 'Sport key: nba, nfl, mlb, ncaab, cfb, nhl' },
    },
    required: ['sport'],
  },
};

const get_model_probability: FunctionDeclaration = {
  name: 'get_model_probability',
  description: 'Get Mili\'s multi-factor probability for a specific matchup. Combines Elo ratings and logistic regression (trained on this season\'s games) into an ensemble prediction with a 90% confidence interval. Market odds are included when available from The Odds API. Shows which factors drove the prediction and where sources agree or disagree.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      sport: { type: 'string', description: 'Sport key: nba, nfl, mlb, ncaab, cfb, nhl' },
      home_team: { type: 'string', description: 'Home team name' },
      away_team: { type: 'string', description: 'Away team name' },
    },
    required: ['sport', 'home_team', 'away_team'],
  },
};

const get_prediction_calibration: FunctionDeclaration = {
  name: 'get_prediction_calibration',
  description: 'Get Mili\'s prediction accuracy metrics: Brier score, Brier Skill Score, calibration curve (predicted vs. actual win rate per bucket), sharpness, overall record, accuracy by sport, by confidence level, and by method. Requires graded predictions in the database to produce meaningful results.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      sport: { type: 'string', description: 'Optional sport filter. Omit for all sports.' },
    },
  },
};

const run_scoring_simulation: FunctionDeclaration = {
  name: 'run_scoring_simulation',
  description: 'Run a Poisson/Monte Carlo scoring simulation for a matchup. Returns exact score probabilities (e.g., P(2-1) = 8.3%), over/under probabilities for common totals, margin of victory distribution, and BTTS (both teams to score) probability. Best for soccer, hockey, and baseball where Poisson models excel.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      sport: { type: 'string', description: 'Sport key: mlb, nhl, or soccer' },
      home_team: { type: 'string', description: 'Home team name' },
      away_team: { type: 'string', description: 'Away team name' },
      league_code: { type: 'string', description: 'Soccer league code (e.g., "PL" for Premier League). Required for soccer.' },
    },
    required: ['sport', 'home_team', 'away_team'],
  },
};

const get_schedule_factors: FunctionDeclaration = {
  name: 'get_schedule_factors',
  description: 'Analyze schedule and rest factors for a team: rest days before next game, historical performance by rest days (0-5+), back-to-back record, home/away efficiency gap with statistical significance test, and opponent rest days when available.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      sport: { type: 'string', description: 'Sport key: nba, nfl, mlb, ncaab, cfb, nhl' },
      team: { type: 'string', description: 'Team name' },
    },
    required: ['sport', 'team'],
  },
};

const get_pitcher_projection: FunctionDeclaration = {
  name: 'get_pitcher_projection',
  description: 'Project an MLB starting pitcher\'s next start: expected strikeouts, innings, and over/under probabilities for common strikeout lines, adjusted for the opponent\'s strikeout-proneness. Walk-forward measured (beats naive baselines; prop probabilities calibrated within 2 points). Use for "how many strikeouts", pitcher prop lines, or next-start expectation questions.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      pitcher_name: { type: 'string', description: 'Pitcher name (e.g., "Aaron Nola", "Tarik Skubal")' },
    },
    required: ['pitcher_name'],
  },
};

const get_hitter_projection: FunctionDeclaration = {
  name: 'get_hitter_projection',
  description: 'Project an MLB hitter\'s next game: expected hits, total bases, and home runs, with over/under probabilities for staple prop lines (hits 0.5/1.5, total bases 1.5, home run). Platoon-aware — adjusts for the opposing starter\'s throwing hand when a probable starter is known. Walk-forward measured against naive baselines. Use for "will X get a hit", hitter prop, or next-game expectation questions.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      hitter_name: { type: 'string', description: 'Hitter name (e.g., "Juan Soto", "Bobby Witt Jr.")' },
    },
    required: ['hitter_name'],
  },
};

const get_strength_of_schedule: FunctionDeclaration = {
  name: 'get_strength_of_schedule',
  description: 'Measure how tough or easy a team\'s schedule has been this season: RPI-style strength of schedule from opponent win% (1st order) and opponents\'-opponents win% (2nd order), with a league-wide SOS rank. Use for any "who has had the tougher/harder/easier schedule" question or when judging whether a record is inflated by weak competition — call once per team to compare two teams.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      sport: { type: 'string', description: 'Sport key: nba, nfl, mlb, ncaab, cfb, nhl' },
      team: { type: 'string', description: 'Team name (e.g., "Padres", "Mets")' },
    },
    required: ['sport', 'team'],
  },
};

// ============================================================
// Moneyball Engine — Player Impact, Line Movement, Performance
// ============================================================

const get_player_impact: FunctionDeclaration = {
  name: 'get_player_impact',
  description: 'Get the Elo impact of player injuries, absences, and rest/fatigue for a team. Returns per-player Elo adjustments (superstar, all-star, starter tiers), rest factor, and an overall adjusted Elo rating. Use this to quantify how missing players change win probability.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      sport: { type: 'string', description: 'Sport key: nba, nfl, mlb, ncaab, cfb, nhl' },
      team: { type: 'string', description: 'Team name' },
      opponent: { type: 'string', description: 'Optional opponent name for context' },
    },
    required: ['sport', 'team'],
  },
};

const get_line_movement: FunctionDeclaration = {
  name: 'get_line_movement',
  description: 'Track opening vs current odds for games. Detects sharp money signals: reverse line movement, steam moves, and significant probability shifts. Requires odds snapshots to have been captured over time — more data points = better signal. Zero extra API calls.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      sport: { type: 'string', description: 'Sport key: nba, nfl, mlb, ncaab, cfb, nhl' },
      game_id: { type: 'string', description: 'Optional specific game ID. If omitted, returns movement for all today\'s games.' },
    },
    required: ['sport'],
  },
};

const get_value_record: FunctionDeclaration = {
  name: 'get_value_record',
  description: 'Get Mili\'s historical value edge tracking record — hit rate, average edge, average EV, ROI, broken down by sport. Shows how the model\'s detected edges have actually performed against outcomes.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      sport: { type: 'string', description: 'Optional: filter to specific sport (nba, nfl, mlb, etc.)' },
    },
  },
};

const get_model_performance: FunctionDeclaration = {
  name: 'get_model_performance',
  description: 'Full model performance dashboard — combines prediction accuracy, value edge ROI, calibration metrics (Brier score), and recent form. The complete picture of how the model is performing. Use when asked "how accurate are you?" or "what\'s your track record?"',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      sport: { type: 'string', description: 'Optional: filter to specific sport' },
    },
  },
};

// ============================================================
// Export all declarations
// ============================================================

export const TOOL_DECLARATIONS: FunctionDeclaration[] = [
  // NBA
  get_nba_games, get_nba_game_details, get_nba_standings, get_nba_leaders, get_nba_team_details, get_nba_player_stats, get_nba_player_shot_profile, get_nba_team_rankings, get_nba_shot_value, get_nba_clutch_profile, compare_nba_players,
  // NFL
  get_nfl_games, get_nfl_game_details, get_nfl_standings, get_nfl_leaders, get_nfl_team_stats,
  // MLB
  get_mlb_games, get_mlb_game_details, get_mlb_standings, get_mlb_team_details,
  get_mlb_player_stats, get_mlb_live_play, get_mlb_leaders, get_mlb_roster, get_mlb_matchup,
  get_mlb_statcast_leaders, get_mlb_expected_stats, get_mlb_hitter_contact_profile, get_mlb_percentiles, get_mlb_sprint_speed, get_mlb_pitch_arsenal, get_mlb_pitcher_profile, compare_mlb_players,
  // College Basketball
  get_college_basketball_games, get_college_basketball_game_details, get_college_basketball_standings, get_college_basketball_rankings,
  // College Football
  get_college_football_games, get_college_football_standings, get_college_football_rankings,
  // Soccer
  get_soccer_fixtures, get_soccer_match_details, get_soccer_match_intelligence, get_soccer_match_style_profile, get_soccer_standings, get_soccer_top_scorers, get_soccer_team_info, get_soccer_team_style_profile, compare_soccer_team_styles, get_soccer_matchup_intelligence, get_soccer_progressive_passing_profile,
  get_soccer_team_spatial_profile,
  get_soccer_xg_table, get_soccer_player_xg, compare_soccer_players, get_soccer_xg_leaders, get_soccer_match_xg, get_soccer_team_process_profile,
  // Odds & Betting
  get_game_odds, get_odds_comparison,
  // Search & Analysis
  search_players, search_teams, get_head_to_head, get_injuries,
  // Analytics
  get_situational_splits, get_elo_ratings, predict_matchup, detect_trends,
  // Broadcast Stats & Win Probability
  get_broadcast_stats, get_win_probability,
  // Briefings & Predictions
  get_day_briefings, get_single_briefing, get_prediction_record,
  // Aggregated Odds
  get_aggregated_odds,
  // Daily Digest
  get_daily_digest,
  // Comparison & Simulation
  compare_teams, get_team_dashboard, simulate_season,
  // Convince Me
  convince_me,
  // Advanced Analytics (Moneyball Engine)
  get_advanced_stats, get_market_odds, find_value_opportunities,
  get_model_probability, get_prediction_calibration, run_scoring_simulation,
  get_schedule_factors, get_strength_of_schedule, get_pitcher_projection, get_hitter_projection,
  // Moneyball — Player Impact, Line Movement, Performance
  get_player_impact, get_line_movement, get_value_record, get_model_performance,
];

// ============================================================
// Tool executor
// ============================================================

const MAX_RESULT_SIZE = 50_000;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function executeToolCall(name: string, args: any): Promise<any> {
  const handler = TOOL_REGISTRY.get(name);
  if (!handler) {
    return { error: `Tool "${name}" has no handler registered. Has registerToolHandlers() been called?` };
  }

  try {
    const result = await handler(args);

    // Gemini function_response requires a Struct (object), not an array
    const wrapped = Array.isArray(result) ? { data: result } : (typeof result === 'object' && result !== null ? result : { value: result });

    const json = JSON.stringify(wrapped);

    if (json.length > MAX_RESULT_SIZE) {
      if (Array.isArray(result)) {
        const sliced = result.slice(0, Math.min(result.length, 20));
        return {
          data: sliced,
          _note: `Showing ${sliced.length} of ${result.length} total results.`,
        };
      }
      return { data: wrapped, _truncated: true, _note: 'Large result set.' };
    }

    return wrapped;
  } catch (error) {
    console.error(`Mili tool execution failed [${name}]:`, error);
    return {
      error: `Failed to fetch ${TOOL_DISPLAY_NAMES[name] || name}: ${error instanceof Error ? error.message : 'Unknown error'}`,
    };
  }
}
