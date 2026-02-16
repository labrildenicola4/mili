// Mili Tool declarations and executor
// Tool declarations define WHAT Mili can ask for
// The host app registers HOW to fetch the data via registerToolHandlers()

import type { FunctionDeclaration } from '@google/genai';
import { TOOL_DISPLAY_NAMES } from '../types';

// ============================================================
// Tool handler registry - host app registers its fetchers here
// ============================================================

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ToolHandler = (args: any) => Promise<any>;

const TOOL_REGISTRY: Map<string, ToolHandler> = new Map();

/**
 * Register tool handlers from the host app.
 * Called once during app startup in the host's API route.
 *
 * Example:
 *   import { registerToolHandlers } from '@ball-knowledge/mili';
 *   import { getNBAGames, getNBAStandings } from '@/lib/api-espn-nba';
 *
 *   registerToolHandlers({
 *     get_nba_games: (args) => getNBAGames(args.date),
 *     get_nba_standings: () => getNBAStandings(),
 *     ...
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
  description: 'Get NBA games for a specific date, or today if no date is provided. Returns scores, game status, teams, venue, broadcast info, and records.',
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
  description: 'Get top 5 NBA stat leaders in points per game, rebounds per game, assists per game, steals per game, and blocks per game.',
  parametersJsonSchema: { type: 'object', properties: {} },
};

const get_nba_team_details: FunctionDeclaration = {
  name: 'get_nba_team_details',
  description: 'Get NBA team info including full roster with per-player season stats (PPG, RPG, APG, FG%, 3P%, FT%), team record, and team color/logo.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      team_id: { type: 'string', description: 'ESPN team ID (e.g. "13" for Lakers, "2" for Celtics)' },
    },
    required: ['team_id'],
  },
};

const get_nba_team_rankings: FunctionDeclaration = {
  name: 'get_nba_team_rankings',
  description: 'Get NBA team power rankings sorted by points per game, rebounds, assists, FG%, and 3-point percentage. Shows top teams in each category.',
  parametersJsonSchema: { type: 'object', properties: {} },
};

// ============================================================
// NFL Tool Declarations
// ============================================================

const get_nfl_games: FunctionDeclaration = {
  name: 'get_nfl_games',
  description: 'Get NFL games for a specific date or the current week. Returns scores, quarters, possession, venue, and broadcast info.',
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
  description: 'Get current NFL standings by conference (AFC/NFC) and division, including wins, losses, ties, win percentage, points for/against, and division record.',
  parametersJsonSchema: { type: 'object', properties: {} },
};

const get_nfl_leaders: FunctionDeclaration = {
  name: 'get_nfl_leaders',
  description: 'Get NFL stat leaders in passing yards, passing TDs, rushing yards, rushing TDs, receiving yards, receiving TDs, receptions, sacks, interceptions, and total tackles.',
  parametersJsonSchema: { type: 'object', properties: {} },
};

const get_nfl_team_stats: FunctionDeclaration = {
  name: 'get_nfl_team_stats',
  description: 'Get comprehensive NFL team stats including passing yards, rushing yards, receiving yards, completion %, interceptions, sacks, and 20+ stat categories with league rankings.',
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
  description: 'Get MLB games for a specific date or today. Returns scores, innings, line score (inning-by-inning), hits, errors, current at-bat situation for live games.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      date: { type: 'string', description: 'Date in YYYY-MM-DD format. Omit for today.' },
    },
  },
};

const get_mlb_game_details: FunctionDeclaration = {
  name: 'get_mlb_game_details',
  description: 'Get detailed MLB box score including per-player batting stats (AVG, HR, RBI, H, R, BB, K, OBP, SLG, OPS) and pitching stats (IP, ERA, K, BB, H, R, ER, W/L/S designation).',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      game_id: { type: 'string', description: 'ESPN game ID' },
    },
    required: ['game_id'],
  },
};

const get_mlb_standings: FunctionDeclaration = {
  name: 'get_mlb_standings',
  description: 'Get current MLB standings by division (AL East, AL Central, AL West, NL East, NL Central, NL West) with wins, losses, win percentage, and games behind.',
  parametersJsonSchema: { type: 'object', properties: {} },
};

const get_mlb_team_details: FunctionDeclaration = {
  name: 'get_mlb_team_details',
  description: 'Get MLB team info including roster with player positions, jersey numbers, and season stats.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      team_id: { type: 'string', description: 'ESPN MLB team ID' },
    },
    required: ['team_id'],
  },
};

// ============================================================
// NCAA Basketball Tool Declarations
// ============================================================

const get_college_basketball_games: FunctionDeclaration = {
  name: 'get_college_basketball_games',
  description: 'Get NCAA men\'s basketball games for a specific date or today. Returns scores, halftime/final status, teams with rankings, venue, and conference game flag.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      date: { type: 'string', description: 'Date in YYYY-MM-DD format. Omit for today.' },
    },
  },
};

const get_college_basketball_game_details: FunctionDeclaration = {
  name: 'get_college_basketball_game_details',
  description: 'Get detailed box score for a college basketball game including per-player stats (points, rebounds, assists, FG/3PT/FT splits, minutes).',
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
  description: 'Get NCAA basketball conference standings. Optionally filter by conference group ID. Returns conference and overall records.',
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
  description: 'Get college football games for a specific date or the current week. Returns scores, quarters, teams with rankings.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      date: { type: 'string', description: 'Date in YYYY-MM-DD format. Omit for current week.' },
    },
  },
};

const get_college_football_standings: FunctionDeclaration = {
  name: 'get_college_football_standings',
  description: 'Get college football conference standings. Optionally filter by conference. Returns conference and overall records.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      conference_id: { type: 'number', description: 'Conference group ID (e.g. 8 for SEC, 4 for Big Ten, 1 for ACC). Omit for top conferences.' },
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
  description: 'Get soccer matches/fixtures for a specific date. Optionally filter by league. Covers Premier League, La Liga, Serie A, Bundesliga, Ligue 1, Champions League, and more.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      date: { type: 'string', description: 'Date in YYYY-MM-DD format (required)' },
      league_id: { type: 'number', description: 'API-Football league ID. 39=Premier League, 140=La Liga, 135=Serie A, 78=Bundesliga, 61=Ligue 1, 2=Champions League, 3=Europa League. Omit for all leagues.' },
    },
    required: ['date'],
  },
};

const get_soccer_match_details: FunctionDeclaration = {
  name: 'get_soccer_match_details',
  description: 'Get detailed soccer match data including events (goals, cards, subs), lineups with formations, and match statistics (possession, shots, passes, fouls, corners).',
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
      league_id: { type: 'number', description: 'API-Football league ID. 39=Premier League, 140=La Liga, 135=Serie A, 78=Bundesliga, 61=Ligue 1' },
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
      league_id: { type: 'number', description: 'API-Football league ID. 39=Premier League, 140=La Liga, 135=Serie A, 78=Bundesliga, 61=Ligue 1' },
    },
    required: ['league_id'],
  },
};

const get_soccer_team_info: FunctionDeclaration = {
  name: 'get_soccer_team_info',
  description: 'Get soccer team info including squad with player positions, recent fixtures, and league statistics.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      team_id: { type: 'number', description: 'API-Football team ID' },
    },
    required: ['team_id'],
  },
};

// ============================================================
// Export all declarations
// ============================================================

export const TOOL_DECLARATIONS: FunctionDeclaration[] = [
  get_nba_games, get_nba_game_details, get_nba_standings, get_nba_leaders, get_nba_team_details, get_nba_team_rankings,
  get_nfl_games, get_nfl_game_details, get_nfl_standings, get_nfl_leaders, get_nfl_team_stats,
  get_mlb_games, get_mlb_game_details, get_mlb_standings, get_mlb_team_details,
  get_college_basketball_games, get_college_basketball_game_details, get_college_basketball_standings, get_college_basketball_rankings,
  get_college_football_games, get_college_football_standings, get_college_football_rankings,
  get_soccer_fixtures, get_soccer_match_details, get_soccer_standings, get_soccer_top_scorers, get_soccer_team_info,
];

// ============================================================
// Tool executor
// ============================================================

const MAX_RESULT_SIZE = 50_000;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function executeToolCall(name: string, args: any): Promise<any> {
  const handler = TOOL_REGISTRY.get(name);
  if (!handler) {
    return { error: `Unknown tool: ${name}. Has registerToolHandlers() been called?` };
  }

  try {
    const result = await handler(args);
    const json = JSON.stringify(result);

    if (json.length > MAX_RESULT_SIZE) {
      if (Array.isArray(result)) {
        const sliced = result.slice(0, Math.min(result.length, 20));
        return {
          data: sliced,
          _note: `Showing ${sliced.length} of ${result.length} total results.`,
        };
      }
      return { data: result, _truncated: true, _note: 'Large result set.' };
    }

    return result;
  } catch (error) {
    console.error(`Mili tool execution failed [${name}]:`, error);
    return {
      error: `Failed to fetch ${TOOL_DISPLAY_NAMES[name] || name}: ${error instanceof Error ? error.message : 'Unknown error'}`,
    };
  }
}
