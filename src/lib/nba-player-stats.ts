// NBA player season lookup and comparison prep
// Primary path: NBA Stats endpoints for real historical season resolution.
// Fallbacks: current player_cache and stored ESPN game payload aggregation.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SupabaseClient = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type JsonLike = any;

import type { ChatVisualization } from '../types';
import { ResponseCache } from './cache';
import { fetchAllRows } from './supabase-utils';
import { buildPlayerSearchTerms, scorePlayerNameMatch } from './comparison-targets';

export interface NBASeasonAverages {
  gamesPlayed: number | null;
  gamesStarted: number | null;
  minutes: number | null;
  points: number | null;
  rebounds: number | null;
  assists: number | null;
  steals: number | null;
  blocks: number | null;
  turnovers: number | null;
  threePointersMade: number | null;
  fieldGoalPct: number | null;
  threePointPct: number | null;
  freeThrowPct: number | null;
}

export interface NBAPlayerLookupResult {
  player: {
    id: string | null;
    name: string;
    team: string | null;
    position: string | null;
  };
  seasonStats: {
    season: number;
    source: 'nba_stats_api' | 'player_cache' | 'game_aggregation';
    stats: NBASeasonAverages;
  } | null;
  resolution: {
    method: 'nba_stats_api' | 'player_cache' | 'game_aggregation';
    ambiguous: boolean;
    warning?: string;
  };
  alternatives?: Array<{
    id: string | null;
    name: string;
    team: string | null;
    position: string | null;
    season: number | null;
  }>;
  warning?: string;
  error?: string;
}

export interface NBAStatLeader {
  rank: number;
  player: {
    id: string | null;
    name: string;
    team: string | null;
    position: string | null;
  };
  value: number;
  gamesPlayed: number | null;
}

export interface NBAStatLeaderCategory {
  key: 'points' | 'rebounds' | 'assists' | 'steals' | 'blocks';
  label: string;
  leaders: NBAStatLeader[];
}

export interface NBAStatLeadersResult {
  season: number;
  minimumGames: number;
  source: 'nba_stats_api' | 'player_cache';
  categories: NBAStatLeaderCategory[];
}

export interface NBAShotZoneProfile {
  key: string;
  label: string;
  attempts: number;
  made: number;
  fgPct: number | null;
  attemptSharePct: number | null;
  pointsPerShot: number | null;
  averageDistance: number | null;
  leagueFgPct: number | null;
}

export interface NBAPlayerShotProfileResult {
  player: {
    id: string | null;
    name: string;
    team: string | null;
    position: string | null;
  };
  season: number;
  source: 'nba_stats_api';
  overall: {
    attempts: number;
    made: number;
    fgPct: number | null;
    efgPct: number | null;
    averageDistance: number | null;
    rimSharePct: number | null;
    paintSharePct: number | null;
    midrangeSharePct: number | null;
    threeSharePct: number | null;
    cornerThreeSharePct: number | null;
  };
  zones: NBAShotZoneProfile[];
  summary: string;
  visualizations: ChatVisualization[];
  warnings: string[];
}

interface ExtractedGameLine {
  name: string;
  team: string | null;
  starter: boolean;
  stats: Record<string, unknown>;
}

interface AggregatedSeasonTotals {
  gamesPlayed: number;
  gamesStarted: number;
  totalMinutes: number;
  totalPoints: number;
  totalRebounds: number;
  totalAssists: number;
  totalSteals: number;
  totalBlocks: number;
  totalTurnovers: number;
  totalThreePointersMade: number;
  fieldGoalsMade: number;
  fieldGoalsAttempted: number;
  threePointMade: number;
  threePointAttempted: number;
  freeThrowsMade: number;
  freeThrowsAttempted: number;
  teamCounts: Map<string, number>;
}

interface NBAStatsPlayerCandidate {
  id: string;
  name: string;
  team: string | null;
  teamAbbreviation: string | null;
  fromYear: number | null;
  toYear: number | null;
}

const NBA_STATS_API = 'https://stats.nba.com/stats';
const nbaStatsCache = new ResponseCache(200, 10 * 60 * 1000);

const NBA_TTL = {
  PLAYER_SEARCH: 6 * 60 * 60_000,
  PLAYER_CAREER: 60 * 60_000,
  LEADERS: 30 * 60_000,
} as const;

const NBA_STATS_HEADERS: Record<string, string> = {
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'en-US,en;q=0.9',
  Connection: 'keep-alive',
  Host: 'stats.nba.com',
  Origin: 'https://www.nba.com',
  Referer: 'https://www.nba.com/',
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36',
  'x-nba-stats-origin': 'stats',
  'x-nba-stats-token': 'true',
};

const NBA_LEADER_MIN_GAMES = 10;
const NBA_LEADER_LIMIT = 10;

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function normalizeName(input: string | null | undefined): string {
  return String(input || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeKey(input: string | null | undefined): string {
  return String(input || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function scoreNameMatch(query: string, candidate: string): number {
  return scorePlayerNameMatch(query, candidate, 'nba');
}

function buildNBAPlayerSearchTerms(playerName: string): string[] {
  return buildPlayerSearchTerms(playerName, 'nba');
}

function getCurrentNBASeason(): number {
  const now = new Date();
  const month = now.getMonth() + 1;
  const year = now.getFullYear();
  return month >= 8 ? year : year - 1;
}

function formatNBASeason(seasonStart: number): string {
  return `${seasonStart}-${String(seasonStart + 1).slice(-2)}`;
}

function asNumber(value: unknown): number | null {
  if (value == null || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') {
    const cleaned = value.replace(/%/g, '').trim();
    if (!cleaned) return null;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function asPercent(value: unknown): number | null {
  const numeric = asNumber(value);
  if (numeric == null) return null;
  return numeric <= 1 ? round1(numeric * 100) : round1(numeric);
}

function parseMinutesValue(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'string') return asNumber(value);
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.includes(':')) {
    const [minutesPart, secondsPart] = trimmed.split(':');
    const minutes = Number(minutesPart);
    const seconds = Number(secondsPart);
    if (!Number.isFinite(minutes)) return null;
    if (!Number.isFinite(seconds)) return minutes;
    return minutes + (seconds / 60);
  }
  return asNumber(trimmed);
}

function parseMadeAttempted(value: unknown): { made: number | null; attempted: number | null } {
  if (typeof value === 'string') {
    const match = value.match(/(-?\d+(?:\.\d+)?)\s*-\s*(-?\d+(?:\.\d+)?)/);
    if (match) {
      return {
        made: Number(match[1]),
        attempted: Number(match[2]),
      };
    }
  }
  return { made: null, attempted: null };
}

function chooseNumber(...values: Array<number | null>): number | null {
  for (const value of values) {
    if (value != null && Number.isFinite(value)) return value;
  }
  return null;
}

function normalizePerGame(value: number | null, gamesPlayed: number | null, maxReasonablePerGame: number): number | null {
  if (value == null) return null;
  if (gamesPlayed != null && gamesPlayed > 1 && value > maxReasonablePerGame) {
    return round1(value / gamesPlayed);
  }
  return value;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function nbaStatsFetch(url: string, cacheKey: string, ttl: number, timeoutMs = 15_000): Promise<any> {
  const cached = nbaStatsCache.get(cacheKey);
  if (cached) return cached;

  const res = await fetch(url, {
    headers: NBA_STATS_HEADERS,
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    throw new Error(`NBA Stats API ${res.status}: ${res.statusText}`);
  }

  const data = await res.json();
  nbaStatsCache.set(cacheKey, data, ttl);
  return data;
}

function parseResultSetDataset(payload: JsonLike, datasetName: string): Array<Record<string, unknown>> {
  if (!payload || typeof payload !== 'object') return [];

  const resultSets = Array.isArray(payload.resultSets)
    ? payload.resultSets
    : payload.resultSets && typeof payload.resultSets === 'object'
      ? Object.values(payload.resultSets)
      : null;

  if (Array.isArray(resultSets)) {
    const match = resultSets.find((entry: JsonLike) =>
      String(entry?.name || entry?.nameCamelCase || '').toLowerCase() === datasetName.toLowerCase(),
    );
    if (match?.headers && Array.isArray(match.rowSet)) {
      return match.rowSet.map((row: unknown[]) =>
        Object.fromEntries(match.headers.map((header: string, index: number) => [header, row[index]])),
      );
    }
  }

  if (payload.resultSet && typeof payload.resultSet === 'object') {
    const resultSet = payload.resultSet;
    if (resultSet.headers && Array.isArray(resultSet.rowSet)) {
      return resultSet.rowSet.map((row: unknown[]) =>
        Object.fromEntries(resultSet.headers.map((header: string, index: number) => [header, row[index]])),
      );
    }
  }

  return [];
}

async function fetchNBAStatsPlayerSearch(playerName: string, season: number): Promise<NBAStatsPlayerCandidate[]> {
  const seasonText = formatNBASeason(season);
  const url = `${NBA_STATS_API}/commonallplayers?IsOnlyCurrentSeason=0&LeagueID=00&Season=${encodeURIComponent(seasonText)}`;
  const raw = await nbaStatsFetch(url, `nba:commonallplayers:${seasonText}`, NBA_TTL.PLAYER_SEARCH);
  const rows = parseResultSetDataset(raw, 'CommonAllPlayers');

  return rows
    .map((row): NBAStatsPlayerCandidate => ({
      id: String(row.PERSON_ID ?? ''),
      name: String(row.DISPLAY_FIRST_LAST ?? row.DISPLAY_LAST_COMMA_FIRST ?? ''),
      team: row.TEAM_NAME ? String(row.TEAM_NAME) : row.TEAM_CITY ? String(row.TEAM_CITY) : null,
      teamAbbreviation: row.TEAM_ABBREVIATION ? String(row.TEAM_ABBREVIATION) : null,
      fromYear: asNumber(row.FROM_YEAR),
      toYear: asNumber(row.TO_YEAR),
    }))
    .filter(candidate => candidate.id && candidate.name)
    .map(candidate => ({
      ...candidate,
      team: candidate.teamAbbreviation && candidate.team ? `${candidate.team} ${candidate.teamAbbreviation}` : candidate.team,
    }))
    .filter(candidate => {
      const score = scoreNameMatch(playerName, candidate.name);
      return score >= 60;
    });
}

function scoreNBAStatsCandidate(query: string, candidate: NBAStatsPlayerCandidate, season: number): number {
  let totalScore = scoreNameMatch(query, candidate.name);

  if (candidate.fromYear != null && season < candidate.fromYear) totalScore -= 30;
  if (candidate.toYear != null && season > candidate.toYear) totalScore -= 30;
  if (
    candidate.fromYear != null
    && candidate.toYear != null
    && season >= candidate.fromYear
    && season <= candidate.toYear
  ) {
    totalScore += 8;
  }

  return totalScore;
}

async function fetchNBAStatsCareerSeason(
  playerId: string,
  season: number,
): Promise<{
  stats: NBASeasonAverages | null;
  team: string | null;
}> {
  const url = `${NBA_STATS_API}/playercareerstats?LeagueID=00&PerMode=PerGame&PlayerID=${encodeURIComponent(playerId)}`;
  const raw = await nbaStatsFetch(url, `nba:playercareerstats:${playerId}:pergame`, NBA_TTL.PLAYER_CAREER);
  const rows = parseResultSetDataset(raw, 'SeasonTotalsRegularSeason');
  const seasonText = formatNBASeason(season);
  const match = rows.find(row => String(row.SEASON_ID || '') === seasonText);

  if (!match) {
    return { stats: null, team: null };
  }

  return {
    team: match.TEAM_ABBREVIATION ? String(match.TEAM_ABBREVIATION) : null,
    stats: {
      gamesPlayed: asNumber(match.GP),
      gamesStarted: asNumber(match.GS),
      minutes: asNumber(match.MIN),
      points: asNumber(match.PTS),
      rebounds: asNumber(match.REB),
      assists: asNumber(match.AST),
      steals: asNumber(match.STL),
      blocks: asNumber(match.BLK),
      turnovers: asNumber(match.TOV),
      threePointersMade: asNumber(match.FG3M),
      fieldGoalPct: asPercent(match.FG_PCT),
      threePointPct: asPercent(match.FG3_PCT),
      freeThrowPct: asPercent(match.FT_PCT),
    },
  };
}

function getTeamName(node: JsonLike): string | null {
  if (!node || typeof node !== 'object') return null;

  const direct = [
    node.team_name,
    node.teamName,
    node.team,
    node.displayName,
  ].find(candidate => typeof candidate === 'string' && candidate.trim());
  if (typeof direct === 'string' && direct.trim()) return direct.trim();

  const nestedTeam = node.team || node.club;
  if (nestedTeam && typeof nestedTeam === 'object') {
    const nestedName = [
      nestedTeam.displayName,
      nestedTeam.name,
      nestedTeam.shortDisplayName,
      nestedTeam.abbreviation,
    ].find(candidate => typeof candidate === 'string' && candidate.trim());
    if (typeof nestedName === 'string' && nestedName.trim()) return nestedName.trim();
  }

  return null;
}

function getPlayerName(node: JsonLike): string | null {
  if (!node || typeof node !== 'object') return null;

  const direct = [
    node.player_name,
    node.playerName,
    node.name,
    node.displayName,
    node.fullName,
  ].find(candidate => typeof candidate === 'string' && candidate.trim());
  if (typeof direct === 'string' && direct.trim()) return direct.trim();

  const nested = node.athlete || node.player || node.person;
  if (nested && typeof nested === 'object') {
    const nestedName = [
      nested.displayName,
      nested.fullName,
      nested.shortName,
      nested.name,
    ].find(candidate => typeof candidate === 'string' && candidate.trim());
    if (typeof nestedName === 'string' && nestedName.trim()) return nestedName.trim();
  }

  return null;
}

function getPlayerId(node: JsonLike): string | null {
  if (!node || typeof node !== 'object') return null;
  const direct = node.id || node.player_id || node.playerId;
  if (direct != null) return String(direct);
  const nested = node.athlete || node.player || node.person;
  if (nested && typeof nested === 'object' && nested.id != null) return String(nested.id);
  return null;
}

function getPlayerPosition(node: JsonLike): string | null {
  if (!node || typeof node !== 'object') return null;

  const direct = [
    node.position,
    node.position_abbreviation,
    node.positionAbbreviation,
  ].find(candidate => typeof candidate === 'string' && candidate.trim());
  if (typeof direct === 'string' && direct.trim()) return direct.trim();

  const nested = node.athlete || node.player || node.person;
  if (nested && typeof nested === 'object') {
    const position = nested.position;
    if (typeof position === 'string' && position.trim()) return position.trim();
    if (position && typeof position === 'object') {
      const nestedValue = [position.abbreviation, position.displayName, position.name]
        .find(candidate => typeof candidate === 'string' && candidate.trim());
      if (typeof nestedValue === 'string' && nestedValue.trim()) return nestedValue.trim();
    }
  }

  return null;
}

function findStatValue(source: unknown, aliases: string[]): unknown {
  if (source == null) return undefined;

  if (Array.isArray(source)) {
    for (const item of source) {
      if (!item || typeof item !== 'object') continue;
      const itemName = normalizeKey(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (item as any).name ?? (item as any).label ?? (item as any).key ?? '',
      );
      if (aliases.map(normalizeKey).includes(itemName)) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return (item as any).value ?? (item as any).displayValue ?? (item as any).stat;
      }
    }
    return undefined;
  }

  if (typeof source !== 'object') return undefined;

  for (const [key, value] of Object.entries(source as Record<string, unknown>)) {
    if (aliases.map(normalizeKey).includes(normalizeKey(key))) return value;
  }

  return undefined;
}

function extractSeasonFromPlayerRow(row: JsonLike): number | null {
  const candidates = [
    row?.season,
    row?.season_year,
    row?.seasonYear,
    row?.player_data?.season,
    row?.player_data?.seasonYear,
    row?.player_data?.season_year,
    row?.player_data?.season?.year,
    row?.player_data?.season?.startYear,
    row?.player_data?.statistics?.season,
    row?.player_data?.stats?.season,
  ];

  for (const candidate of candidates) {
    const numeric = asNumber(candidate);
    if (numeric != null && numeric >= 1900 && numeric <= 2100) return numeric;
  }

  return null;
}

function buildAveragesFromPlayerRow(row: JsonLike): NBASeasonAverages | null {
  const sources = [
    row?.stats,
    row?.player_data?.statistics,
    row?.player_data?.stats,
    row?.player_data?.splits,
    row?.player_data,
    row,
  ];

  const stat = (aliases: string[]): unknown => {
    for (const source of sources) {
      const value = findStatValue(source, aliases);
      if (value != null && value !== '') return value;
    }
    return undefined;
  };

  const fieldGoalsMade = chooseNumber(
    asNumber(stat(['fieldGoalsMade', 'fgm'])),
    parseMadeAttempted(stat(['fg', 'fieldGoals'])).made,
  );
  const fieldGoalsAttempted = chooseNumber(
    asNumber(stat(['fieldGoalsAttempted', 'fga'])),
    parseMadeAttempted(stat(['fg', 'fieldGoals'])).attempted,
  );
  const threePointMade = chooseNumber(
    asNumber(stat(['threePointFieldGoalsMade', 'threePointersMade', '3pm', 'fg3m'])),
    parseMadeAttempted(stat(['threePointFieldGoals', 'threePointers', '3pt', '3ptfg'])).made,
  );
  const threePointAttempted = chooseNumber(
    asNumber(stat(['threePointFieldGoalsAttempted', 'threePointersAttempted', '3pa', 'fg3a'])),
    parseMadeAttempted(stat(['threePointFieldGoals', 'threePointers', '3pt', '3ptfg'])).attempted,
  );
  const freeThrowsMade = chooseNumber(
    asNumber(stat(['freeThrowsMade', 'ftm'])),
    parseMadeAttempted(stat(['ft', 'freeThrows'])).made,
  );
  const freeThrowsAttempted = chooseNumber(
    asNumber(stat(['freeThrowsAttempted', 'fta'])),
    parseMadeAttempted(stat(['ft', 'freeThrows'])).attempted,
  );

  const gamesPlayed = asNumber(stat(['gamesPlayed', 'games']));
  const points = normalizePerGame(asNumber(stat(['pointsPerGame', 'ppg', 'points'])), gamesPlayed, 60);
  const rebounds = normalizePerGame(asNumber(stat(['reboundsPerGame', 'rpg', 'rebounds', 'totalRebounds'])), gamesPlayed, 30);
  const assists = normalizePerGame(asNumber(stat(['assistsPerGame', 'apg', 'assists'])), gamesPlayed, 20);

  const stats: NBASeasonAverages = {
    gamesPlayed,
    gamesStarted: asNumber(stat(['gamesStarted', 'gs'])),
    minutes: normalizePerGame(chooseNumber(
      asNumber(stat(['minutesPerGame', 'mpg'])),
      parseMinutesValue(stat(['minutes'])),
    ), gamesPlayed, 60),
    points,
    rebounds,
    assists,
    steals: normalizePerGame(asNumber(stat(['stealsPerGame', 'spg', 'steals', 'stl'])), gamesPlayed, 8),
    blocks: normalizePerGame(asNumber(stat(['blocksPerGame', 'bpg', 'blocks', 'blk'])), gamesPlayed, 8),
    turnovers: normalizePerGame(asNumber(stat(['turnoversPerGame', 'topg', 'turnovers', 'to'])), gamesPlayed, 12),
    threePointersMade: normalizePerGame(chooseNumber(asNumber(stat(['threePointersMadePerGame', '3pmPerGame'])), threePointMade), gamesPlayed, 12),
    fieldGoalPct: chooseNumber(
      asPercent(stat(['fieldGoalPct', 'fgPct', 'fieldGoalPercentage'])),
      fieldGoalsMade != null && fieldGoalsAttempted != null && fieldGoalsAttempted > 0
        ? round1((fieldGoalsMade / fieldGoalsAttempted) * 100)
        : null,
    ),
    threePointPct: chooseNumber(
      asPercent(stat(['threePointPct', 'threePointPercentage', 'fg3Pct'])),
      threePointMade != null && threePointAttempted != null && threePointAttempted > 0
        ? round1((threePointMade / threePointAttempted) * 100)
        : null,
    ),
    freeThrowPct: chooseNumber(
      asPercent(stat(['freeThrowPct', 'freeThrowPercentage', 'ftPct'])),
      freeThrowsMade != null && freeThrowsAttempted != null && freeThrowsAttempted > 0
        ? round1((freeThrowsMade / freeThrowsAttempted) * 100)
        : null,
    ),
  };

  const hasSignal = Object.values(stats).some(value => value != null);
  return hasSignal ? stats : null;
}

function buildAlternative(row: JsonLike): { id: string | null; name: string; team: string | null; position: string | null; season: number | null } {
  return {
    id: getPlayerId(row),
    name: getPlayerName(row) || 'Unknown player',
    team: row?.team_name || getTeamName(row?.player_data) || getTeamName(row),
    position: getPlayerPosition(row?.player_data) || getPlayerPosition(row),
    season: extractSeasonFromPlayerRow(row),
  };
}

async function queryPlayerCache(
  supabase: SupabaseClient,
  playerName: string,
): Promise<JsonLike[]> {
  const searchTerms = buildNBAPlayerSearchTerms(playerName).slice(0, 4);
  const fallbackTerm = normalizeName(playerName).split(' ').filter(Boolean).sort((a, b) => b.length - a.length)[0] || playerName;
  const query = supabase
    .from('player_cache')
    .select('*')
    .eq('sport', 'basketball_nba')
    .limit(25);

  const { data, error } = searchTerms.length > 0
    ? await query.or(searchTerms.map(term => `player_name.ilike.%${term}%`).join(','))
    : await query.ilike('player_name', `%${fallbackTerm}%`);

  if (error || !Array.isArray(data)) return [];
  return data;
}

interface NBAPlayerCacheLeaderCandidate {
  id: string | null;
  name: string;
  team: string | null;
  position: string | null;
  stats: NBASeasonAverages;
  signalCount: number;
}

function countStatSignals(stats: NBASeasonAverages): number {
  return Object.values(stats).filter(value => value != null).length;
}

function preferLeaderCandidate(
  current: NBAPlayerCacheLeaderCandidate | undefined,
  next: NBAPlayerCacheLeaderCandidate,
): NBAPlayerCacheLeaderCandidate {
  if (!current) return next;

  const currentGames = current.stats.gamesPlayed ?? 0;
  const nextGames = next.stats.gamesPlayed ?? 0;
  if (nextGames !== currentGames) return nextGames > currentGames ? next : current;

  if (next.signalCount !== current.signalCount) return next.signalCount > current.signalCount ? next : current;

  const currentHasTeam = current.team ? 1 : 0;
  const nextHasTeam = next.team ? 1 : 0;
  if (nextHasTeam !== currentHasTeam) return nextHasTeam > currentHasTeam ? next : current;

  return current;
}

export async function getNBAStatLeaders(
  supabase: SupabaseClient,
): Promise<NBAStatLeadersResult> {
  const season = getCurrentNBASeason();
  const seasonText = formatNBASeason(season);
  const statMap: Record<NBAStatLeaderCategory['key'], string> = {
    points: 'PTS',
    rebounds: 'REB',
    assists: 'AST',
    steals: 'STL',
    blocks: 'BLK',
  };

  try {
    const categories = await Promise.all(
      (Object.entries(statMap) as Array<[NBAStatLeaderCategory['key'], string]>).map(async ([key, statCode]) => {
        const url = `${NBA_STATS_API}/leagueleaders?LeagueID=00&PerMode=PerGame&Scope=S&Season=${encodeURIComponent(seasonText)}&SeasonType=Regular%20Season&StatCategory=${encodeURIComponent(statCode)}`;
        const raw = await nbaStatsFetch(url, `nba:leagueleaders:${seasonText}:${statCode}`, NBA_TTL.LEADERS);
        const rows = parseResultSetDataset(raw, 'LeagueLeaders');

        const label = key === 'points'
          ? 'Points Per Game'
          : key === 'rebounds'
            ? 'Rebounds Per Game'
            : key === 'assists'
              ? 'Assists Per Game'
              : key === 'steals'
                ? 'Steals Per Game'
                : 'Blocks Per Game';

        return {
          key,
          label,
          leaders: rows
            .filter(row => (asNumber(row.GP) ?? 0) >= NBA_LEADER_MIN_GAMES)
            .slice(0, NBA_LEADER_LIMIT)
            .map((row, index) => ({
              rank: index + 1,
              player: {
                id: row.PLAYER_ID != null ? String(row.PLAYER_ID) : null,
                name: String(row.PLAYER ?? row.PLAYER_NAME ?? 'Unknown player'),
                team: row.TEAM != null ? String(row.TEAM) : row.TEAM_ABBREVIATION != null ? String(row.TEAM_ABBREVIATION) : null,
                position: row.POSITION != null ? String(row.POSITION) : null,
              },
              value: asNumber(row[statCode]) ?? 0,
              gamesPlayed: asNumber(row.GP),
            })),
        } satisfies NBAStatLeaderCategory;
      }),
    );

    return {
      season,
      minimumGames: NBA_LEADER_MIN_GAMES,
      source: 'nba_stats_api',
      categories,
    };
  } catch {
    // Fall through to current player_cache parsing.
  }

  const { data, error } = await supabase
    .from('player_cache')
    .select('*')
    .eq('sport', 'basketball_nba')
    .limit(600);

  if (error || !Array.isArray(data)) {
    throw new Error(error?.message || 'Unable to load NBA player stats.');
  }

  const deduped = new Map<string, NBAPlayerCacheLeaderCandidate>();

  for (const row of data) {
    const stats = buildAveragesFromPlayerRow(row);
    const name = getPlayerName(row) || row?.player_name || null;
    if (!stats || !name) continue;

    const candidate: NBAPlayerCacheLeaderCandidate = {
      id: getPlayerId(row),
      name,
      team: row?.team_name || getTeamName(row?.player_data) || getTeamName(row),
      position: getPlayerPosition(row?.player_data) || getPlayerPosition(row),
      stats,
      signalCount: countStatSignals(stats),
    };

    const key = candidate.id || normalizeName(candidate.name);
    deduped.set(key, preferLeaderCandidate(deduped.get(key), candidate));
  }

  const players = Array.from(deduped.values()).filter(candidate => (candidate.stats.gamesPlayed ?? 0) >= NBA_LEADER_MIN_GAMES);

  const categories: Array<{ key: NBAStatLeaderCategory['key']; label: string }> = [
    { key: 'points', label: 'Points Per Game' },
    { key: 'rebounds', label: 'Rebounds Per Game' },
    { key: 'assists', label: 'Assists Per Game' },
    { key: 'steals', label: 'Steals Per Game' },
    { key: 'blocks', label: 'Blocks Per Game' },
  ];

  return {
    season,
    minimumGames: NBA_LEADER_MIN_GAMES,
    source: 'player_cache',
    categories: categories.map(category => ({
      key: category.key,
      label: category.label,
      leaders: players
        .filter(candidate => candidate.stats[category.key] != null)
        .sort((a, b) => {
          const valueDiff = (b.stats[category.key] ?? 0) - (a.stats[category.key] ?? 0);
          if (Math.abs(valueDiff) > 0.0001) return valueDiff;
          return (b.stats.gamesPlayed ?? 0) - (a.stats.gamesPlayed ?? 0);
        })
        .slice(0, NBA_LEADER_LIMIT)
        .map((candidate, index) => ({
          rank: index + 1,
          player: {
            id: candidate.id,
            name: candidate.name,
            team: candidate.team,
            position: candidate.position,
          },
          value: candidate.stats[category.key] ?? 0,
          gamesPlayed: candidate.stats.gamesPlayed,
        })),
    })),
  };
}

async function fetchResolvedNBAStatsSeason(
  playerName: string,
  season: number,
): Promise<{
  player: {
    id: string;
    name: string;
    team: string | null;
  } | null;
  stats: NBASeasonAverages | null;
  alternatives?: Array<{
    id: string | null;
    name: string;
    team: string | null;
    position: string | null;
    season: number | null;
  }>;
  ambiguous: boolean;
  warning?: string;
}> {
  const candidates = await fetchNBAStatsPlayerSearch(playerName, season);
  const scored = candidates
    .map(candidate => ({
      candidate,
      score: scoreNBAStatsCandidate(playerName, candidate, season),
    }))
    .filter(entry => entry.score >= 60)
    .sort((a, b) => b.score - a.score);

  const best = scored[0];
  const ambiguous = scored.length > 1 && best && best.score - scored[1].score <= 4;

  if (!best) {
    return {
      player: null,
      stats: null,
      ambiguous: false,
    };
  }

  const seasonData = await fetchNBAStatsCareerSeason(best.candidate.id, season);
  const warning = ambiguous
    ? `Resolved "${playerName}" to ${best.candidate.name}. Double-check alternatives if you meant someone else.`
    : undefined;

  return {
    player: {
      id: best.candidate.id,
      name: best.candidate.name,
      team: seasonData.team || best.candidate.teamAbbreviation || best.candidate.team,
    },
    stats: seasonData.stats,
    alternatives: scored.slice(1, 4).map(entry => ({
      id: entry.candidate.id,
      name: entry.candidate.name,
      team: entry.candidate.teamAbbreviation || entry.candidate.team,
      position: null,
      season,
    })),
    ambiguous,
    warning,
  };
}

function seasonRange(season: number): { start: string; end: string } {
  return {
    start: `${season}-08-01`,
    end: `${season + 1}-07-31`,
  };
}

function dedupeLines(lines: ExtractedGameLine[]): ExtractedGameLine[] {
  const seen = new Set<string>();
  const deduped: ExtractedGameLine[] = [];

  for (const line of lines) {
    const fingerprint = `${normalizeName(line.name)}|${normalizeName(line.team || '')}|${Object.keys(line.stats).sort().join(',')}`;
    if (seen.has(fingerprint)) continue;
    seen.add(fingerprint);
    deduped.push(line);
  }

  return deduped;
}

function extractGameLinesFromPayload(payload: JsonLike): ExtractedGameLine[] {
  const lines: ExtractedGameLine[] = [];

  const visit = (node: JsonLike, teamHint: string | null, depth: number): void => {
    if (depth > 8 || node == null) return;

    if (Array.isArray(node)) {
      for (const item of node) visit(item, teamHint, depth + 1);
      return;
    }

    if (typeof node !== 'object') return;

    const resolvedTeam = getTeamName(node) || teamHint;
    const labelsRaw = Array.isArray(node.keys) && node.keys.length
      ? node.keys
      : Array.isArray(node.labels) && node.labels.length
        ? node.labels
        : Array.isArray(node.names) && node.names.length
          ? node.names
          : null;

    if (Array.isArray(node.athletes) && labelsRaw) {
      const labels = labelsRaw.map((label: unknown) => normalizeKey(String(label || '')));
      for (const athleteEntry of node.athletes) {
        const name = getPlayerName(athleteEntry);
        const values = Array.isArray(athleteEntry?.stats)
          ? athleteEntry.stats
          : Array.isArray(athleteEntry?.statistics)
            ? athleteEntry.statistics
            : null;
        if (!name || !values) continue;

        const mapped: Record<string, unknown> = {};
        labels.forEach((label: string, index: number) => {
          if (!label) return;
          mapped[label] = values[index];
        });

        lines.push({
          name,
          team: getTeamName(athleteEntry) || resolvedTeam,
          starter: Boolean(athleteEntry?.starter),
          stats: mapped,
        });
      }
    }

    for (const value of Object.values(node)) {
      visit(value, resolvedTeam, depth + 1);
    }
  };

  visit(payload, null, 0);
  return dedupeLines(lines);
}

function findMappedValue(mapped: Record<string, unknown>, aliases: string[]): unknown {
  const normalizedAliases = aliases.map(normalizeKey);
  for (const [key, value] of Object.entries(mapped)) {
    const normalized = normalizeKey(key);
    if (normalizedAliases.includes(normalized)) return value;
  }
  return undefined;
}

function aggregateLineIntoTotals(line: ExtractedGameLine, totals: AggregatedSeasonTotals): void {
  const minutes = parseMinutesValue(findMappedValue(line.stats, ['min', 'minutes']));
  const points = asNumber(findMappedValue(line.stats, ['pts', 'points']));
  const totalRebounds = asNumber(findMappedValue(line.stats, ['reb', 'rebounds', 'totalrebounds']));
  const offensiveRebounds = asNumber(findMappedValue(line.stats, ['oreb', 'offensiverebounds']));
  const defensiveRebounds = asNumber(findMappedValue(line.stats, ['dreb', 'defensiverebounds']));
  const rebounds = chooseNumber(
    totalRebounds,
    offensiveRebounds != null || defensiveRebounds != null
      ? (offensiveRebounds || 0) + (defensiveRebounds || 0)
      : null,
  );
  const assists = asNumber(findMappedValue(line.stats, ['ast', 'assists']));
  const steals = asNumber(findMappedValue(line.stats, ['stl', 'steals']));
  const blocks = asNumber(findMappedValue(line.stats, ['blk', 'blocks']));
  const turnovers = asNumber(findMappedValue(line.stats, ['to', 'turnovers']));

  const fgPair = parseMadeAttempted(findMappedValue(line.stats, ['fg', 'fieldgoals']));
  const tpPair = parseMadeAttempted(findMappedValue(line.stats, ['3pt', '3ptfg', 'threepointfieldgoals', 'threepointers']));
  const ftPair = parseMadeAttempted(findMappedValue(line.stats, ['ft', 'freethrows']));
  const threePointersMade = chooseNumber(
    asNumber(findMappedValue(line.stats, ['3pm', 'threepointfieldgoalsmade', 'threepointersmade'])),
    tpPair.made,
  );

  totals.gamesPlayed += 1;
  if (line.starter) totals.gamesStarted += 1;
  totals.totalMinutes += minutes || 0;
  totals.totalPoints += points || 0;
  totals.totalRebounds += rebounds || 0;
  totals.totalAssists += assists || 0;
  totals.totalSteals += steals || 0;
  totals.totalBlocks += blocks || 0;
  totals.totalTurnovers += turnovers || 0;
  totals.totalThreePointersMade += threePointersMade || 0;
  totals.fieldGoalsMade += fgPair.made || 0;
  totals.fieldGoalsAttempted += fgPair.attempted || 0;
  totals.threePointMade += tpPair.made || 0;
  totals.threePointAttempted += tpPair.attempted || 0;
  totals.freeThrowsMade += ftPair.made || 0;
  totals.freeThrowsAttempted += ftPair.attempted || 0;
  if (line.team) totals.teamCounts.set(line.team, (totals.teamCounts.get(line.team) || 0) + 1);
}

function buildAveragesFromTotals(totals: AggregatedSeasonTotals): NBASeasonAverages | null {
  const games = totals.gamesPlayed;
  if (games <= 0) return null;

  return {
    gamesPlayed: games,
    gamesStarted: totals.gamesStarted,
    minutes: round1(totals.totalMinutes / games),
    points: round1(totals.totalPoints / games),
    rebounds: round1(totals.totalRebounds / games),
    assists: round1(totals.totalAssists / games),
    steals: round1(totals.totalSteals / games),
    blocks: round1(totals.totalBlocks / games),
    turnovers: round1(totals.totalTurnovers / games),
    threePointersMade: round1(totals.totalThreePointersMade / games),
    fieldGoalPct: totals.fieldGoalsAttempted > 0 ? round1((totals.fieldGoalsMade / totals.fieldGoalsAttempted) * 100) : null,
    threePointPct: totals.threePointAttempted > 0 ? round1((totals.threePointMade / totals.threePointAttempted) * 100) : null,
    freeThrowPct: totals.freeThrowsAttempted > 0 ? round1((totals.freeThrowsMade / totals.freeThrowsAttempted) * 100) : null,
  };
}

async function aggregatePlayerSeasonFromGames(
  supabase: SupabaseClient,
  playerName: string,
  season: number,
): Promise<{
  stats: NBASeasonAverages | null;
  team: string | null;
  warning?: string;
}> {
  const { start, end } = seasonRange(season);
  // Paginated: a fully cached NBA season (~1310 games) exceeds the row cap,
  // which would silently drop the stretch run and playoffs from averages
  const { data, error } = await fetchAllRows(
    supabase, 'espn_games_cache',
    'espn_game_id, game_date, box_score, game_detail, extra_data',
    q => q
      .eq('sport_type', 'basketball_nba')
      .eq('status', 'final')
      .gte('game_date', start)
      .lte('game_date', end)
      .order('game_date', { ascending: true }),
  );

  if (error || !Array.isArray(data) || data.length === 0) {
    return {
      stats: null,
      team: null,
      warning: error?.message || `No stored NBA games found for the ${season} season.`,
    };
  }

  const totals: AggregatedSeasonTotals = {
    gamesPlayed: 0,
    gamesStarted: 0,
    totalMinutes: 0,
    totalPoints: 0,
    totalRebounds: 0,
    totalAssists: 0,
    totalSteals: 0,
    totalBlocks: 0,
    totalTurnovers: 0,
    totalThreePointersMade: 0,
    fieldGoalsMade: 0,
    fieldGoalsAttempted: 0,
    threePointMade: 0,
    threePointAttempted: 0,
    freeThrowsMade: 0,
    freeThrowsAttempted: 0,
    teamCounts: new Map<string, number>(),
  };

  let parsedAnyPayload = false;

  for (const game of data) {
    const payloads = [game?.box_score, game?.game_detail, game?.extra_data].filter(Boolean);
    const candidateLines = payloads.flatMap(payload => extractGameLinesFromPayload(payload));
    if (candidateLines.length > 0) parsedAnyPayload = true;

    const matched = candidateLines
      .map(line => ({ line, score: scoreNameMatch(playerName, line.name) }))
      .filter(entry => entry.score >= 70)
      .sort((a, b) => {
        const statCountDiff = Object.keys(b.line.stats).length - Object.keys(a.line.stats).length;
        if (statCountDiff !== 0) return statCountDiff;
        return b.score - a.score;
      })[0];

    if (!matched) continue;
    aggregateLineIntoTotals(matched.line, totals);
  }

  const stats = buildAveragesFromTotals(totals);
  const team = Array.from(totals.teamCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || null;

  if (!stats) {
    return {
      stats: null,
      team,
      warning: parsedAnyPayload
        ? `Stored NBA game payloads for ${season} did not include parseable season lines for ${playerName}.`
        : `Stored NBA game payloads for ${season} do not appear to include player box scores yet.`,
    };
  }

  return {
    stats,
    team,
    warning: totals.gamesPlayed < 5 ? `Only ${totals.gamesPlayed} parsed games were available for ${playerName} in ${season}.` : undefined,
  };
}

export async function fetchNBAPlayerSeason(
  supabase: SupabaseClient,
  playerName: string,
  season?: number,
): Promise<NBAPlayerLookupResult> {
  const requestedSeason = season || getCurrentNBASeason();
  const currentSeason = getCurrentNBASeason();
  const [candidates, nbaStatsLookup] = await Promise.all([
    queryPlayerCache(supabase, playerName),
    fetchResolvedNBAStatsSeason(playerName, requestedSeason).catch(error => ({
      player: null,
      stats: null,
      alternatives: undefined,
      ambiguous: false,
      warning: error instanceof Error ? error.message : 'NBA Stats lookup failed.',
    })),
  ]);

  const scored = candidates
    .map(row => {
      const name = getPlayerName(row) || row?.player_name || '';
      const nameScore = scoreNameMatch(playerName, name);
      const rowSeason = extractSeasonFromPlayerRow(row);
      let totalScore = nameScore;

      if (rowSeason != null) {
        if (rowSeason === requestedSeason) totalScore += 15;
        else totalScore -= 25;
      } else if (requestedSeason !== currentSeason) {
        totalScore -= 10;
      }

      return {
        row,
        rowSeason,
        score: totalScore,
        stats: buildAveragesFromPlayerRow(row),
      };
    })
    .filter(entry => entry.score >= 0)
    .sort((a, b) => b.score - a.score);

  const best = scored[0];
  const alternatives = scored.slice(1, 4).map(entry => buildAlternative(entry.row));
  const ambiguous = scored.length > 1 && best && best.score - scored[1].score <= 6;

  const bestName = best ? getPlayerName(best.row) || playerName : playerName;
  const fallbackWarning = ambiguous
    ? `Resolved "${playerName}" to ${bestName}. Double-check alternatives if you meant someone else.`
    : undefined;

  if (nbaStatsLookup.player && nbaStatsLookup.stats) {
    return {
      player: {
        id: nbaStatsLookup.player.id,
        name: nbaStatsLookup.player.name,
        team: nbaStatsLookup.player.team || (best?.row?.team_name || getTeamName(best?.row?.player_data) || getTeamName(best?.row) || null),
        position: best ? (getPlayerPosition(best.row?.player_data) || getPlayerPosition(best.row)) : null,
      },
      seasonStats: {
        season: requestedSeason,
        source: 'nba_stats_api',
        stats: nbaStatsLookup.stats,
      },
      resolution: {
        method: 'nba_stats_api',
        ambiguous: nbaStatsLookup.ambiguous,
        warning: nbaStatsLookup.warning,
      },
      alternatives: nbaStatsLookup.alternatives?.length ? nbaStatsLookup.alternatives : alternatives.length > 0 ? alternatives : undefined,
    };
  }

  const canUsePlayerCache = Boolean(
    best
      && best.stats
      && (
        requestedSeason === currentSeason
        || best.rowSeason === requestedSeason
      ),
  );

  if (canUsePlayerCache && best) {
    return {
      player: {
        id: getPlayerId(best.row),
        name: bestName,
        team: best.row?.team_name || getTeamName(best.row?.player_data) || getTeamName(best.row),
        position: getPlayerPosition(best.row?.player_data) || getPlayerPosition(best.row),
      },
      seasonStats: {
        season: requestedSeason,
        source: 'player_cache',
        stats: best.stats!,
      },
      resolution: {
        method: 'player_cache',
        ambiguous,
        warning: fallbackWarning,
      },
      alternatives: alternatives.length > 0 ? alternatives : undefined,
    };
  }

  const aggregated = await aggregatePlayerSeasonFromGames(supabase, playerName, requestedSeason);
  if (aggregated.stats) {
    return {
      player: {
        id: best ? getPlayerId(best.row) : null,
        name: bestName,
        team: aggregated.team || (best?.row?.team_name || getTeamName(best?.row?.player_data) || getTeamName(best?.row) || null),
        position: best ? (getPlayerPosition(best.row?.player_data) || getPlayerPosition(best.row)) : null,
      },
      seasonStats: {
        season: requestedSeason,
        source: 'game_aggregation',
        stats: aggregated.stats,
      },
      resolution: {
        method: 'game_aggregation',
        ambiguous,
        warning: fallbackWarning,
      },
      alternatives: alternatives.length > 0 ? alternatives : undefined,
      warning: aggregated.warning,
    };
  }

  if (best && best.stats && requestedSeason !== currentSeason) {
    return {
      player: {
        id: getPlayerId(best.row),
        name: bestName,
        team: best.row?.team_name || getTeamName(best.row?.player_data) || getTeamName(best.row),
        position: getPlayerPosition(best.row?.player_data) || getPlayerPosition(best.row),
      },
      seasonStats: null,
      resolution: {
        method: 'player_cache',
        ambiguous,
        warning: fallbackWarning || nbaStatsLookup.warning,
      },
      alternatives: alternatives.length > 0 ? alternatives : undefined,
      error: `Historical NBA season data for ${requestedSeason} is not available from the current player sync, NBA Stats did not return a matching season row, and stored game payloads did not provide a parseable fallback.`,
      warning: aggregated.warning,
    };
  }

  return {
    player: {
      id: best ? getPlayerId(best.row) : null,
      name: bestName,
      team: best?.row?.team_name || getTeamName(best?.row?.player_data) || getTeamName(best?.row) || null,
      position: best ? (getPlayerPosition(best.row?.player_data) || getPlayerPosition(best.row)) : null,
    },
    seasonStats: null,
    resolution: {
      method: aggregated.stats ? 'game_aggregation' : 'player_cache',
      ambiguous,
      warning: fallbackWarning || nbaStatsLookup.warning,
    },
    alternatives: alternatives.length > 0 ? alternatives : undefined,
    error: `No NBA player season data found for "${playerName}"${requestedSeason ? ` in ${requestedSeason}` : ''}.`,
    warning: aggregated.warning,
  };
}

function describeShotZone(row: Record<string, unknown>): { key: string; label: string } {
  const basic = String(row.SHOT_ZONE_BASIC || '').trim();
  switch (basic) {
    case 'Restricted Area':
      return { key: 'rim', label: 'Rim' };
    case 'In The Paint (Non-RA)':
      return { key: 'paint', label: 'Paint' };
    case 'Mid-Range':
      return { key: 'midrange', label: 'Mid-Range' };
    case 'Left Corner 3':
    case 'Right Corner 3':
      return { key: 'corner_three', label: 'Corner 3' };
    case 'Above the Break 3':
      return { key: 'above_break_three', label: 'Above Break 3' };
    case 'Backcourt':
      return { key: 'backcourt', label: 'Backcourt' };
    default:
      return { key: 'other', label: basic || 'Other' };
  }
}

interface ShotZoneAccumulator {
  key: string;
  label: string;
  attempts: number;
  made: number;
  totalDistance: number;
  distanceSamples: number;
  points: number;
  leagueAttempts: number;
  leagueMade: number;
}

function getZoneAccumulator(
  map: Map<string, ShotZoneAccumulator>,
  key: string,
  label: string,
): ShotZoneAccumulator {
  const existing = map.get(key);
  if (existing) return existing;
  const created: ShotZoneAccumulator = {
    key,
    label,
    attempts: 0,
    made: 0,
    totalDistance: 0,
    distanceSamples: 0,
    points: 0,
    leagueAttempts: 0,
    leagueMade: 0,
  };
  map.set(key, created);
  return created;
}

function pctFromCounts(made: number, attempts: number): number | null {
  if (attempts <= 0) return null;
  return round1((made / attempts) * 100);
}

function zoneOrder(key: string): number {
  const order = ['rim', 'paint', 'midrange', 'corner_three', 'above_break_three', 'backcourt', 'other'];
  const index = order.indexOf(key);
  return index >= 0 ? index : order.length;
}

function aggregateAttemptPct(zones: NBAShotZoneProfile[], keys: string[]): number | null {
  const total = zones.reduce((sum, zone) => sum + zone.attempts, 0);
  if (total <= 0) return null;
  const attempts = zones
    .filter(zone => keys.includes(zone.key))
    .reduce((sum, zone) => sum + zone.attempts, 0);
  return round1((attempts / total) * 100);
}

function aggregateFgPct(zones: NBAShotZoneProfile[], keys: string[]): number | null {
  const filtered = zones.filter(zone => keys.includes(zone.key));
  const attempts = filtered.reduce((sum, zone) => sum + zone.attempts, 0);
  const made = filtered.reduce((sum, zone) => sum + zone.made, 0);
  return pctFromCounts(made, attempts);
}

function normalizeScale(value: number | null | undefined, cap: number): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  return round1(Math.max(0, Math.min(100, (value / cap) * 100)));
}

function normalizeInverse(value: number | null | undefined, cap: number): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  return round1(Math.max(0, Math.min(100, 100 - ((value / cap) * 100))));
}

function buildShotProfileSummary(
  playerName: string,
  overall: NBAPlayerShotProfileResult['overall'],
  zones: NBAShotZoneProfile[],
): string {
  const primaryZone = [...zones].sort((a, b) => b.attempts - a.attempts)[0];
  const rimShare = overall.rimSharePct ?? 0;
  const threeShare = overall.threeSharePct ?? 0;
  const midShare = overall.midrangeSharePct ?? 0;
  const shape = rimShare + threeShare >= 65
    ? 'efficient two-level shot diet'
    : midShare >= 25
      ? 'mid-range heavy shot diet'
      : 'balanced half-court shot diet';
  const zoneNote = primaryZone
    ? `${primaryZone.label} is the biggest piece of the diet at ${primaryZone.attemptSharePct}% of attempts.`
    : 'The zone mix was unavailable.';
  return `${playerName} show a ${shape}: ${rimShare}% of attempts at the rim, ${threeShare}% from three, and ${midShare}% from mid-range, with ${overall.efgPct}% eFG across ${overall.attempts} tracked shots. ${zoneNote}`;
}

export async function fetchNBAPlayerShotProfile(
  supabase: SupabaseClient,
  playerName: string,
  season?: number,
): Promise<NBAPlayerShotProfileResult | { error: string }> {
  const lookup = await fetchNBAPlayerSeason(supabase, playerName, season);
  if (lookup.error) return { error: lookup.error };
  // The fallback sources carry ESPN ids. Sent to NBA Stats, one of those would
  // return nothing, or a different player's shots.
  if (lookup.resolution.method !== 'nba_stats_api' || !lookup.player?.id) {
    return { error: `NBA Stats has no shot data for "${playerName}" right now. Answer without a shot profile and say so.` };
  }

  const requestedSeason = season ?? lookup.seasonStats?.season ?? getCurrentNBASeason();
  const seasonText = formatNBASeason(requestedSeason);
  const playerId = lookup.player.id;
  const url = `${NBA_STATS_API}/shotchartdetail?AheadBehind=&CFID=33&CFPARAMS=${encodeURIComponent(seasonText)}&ClutchTime=&ContextFilter=&ContextMeasure=FGA&DateFrom=&DateTo=&EndPeriod=10&EndRange=28800&GameID=&GameSegment=&LastNGames=0&LeagueID=00&Location=&MeasureType=Base&Month=0&OpponentTeamID=0&Outcome=&PORound=0&PaceAdjust=N&PerMode=Totals&Period=0&PlayerID=${encodeURIComponent(playerId)}&PlayerPosition=&PlusMinus=N&Position=&Rank=N&RookieYear=&Season=${encodeURIComponent(seasonText)}&SeasonSegment=&SeasonType=Regular%20Season&StarterBench=&TeamID=0&VsConference=&VsDivision=`;

  const raw = await nbaStatsFetch(url, `nba:shotchartdetail:${playerId}:${seasonText}`, NBA_TTL.PLAYER_CAREER, 30_000);
  const shots = parseResultSetDataset(raw, 'Shot_Chart_Detail');
  const leagueAverages = parseResultSetDataset(raw, 'LeagueAverages');

  if (shots.length === 0) {
    return { error: `No NBA shot-chart data was available for ${lookup.player.name} in ${requestedSeason}.` };
  }

  const zoneMap = new Map<string, ShotZoneAccumulator>();
  let totalAttempts = 0;
  let totalMade = 0;
  let totalPoints = 0;
  let totalDistance = 0;
  let distanceSamples = 0;

  for (const shot of shots) {
    const { key, label } = describeShotZone(shot);
    const zone = getZoneAccumulator(zoneMap, key, label);
    const attempted = asNumber(shot.SHOT_ATTEMPTED_FLAG) ?? 1;
    const made = asNumber(shot.SHOT_MADE_FLAG) ?? 0;
    const distance = asNumber(shot.SHOT_DISTANCE);
    const isThree = String(shot.SHOT_TYPE || '').includes('3PT');
    const points = made * (isThree ? 3 : 2);

    zone.attempts += attempted;
    zone.made += made;
    zone.points += points;
    if (distance != null) {
      zone.totalDistance += distance;
      zone.distanceSamples += 1;
      totalDistance += distance;
      distanceSamples += 1;
    }

    totalAttempts += attempted;
    totalMade += made;
    totalPoints += points;
  }

  for (const average of leagueAverages) {
    const { key, label } = describeShotZone(average);
    const zone = getZoneAccumulator(zoneMap, key, label);
    zone.leagueAttempts += asNumber(average.FGA) ?? 0;
    zone.leagueMade += asNumber(average.FGM) ?? 0;
  }

  const zones = Array.from(zoneMap.values())
    .filter(zone => zone.attempts > 0)
    .sort((a, b) => zoneOrder(a.key) - zoneOrder(b.key))
    .map((zone): NBAShotZoneProfile => ({
      key: zone.key,
      label: zone.label,
      attempts: zone.attempts,
      made: zone.made,
      fgPct: pctFromCounts(zone.made, zone.attempts),
      attemptSharePct: totalAttempts > 0 ? round1((zone.attempts / totalAttempts) * 100) : null,
      pointsPerShot: zone.attempts > 0 ? round2(zone.points / zone.attempts) : null,
      averageDistance: zone.distanceSamples > 0 ? round1(zone.totalDistance / zone.distanceSamples) : null,
      leagueFgPct: pctFromCounts(zone.leagueMade, zone.leagueAttempts),
    }));

  const overall: NBAPlayerShotProfileResult['overall'] = {
    attempts: totalAttempts,
    made: totalMade,
    fgPct: pctFromCounts(totalMade, totalAttempts),
    efgPct: totalAttempts > 0 ? round1(((totalPoints / 2) / totalAttempts) * 100) : null,
    averageDistance: distanceSamples > 0 ? round1(totalDistance / distanceSamples) : null,
    rimSharePct: aggregateAttemptPct(zones, ['rim']),
    paintSharePct: aggregateAttemptPct(zones, ['paint']),
    midrangeSharePct: aggregateAttemptPct(zones, ['midrange']),
    threeSharePct: aggregateAttemptPct(zones, ['corner_three', 'above_break_three']),
    cornerThreeSharePct: aggregateAttemptPct(zones, ['corner_three']),
  };

  const threeFgPct = aggregateFgPct(zones, ['corner_three', 'above_break_three']);
  const rimFgPct = aggregateFgPct(zones, ['rim']);

  const visualizations: ChatVisualization[] = [
    {
      id: `nba-shot-profile-${lookup.player.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-${requestedSeason}`,
      kind: 'radial_profile',
      title: 'NBA Shot Profile',
      subtitle: `Regular-season shot diet and zone efficiency for ${seasonText}`,
      entity: {
        name: lookup.player.name,
        subtitle: lookup.player.team || seasonText,
        meta: [
          `${overall.attempts} tracked shots`,
          overall.averageDistance != null ? `${overall.averageDistance} ft avg distance` : 'distance unavailable',
        ],
        badgeText: (lookup.player.team || lookup.player.name).slice(0, 3).toUpperCase(),
      },
      metrics: [
        { label: 'Rim Share', value: overall.rimSharePct, color: '#c4a35a' },
        { label: '3PT Share', value: overall.threeSharePct, color: '#4a7bd0' },
        { label: 'Corner 3', value: overall.cornerThreeSharePct, color: '#2f8f63' },
        { label: 'Midrange Avoid', value: overall.midrangeSharePct != null ? round1(100 - overall.midrangeSharePct) : null, color: '#cb6d51' },
        { label: 'FG%', value: overall.fgPct, color: '#8d6fd1' },
        { label: 'eFG%', value: overall.efgPct, color: '#4f9c9c' },
        { label: 'Rim FG%', value: rimFgPct, color: '#b97b30' },
        { label: '3PT FG%', value: threeFgPct, color: '#5c7f94' },
      ],
      maxValue: 100,
      valueFormat: 'percent_0',
      footer: 'Diet wedges are direct share percentages. Midrange Avoid inverts mid-range share so higher reads as cleaner shot selection.',
    },
    {
      id: `nba-shot-diet-${lookup.player.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-${requestedSeason}`,
      kind: 'bar',
      title: 'Shot Diet by Zone',
      subtitle: 'Share of attempts from each zone',
      categories: zones.map(zone => zone.label),
      series: [
        {
          name: lookup.player.name,
          color: '#c4a35a',
          values: zones.map(zone => zone.attemptSharePct),
        },
      ],
      valueFormat: 'percent_0',
    },
    {
      id: `nba-shot-efficiency-${lookup.player.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-${requestedSeason}`,
      kind: 'bar',
      title: 'Zone FG% vs League',
      subtitle: 'Player accuracy by zone against league context',
      categories: zones.map(zone => zone.label),
      series: [
        {
          name: lookup.player.name,
          color: '#c4a35a',
          values: zones.map(zone => zone.fgPct),
        },
        {
          name: 'League',
          color: '#4a7bd0',
          values: zones.map(zone => zone.leagueFgPct),
        },
      ],
      valueFormat: 'percent_0',
    },
  ];

  const warnings: string[] = [];
  if (overall.attempts < 150) warnings.push('Shot volume is still modest, so zone shares may swing more than a full-season profile.');
  if (lookup.warning) warnings.push(lookup.warning);

  return {
    player: {
      id: lookup.player.id,
      name: lookup.player.name,
      team: lookup.player.team,
      position: lookup.player.position,
    },
    season: requestedSeason,
    source: 'nba_stats_api',
    overall,
    zones,
    summary: buildShotProfileSummary(lookup.player.name, overall, zones),
    visualizations,
    warnings,
  };
}
