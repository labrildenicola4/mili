// Understat xG Client
// JSON API endpoints — no HTML scraping needed
// Provides: xG, xA, NPxG, PPDA, xPTS, shot-level data with coordinates
// Coverage: EPL, La Liga, Bundesliga, Serie A, Ligue 1

import { ResponseCache } from './cache';
import { buildPlayerQueryVariants, scorePlayerNameMatch, type PlayerAliasSport } from './comparison-targets';

const UNDERSTAT = 'https://understat.com';

const understatCache = new ResponseCache(100, 30 * 60 * 1000);

const TTL = {
  LEAGUE: 60 * 60_000,    // 1hr
  PLAYERS: 60 * 60_000,   // 1hr
  PLAYER: 30 * 60_000,    // 30min
  MATCH: 60 * 60_000,     // 1hr
  SEARCH: 60 * 60_000,    // 1hr
} as const;

// ============================================================
// League mapping
// ============================================================

interface UnderstatLeague {
  key: string;         // Understat key
  apiFootballId: number; // API-Football league_id
  name: string;
}

export const UNDERSTAT_LEAGUES: Record<string, UnderstatLeague> = {
  EPL: { key: 'EPL', apiFootballId: 39, name: 'Premier League' },
  La_Liga: { key: 'La_Liga', apiFootballId: 140, name: 'La Liga' },
  Bundesliga: { key: 'Bundesliga', apiFootballId: 78, name: 'Bundesliga' },
  Serie_A: { key: 'Serie_A', apiFootballId: 135, name: 'Serie A' },
  Ligue_1: { key: 'Ligue_1', apiFootballId: 61, name: 'Ligue 1' },
};

export function resolveLeagueByApiFootballId(input: number | string): UnderstatLeague | null {
  const leagueId = Number(input);
  if (!Number.isFinite(leagueId)) return null;
  return Object.values(UNDERSTAT_LEAGUES).find(league => league.apiFootballId === leagueId) || null;
}

export function resolveLeague(input: string): UnderstatLeague | null {
  const q = input.trim().toLowerCase().replace(/\s+/g, '_');

  // Direct key match
  for (const [key, league] of Object.entries(UNDERSTAT_LEAGUES)) {
    if (key.toLowerCase() === q) return league;
  }

  // Name match
  for (const league of Object.values(UNDERSTAT_LEAGUES)) {
    if (league.name.toLowerCase().replace(/\s+/g, '_') === q) return league;
    if (league.name.toLowerCase() === input.trim().toLowerCase()) return league;
  }

  // Common aliases
  const aliases: Record<string, string> = {
    'premier_league': 'EPL', 'epl': 'EPL', 'pl': 'EPL', 'england': 'EPL',
    'la_liga': 'La_Liga', 'laliga': 'La_Liga', 'spain': 'La_Liga', 'liga': 'La_Liga',
    'bundesliga': 'Bundesliga', 'germany': 'Bundesliga', 'buli': 'Bundesliga',
    'serie_a': 'Serie_A', 'seriea': 'Serie_A', 'italy': 'Serie_A',
    'ligue_1': 'Ligue_1', 'ligue1': 'Ligue_1', 'france': 'Ligue_1',
  };
  const aliasKey = aliases[q];
  if (aliasKey) return UNDERSTAT_LEAGUES[aliasKey];

  return null;
}

// ============================================================
// Internal fetch helpers
// ============================================================

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function understatFetch(url: string, cacheKey: string, ttl: number, method: 'GET' | 'POST' = 'GET', body?: string): Promise<any> {
  const cached = understatCache.get(cacheKey);
  if (cached) return cached;

  const res = await fetch(url, {
    method,
    headers: {
      'User-Agent': 'BallKnowledge/1.0',
      'X-Requested-With': 'XMLHttpRequest',
      ...(method === 'POST' ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
    },
    body: method === 'POST' ? body : undefined,
    signal: AbortSignal.timeout(15_000),
  });

  if (!res.ok) throw new Error(`Understat ${res.status}: ${res.statusText}`);

  // During maintenance Understat answers 200 with an HTML holding page; say
  // so plainly instead of surfacing a JSON parse error to the agent. (Decide
  // on the body, not the content-type header, which is not a reliable signal.)
  const text = await res.text();
  if (text.trimStart().startsWith('<')) {
    throw new Error('Understat xG data is temporarily unavailable (the source site is down for maintenance). Answer without xG and say so.');
  }
  const data = JSON.parse(text);
  understatCache.set(cacheKey, data, ttl);
  return data;
}

function scoreNameMatch(query: string, candidate: string): number {
  return scorePlayerNameMatch(query, candidate);
}

function pickBestCandidate<T>(
  query: string,
  candidates: T[],
  getName: (candidate: T) => string,
  sport?: PlayerAliasSport,
): { chosen: T; alternatives: T[]; ambiguous: boolean } | null {
  if (candidates.length === 0) return null;

  const scored = candidates
    .map(candidate => ({ candidate, score: scorePlayerNameMatch(query, getName(candidate), sport) }))
    .filter(entry => entry.score >= 0)
    .sort((a, b) => b.score - a.score);

  if (scored.length === 0) return null;

  const best = scored[0];
  const alternatives = scored.slice(1, 4).map(entry => entry.candidate);
  const ambiguous = scored.length > 1 && best.score - scored[1].score <= 6;

  return {
    chosen: best.candidate,
    alternatives,
    ambiguous,
  };
}

async function fetchLeaguePlayersRaw(leagueInput: string, season?: string): Promise<any> {
  const league = resolveLeague(leagueInput);
  if (!league) return { error: `League "${leagueInput}" not found. Available: EPL, La_Liga, Bundesliga, Serie_A, Ligue_1` };

  const year = season || getCurrentSeason();
  const body = `league=${league.key}&season=${year}`;
  const raw = await understatFetch(`${UNDERSTAT}/main/getPlayersStats/`, `players:${league.key}:${year}`, TTL.PLAYERS, 'POST', body);
  if (!raw.success || !raw.players?.length) return { error: 'No player data available.' };

  return {
    league,
    season: year,
    players: raw.players,
  };
}

async function fetchLeagueMatchesRaw(leagueInput: string, season?: string): Promise<any> {
  const league = resolveLeague(leagueInput);
  if (!league) return { error: `League "${leagueInput}" not found. Available: EPL, La_Liga, Bundesliga, Serie_A, Ligue_1` };

  const year = season || getCurrentSeason();
  const url = `${UNDERSTAT}/getLeagueData/${league.key}/${year}`;
  const raw = await understatFetch(url, `league-dates:${league.key}:${year}`, TTL.LEAGUE);
  if (!Array.isArray(raw?.dates) || raw.dates.length === 0) {
    return { error: 'No league match data available.' };
  }

  return {
    league,
    season: year,
    dates: raw.dates,
  };
}

function seasonFromDate(dateInput?: string | null): string {
  if (!dateInput) return getCurrentSeason();
  const parsed = new Date(dateInput);
  if (Number.isNaN(parsed.getTime())) return getCurrentSeason();
  const month = parsed.getUTCMonth() + 1;
  const year = parsed.getUTCFullYear();
  return String(month >= 8 ? year : year - 1);
}

function extractMatchDate(match: Record<string, unknown>): string | null {
  const candidates = [
    match.date,
    match.datetime,
    match.kickoff,
    match.start_time,
  ];

  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.length >= 10) {
      return candidate.slice(0, 10);
    }
  }

  return null;
}

function extractMatchTeam(match: Record<string, unknown>, side: 'home' | 'away'): string | null {
  const sideKey = side === 'home' ? 'h' : 'a';
  const directCandidates = side === 'home'
    ? [match.home_team, match.homeTeam, match.home]
    : [match.away_team, match.awayTeam, match.away];

  for (const candidate of directCandidates) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
  }

  const nested = match[sideKey];
  if (nested && typeof nested === 'object') {
    const entry = nested as Record<string, unknown>;
    const nestedCandidates = [entry.title, entry.name, entry.team];
    for (const candidate of nestedCandidates) {
      if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
    }
  }

  return null;
}

function teamsLookEquivalent(expected: string, actual: string | null): boolean {
  if (!actual) return false;
  const score = scoreNameMatch(expected, actual);
  return score >= 70;
}

function extractMatchId(match: Record<string, unknown>): number | null {
  const candidates = [match.id, match.match_id, match.game_id];
  for (const candidate of candidates) {
    const parsed = Number(candidate);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

async function resolveMatchIdFromFixture(
  fixture: { league_id?: number | string | null; fixture_date?: string | null; home_team_name?: string | null; away_team_name?: string | null },
): Promise<{ matchId: number; league: string; season: string; matchedDate: string | null } | { error: string }> {
  const league = fixture.league_id != null ? resolveLeagueByApiFootballId(fixture.league_id) : null;
  if (!league) {
    return { error: 'This match is not in Understat coverage. Understat currently covers EPL, La Liga, Bundesliga, Serie A, and Ligue 1.' };
  }

  const seasonCandidates = [seasonFromDate(fixture.fixture_date), String(Number(seasonFromDate(fixture.fixture_date)) - 1)];

  for (const season of seasonCandidates) {
    const raw = await fetchLeagueMatchesRaw(league.key, season);
    if ('error' in raw) continue;

    const targetDate = fixture.fixture_date?.slice(0, 10) || null;
    const matches = raw.dates as Array<Record<string, unknown>>;
    for (const match of matches) {
      const matchId = extractMatchId(match);
      if (!matchId) continue;

      const matchDate = extractMatchDate(match);
      const homeTeam = extractMatchTeam(match, 'home');
      const awayTeam = extractMatchTeam(match, 'away');

      const dateMatches = !targetDate || !matchDate || targetDate === matchDate;
      if (!dateMatches) continue;
      if (!teamsLookEquivalent(fixture.home_team_name || '', homeTeam)) continue;
      if (!teamsLookEquivalent(fixture.away_team_name || '', awayTeam)) continue;

      return {
        matchId,
        league: league.name,
        season,
        matchedDate: matchDate,
      };
    }
  }

  return {
    error: `Couldn't map ${fixture.home_team_name || 'home team'} vs ${fixture.away_team_name || 'away team'} to an Understat match yet.`,
  };
}

// ============================================================
// League xG Table — team-level expected stats
// ============================================================

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchLeagueXG(leagueInput: string, season?: string): Promise<any> {
  const league = resolveLeague(leagueInput);
  if (!league) return { error: `League "${leagueInput}" not found. Available: EPL, La_Liga, Bundesliga, Serie_A, Ligue_1` };

  const year = season || getCurrentSeason();
  const url = `${UNDERSTAT}/getLeagueData/${league.key}/${year}`;
  const raw = await understatFetch(url, `league-xg:${league.key}:${year}`, TTL.LEAGUE);

  if (!raw.teams) return { error: 'No team data available.' };

  // Aggregate per-match data into season totals
  const teams = Object.values(raw.teams).map((team: unknown) => {
    const t = team as { id: string; title: string; history: Array<{
      xG: number; xGA: number; npxG: number; npxGA: number; scored: number; missed: number;
      xpts: number; pts: number; wins: number; draws: number; loses: number;
      ppda: { att: number; def: number }; deep: number; deep_allowed: number;
    }> };

    let xG = 0, xGA = 0, npxG = 0, npxGA = 0, goals = 0, goalsAgainst = 0;
    let xPTS = 0, pts = 0, wins = 0, draws = 0, losses = 0;
    let ppdaAtt = 0, ppdaDef = 0, deep = 0, deepAllowed = 0;

    for (const m of t.history) {
      xG += m.xG;
      xGA += m.xGA;
      npxG += m.npxG;
      npxGA += m.npxGA;
      goals += m.scored;
      goalsAgainst += m.missed;
      xPTS += m.xpts;
      pts += m.pts;
      wins += m.wins;
      draws += m.draws;
      losses += m.loses;
      ppdaAtt += m.ppda.att;
      ppdaDef += m.ppda.def;
      deep += m.deep;
      deepAllowed += m.deep_allowed;
    }

    const matches = t.history.length;
    const ppda = ppdaDef > 0 ? round2(ppdaAtt / ppdaDef) : 0;
    const ptsDiff = round1(pts - xPTS);

    return {
      team: t.title,
      matches,
      wins, draws, losses,
      goals, goalsAgainst,
      xG: round2(xG),
      xGA: round2(xGA),
      npxG: round2(npxG),
      npxGA: round2(npxGA),
      xGDiff: round2(xG - xGA),
      pts,
      xPTS: round1(xPTS),
      ptsDiff,
      ppda,
      deepCompletions: deep,
      deepAllowed,
      luckAnalysis: getTeamLuckAnalysis(ptsDiff, matches),
    };
  });

  // Sort by xPTS descending
  teams.sort((a: { xPTS: number }, b: { xPTS: number }) => b.xPTS - a.xPTS);

  return {
    league: league.name,
    season: year,
    teams,
  };
}

function getTeamLuckAnalysis(ptsDiff: number, matches: number): string {
  if (matches < 5) return 'Too early in the season for reliable regression analysis.';
  if (ptsDiff > 8) return 'Massively overperforming xPTS — strong regression candidate, results likely to worsen.';
  if (ptsDiff > 4) return 'Overperforming xPTS — some regression likely, winning close games at unsustainable rate.';
  if (ptsDiff > 2) return 'Slightly overperforming — minor positive luck, broadly sustainable.';
  if (ptsDiff < -8) return 'Massively underperforming xPTS — strong positive regression candidate, due for better results.';
  if (ptsDiff < -4) return 'Underperforming xPTS — expect improvement, underlying chance quality is better than results suggest.';
  if (ptsDiff < -2) return 'Slightly underperforming — minor negative luck, results should improve.';
  return 'Performing in line with expected stats — sustainable results.';
}

// ============================================================
// League Player xG Leaders
// ============================================================

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchLeaguePlayers(leagueInput: string, season?: string, sortBy?: string): Promise<any> {
  const raw = await fetchLeaguePlayersRaw(leagueInput, season);
  if ('error' in raw) return raw;

  const { league, season: year, players: rawPlayers } = raw;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const players = rawPlayers.map((p: any) => ({
    name: p.player_name,
    team: p.team_title,
    position: p.position,
    matches: parseInt(p.games) || 0,
    minutes: parseInt(p.time) || 0,
    goals: parseInt(p.goals) || 0,
    xG: round2(parseFloat(p.xG) || 0),
    xGDiff: round2((parseInt(p.goals) || 0) - (parseFloat(p.xG) || 0)),
    npGoals: parseInt(p.npg) || 0,
    npxG: round2(parseFloat(p.npxG) || 0),
    assists: parseInt(p.assists) || 0,
    xA: round2(parseFloat(p.xA) || 0),
    xADiff: round2((parseInt(p.assists) || 0) - (parseFloat(p.xA) || 0)),
    shots: parseInt(p.shots) || 0,
    keyPasses: parseInt(p.key_passes) || 0,
    xGChain: round2(parseFloat(p.xGChain) || 0),
    xGBuildup: round2(parseFloat(p.xGBuildup) || 0),
  }));

  // Sort by requested stat
  const sortKey = sortBy === 'xA' ? 'xA' : sortBy === 'npxG' ? 'npxG' : 'xG';
  players.sort((a: Record<string, number>, b: Record<string, number>) => b[sortKey] - a[sortKey]);

  return {
    league: league.name,
    season: year,
    sortedBy: sortKey,
    players: players.slice(0, 30),
  };
}

// ============================================================
// Player xG — individual player analysis
// ============================================================

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchPlayerXG(playerName: string, leagueInput?: string, season?: string): Promise<any> {
  let candidates: any[] = [];
  let resolutionMethod: 'league_player_pool' | 'global_search' = 'global_search';
  const requestedSeason = season || getCurrentSeason();

  if (leagueInput) {
    const leaguePool = await fetchLeaguePlayersRaw(leagueInput, requestedSeason);
    if (!('error' in leaguePool)) {
      candidates = (leaguePool.players || []).filter((player: { player_name?: string }) =>
        scorePlayerNameMatch(playerName, player.player_name || '', 'soccer') >= 70,
      );
      resolutionMethod = 'league_player_pool';
    }
  }

  if (candidates.length === 0) {
    const searchVariants = buildPlayerQueryVariants(playerName, 'soccer').slice(0, 3);
    const searchResults = await Promise.all(
      searchVariants.map(async variant => {
        const searchUrl = `${UNDERSTAT}/main/getPlayersName/${encodeURIComponent(variant)}`;
        return understatFetch(searchUrl, `search:${variant.toLowerCase()}`, TTL.SEARCH);
      }),
    );

    candidates = searchResults
      .flatMap(result => result.response?.success && Array.isArray(result.response.players)
        ? result.response.players
        : [])
      .filter((player, index, all) => all.findIndex(candidate => String(candidate.id) === String(player.id)) === index);

    if (candidates.length === 0) {
      return { error: `No player found matching "${playerName}" on Understat.` };
    }
    resolutionMethod = 'global_search';
  }

  const resolved = pickBestCandidate(
    playerName,
    candidates,
    candidate => candidate.player_name || candidate.player || '',
    'soccer',
  );
  if (!resolved) {
    return { error: `No player found matching "${playerName}" on Understat.` };
  }

  const player = resolved.chosen;

  // Step 2: Get their match-by-match data
  const dataUrl = `${UNDERSTAT}/getPlayerData/${player.id}`;
  const raw = await understatFetch(dataUrl, `player:${player.id}`, TTL.PLAYER);

  if (!raw.matches?.length) {
    return {
      player: { id: player.id, name: player.player, team: player.team },
      error: 'No match data available for this player.',
    };
  }

  // Filter to requested season
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const seasonMatches = raw.matches.filter((m: any) => m.season === requestedSeason);
  const availableSeasons = Array.from(new Set(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    raw.matches.map((match: any) => String(match.season || '')).filter(Boolean),
  )).sort();

  if (!seasonMatches.length) {
    return {
      player: {
        id: player.id,
        name: player.player_name || player.player,
        team: player.team_title || player.team,
      },
      season: requestedSeason,
      availableSeasons,
      error: `No Understat league match data found for ${player.player_name || player.player} in ${requestedSeason}.${availableSeasons.length ? ` Available seasons: ${availableSeasons.join(', ')}.` : ''}`,
    };
  }

  // Aggregate season stats
  let goals = 0, xG = 0, npGoals = 0, npxG = 0;
  let assists = 0, xA = 0, shots = 0, keyPasses = 0, minutes = 0;
  let xGChain = 0, xGBuildup = 0;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const m of seasonMatches) {
    goals += parseInt(m.goals) || 0;
    xG += parseFloat(m.xG) || 0;
    npGoals += parseInt(m.npg) || 0;
    npxG += parseFloat(m.npxG) || 0;
    assists += parseInt(m.assists) || 0;
    xA += parseFloat(m.xA) || 0;
    shots += parseInt(m.shots) || 0;
    keyPasses += parseInt(m.key_passes) || 0;
    minutes += parseInt(m.time) || 0;
    xGChain += parseFloat(m.xGChain) || 0;
    xGBuildup += parseFloat(m.xGBuildup) || 0;
  }

  const teamCounts = new Map<string, number>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const match of seasonMatches as any[]) {
    const inferredTeam = match.h_a === 'h' ? match.h_team : match.a_team;
    if (typeof inferredTeam !== 'string' || !inferredTeam.trim()) continue;
    teamCounts.set(inferredTeam, (teamCounts.get(inferredTeam) || 0) + 1);
  }
  const seasonTeam = Array.from(teamCounts.entries())
    .sort((a, b) => b[1] - a[1])[0]?.[0]
    || player.team_title
    || player.team
    || null;

  const xGDiff = round2(goals - xG);
  const xADiff = round2(assists - xA);

  // Recent match log (last 10)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const recentMatches = seasonMatches.slice(0, 10).map((m: any) => ({
    date: m.date,
    opponent: m.h_a === 'h' ? m.a_team : m.h_team,
    venue: m.h_a === 'h' ? 'H' : 'A',
    result: `${m.h_goals}-${m.a_goals}`,
    minutes: parseInt(m.time) || 0,
    goals: parseInt(m.goals) || 0,
    xG: round2(parseFloat(m.xG) || 0),
    assists: parseInt(m.assists) || 0,
    xA: round2(parseFloat(m.xA) || 0),
    shots: parseInt(m.shots) || 0,
  }));

  return {
    player: {
      id: player.id,
      name: player.player_name || player.player,
      team: seasonTeam,
      position: raw.player?.favorite_position || null,
    },
    resolution: {
      method: resolutionMethod,
      ambiguous: resolved.ambiguous,
      warning: resolved.ambiguous
        ? `Resolved "${playerName}" to ${player.player_name || player.player} (${player.team_title || player.team}). Double-check alternatives if you meant someone else.`
        : undefined,
    },
    season: requestedSeason,
    matches: seasonMatches.length,
    minutes,
    seasonStats: {
      goals, xG: round2(xG), xGDiff,
      npGoals, npxG: round2(npxG), npxGDiff: round2(npGoals - npxG),
      assists, xA: round2(xA), xADiff,
      shots, keyPasses,
      xGPerShot: shots > 0 ? round3(xG / shots) : 0,
      xGPer90: minutes > 0 ? round2((xG / minutes) * 90) : 0,
      xAPer90: minutes > 0 ? round2((xA / minutes) * 90) : 0,
      xGChain: round2(xGChain),
      xGBuildup: round2(xGBuildup),
    },
    luckAnalysis: getPlayerLuckAnalysis(goals, xG, assists, xA),
    recentMatches,
    alternatives: resolved.alternatives.length > 0
      ? resolved.alternatives.map((p: { id: string; player?: string; player_name?: string; team?: string; team_title?: string }) => ({
        id: p.id,
        name: p.player_name || p.player,
        team: p.team_title || p.team,
      }))
      : undefined,
  };
}

function getPlayerLuckAnalysis(goals: number, xG: number, assists: number, xA: number): string {
  const goalDiff = goals - xG;
  const assistDiff = assists - xA;

  const parts: string[] = [];

  if (goalDiff < -3) parts.push(`${Math.abs(round1(goalDiff))} fewer goals than xG — massively underperforming, strong positive regression candidate`);
  else if (goalDiff < -1.5) parts.push(`underperforming xG by ${Math.abs(round1(goalDiff))} goals — finishing luck should improve`);
  else if (goalDiff > 3) parts.push(`${round1(goalDiff)} more goals than xG — massively overperforming, finishing at unsustainable rate`);
  else if (goalDiff > 1.5) parts.push(`overperforming xG by ${round1(goalDiff)} goals — some regression in finishing likely`);
  else parts.push('goals in line with xG — sustainable finishing');

  if (assistDiff < -2) parts.push(`underperforming xA by ${Math.abs(round1(assistDiff))} — teammates not converting his chances`);
  else if (assistDiff > 2) parts.push(`overperforming xA by ${round1(assistDiff)} — teammates finishing above expectation`);

  return parts.join('. ') + '.';
}

// ============================================================
// Match xG — shot-level data with coordinates
// ============================================================

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchMatchXG(matchId: number): Promise<any> {
  const url = `${UNDERSTAT}/getMatchData/${matchId}`;
  const raw = await understatFetch(url, `match:${matchId}`, TTL.MATCH);

  if (!raw.rosters) return { error: `No match data found for match ${matchId}.` };

  // Build team rosters with xG
  const buildTeam = (roster: Record<string, {
    player: string; player_id: string; position: string;
    goals: string; xG: string; assists: string; xA: string;
    shots: string; key_passes: string; time: string;
    xGChain: string; xGBuildup: string;
  }>) => {
    const players = Object.values(roster).map(p => ({
      name: p.player,
      position: p.position,
      minutes: parseInt(p.time) || 0,
      goals: parseInt(p.goals) || 0,
      xG: round3(parseFloat(p.xG) || 0),
      assists: parseInt(p.assists) || 0,
      xA: round3(parseFloat(p.xA) || 0),
      shots: parseInt(p.shots) || 0,
      keyPasses: parseInt(p.key_passes) || 0,
    }));

    const totalXG = players.reduce((s, p) => s + p.xG, 0);
    const totalGoals = players.reduce((s, p) => s + p.goals, 0);

    return { players, totalXG: round2(totalXG), totalGoals };
  };

  const home = buildTeam(raw.rosters.h || {});
  const away = buildTeam(raw.rosters.a || {});

  // Determine if result was deserved
  const xGDiff = home.totalXG - away.totalXG;
  const goalDiff = home.totalGoals - away.totalGoals;
  let verdict: string;

  if (Math.sign(xGDiff) === Math.sign(goalDiff) || (xGDiff === 0 && goalDiff === 0)) {
    verdict = 'Result broadly in line with xG — deserved outcome.';
  } else if (goalDiff > 0 && xGDiff < -0.5) {
    verdict = `Home win despite lower xG (${round2(home.totalXG)} vs ${round2(away.totalXG)}) — lucky result, away team created more quality chances.`;
  } else if (goalDiff < 0 && xGDiff > 0.5) {
    verdict = `Away win despite lower xG (${round2(away.totalXG)} vs ${round2(home.totalXG)}) — lucky result, home team created more quality chances.`;
  } else {
    verdict = 'Marginal xG difference — result could have gone either way.';
  }

  return {
    matchId,
    home: { ...home, xGVerdict: home.totalGoals > home.totalXG ? 'clinical' : home.totalGoals < home.totalXG ? 'wasteful' : 'expected' },
    away: { ...away, xGVerdict: away.totalGoals > away.totalXG ? 'clinical' : away.totalGoals < away.totalXG ? 'wasteful' : 'expected' },
    verdict,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchMatchXGByFixture(fixture: { league_id?: number | string | null; fixture_date?: string | null; home_team_name?: string | null; away_team_name?: string | null }): Promise<any> {
  const resolved = await resolveMatchIdFromFixture(fixture);
  if ('error' in resolved) return resolved;

  const result = await fetchMatchXG(resolved.matchId);
  if ('error' in result) return result;

  return {
    ...result,
    resolution: {
      matchedBy: 'fixture',
      matchId: resolved.matchId,
      league: resolved.league,
      season: resolved.season,
      matchedDate: resolved.matchedDate,
    },
  };
}

// ============================================================
// Helpers
// ============================================================

function getCurrentSeason(): string {
  const now = new Date();
  const month = now.getMonth() + 1;
  const year = now.getFullYear();
  // European soccer seasons span Aug-May. If before August, it's last year's season start.
  return String(month >= 8 ? year : year - 1);
}

function round1(n: number): number { return Math.round(n * 10) / 10; }
function round2(n: number): number { return Math.round(n * 100) / 100; }
function round3(n: number): number { return Math.round(n * 1000) / 1000; }
