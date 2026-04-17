// MLB Stats API Client
// Public API — no auth required
// Base: https://statsapi.mlb.com/api/v1 (v1.1 for live feed)
//
// Primary data source for all MLB tools.
// Supabase cache tables serve as fallback only.

import { ResponseCache } from './cache';
import { buildPlayerQueryVariants, scorePlayerNameMatch } from './comparison-targets';

const MLB_API = 'https://statsapi.mlb.com/api/v1';
const MLB_API_LIVE = 'https://statsapi.mlb.com/api/v1.1';

// Dedicated cache for MLB Stats API responses
const mlbCache = new ResponseCache(200, 5 * 60 * 1000);

// Cache TTLs (ms)
const TTL = {
  SCHEDULE_LIVE: 30_000,       // 30s when games are live
  SCHEDULE_IDLE: 5 * 60_000,   // 5min when no live games
  BOXSCORE_LIVE: 60_000,       // 1min during game
  BOXSCORE_FINAL: 60 * 60_000, // 1hr after final
  LIVE_FEED: 30_000,           // 30s
  STANDINGS: 30 * 60_000,      // 30min
  PLAYER_STATS: 15 * 60_000,   // 15min
  PLAYER_SEARCH: 60 * 60_000,  // 1hr
  ROSTER: 60 * 60_000,         // 1hr
  LEADERS: 30 * 60_000,        // 30min
} as const;

// ============================================================
// MLB Teams — static map (30 teams, rarely changes)
// ============================================================

interface MLBTeamInfo {
  id: number;
  name: string;
  abbreviation: string;
  teamName: string; // short name (e.g. "Yankees")
  division: string;
  league: string;
  aliases?: string[];
}

export const MLB_TEAMS: MLBTeamInfo[] = [
  // AL East
  { id: 110, name: 'Baltimore Orioles', abbreviation: 'BAL', teamName: 'Orioles', division: 'AL East', league: 'AL' },
  { id: 111, name: 'Boston Red Sox', abbreviation: 'BOS', teamName: 'Red Sox', division: 'AL East', league: 'AL' },
  { id: 147, name: 'New York Yankees', abbreviation: 'NYY', teamName: 'Yankees', division: 'AL East', league: 'AL' },
  { id: 139, name: 'Tampa Bay Rays', abbreviation: 'TB', teamName: 'Rays', division: 'AL East', league: 'AL' },
  { id: 141, name: 'Toronto Blue Jays', abbreviation: 'TOR', teamName: 'Blue Jays', division: 'AL East', league: 'AL' },
  // AL Central
  { id: 145, name: 'Chicago White Sox', abbreviation: 'CWS', teamName: 'White Sox', division: 'AL Central', league: 'AL' },
  { id: 114, name: 'Cleveland Guardians', abbreviation: 'CLE', teamName: 'Guardians', division: 'AL Central', league: 'AL' },
  { id: 116, name: 'Detroit Tigers', abbreviation: 'DET', teamName: 'Tigers', division: 'AL Central', league: 'AL' },
  { id: 118, name: 'Kansas City Royals', abbreviation: 'KC', teamName: 'Royals', division: 'AL Central', league: 'AL' },
  { id: 142, name: 'Minnesota Twins', abbreviation: 'MIN', teamName: 'Twins', division: 'AL Central', league: 'AL' },
  // AL West
  { id: 117, name: 'Houston Astros', abbreviation: 'HOU', teamName: 'Astros', division: 'AL West', league: 'AL' },
  { id: 108, name: 'Los Angeles Angels', abbreviation: 'LAA', teamName: 'Angels', division: 'AL West', league: 'AL' },
  { id: 133, name: 'Athletics', abbreviation: 'OAK', teamName: 'Athletics', division: 'AL West', league: 'AL', aliases: ["A's", 'As', 'Oakland Athletics'] },
  { id: 136, name: 'Seattle Mariners', abbreviation: 'SEA', teamName: 'Mariners', division: 'AL West', league: 'AL' },
  { id: 140, name: 'Texas Rangers', abbreviation: 'TEX', teamName: 'Rangers', division: 'AL West', league: 'AL' },
  // NL East
  { id: 144, name: 'Atlanta Braves', abbreviation: 'ATL', teamName: 'Braves', division: 'NL East', league: 'NL' },
  { id: 146, name: 'Miami Marlins', abbreviation: 'MIA', teamName: 'Marlins', division: 'NL East', league: 'NL' },
  { id: 121, name: 'New York Mets', abbreviation: 'NYM', teamName: 'Mets', division: 'NL East', league: 'NL' },
  { id: 143, name: 'Philadelphia Phillies', abbreviation: 'PHI', teamName: 'Phillies', division: 'NL East', league: 'NL' },
  { id: 120, name: 'Washington Nationals', abbreviation: 'WSH', teamName: 'Nationals', division: 'NL East', league: 'NL' },
  // NL Central
  { id: 112, name: 'Chicago Cubs', abbreviation: 'CHC', teamName: 'Cubs', division: 'NL Central', league: 'NL' },
  { id: 113, name: 'Cincinnati Reds', abbreviation: 'CIN', teamName: 'Reds', division: 'NL Central', league: 'NL' },
  { id: 158, name: 'Milwaukee Brewers', abbreviation: 'MIL', teamName: 'Brewers', division: 'NL Central', league: 'NL' },
  { id: 134, name: 'Pittsburgh Pirates', abbreviation: 'PIT', teamName: 'Pirates', division: 'NL Central', league: 'NL' },
  { id: 138, name: 'St. Louis Cardinals', abbreviation: 'STL', teamName: 'Cardinals', division: 'NL Central', league: 'NL' },
  // NL West
  { id: 109, name: 'Arizona Diamondbacks', abbreviation: 'ARI', teamName: 'Diamondbacks', division: 'NL West', league: 'NL' },
  { id: 115, name: 'Colorado Rockies', abbreviation: 'COL', teamName: 'Rockies', division: 'NL West', league: 'NL' },
  { id: 119, name: 'Los Angeles Dodgers', abbreviation: 'LAD', teamName: 'Dodgers', division: 'NL West', league: 'NL' },
  { id: 135, name: 'San Diego Padres', abbreviation: 'SD', teamName: 'Padres', division: 'NL West', league: 'NL' },
  { id: 137, name: 'San Francisco Giants', abbreviation: 'SF', teamName: 'Giants', division: 'NL West', league: 'NL' },
];

// ============================================================
// Team resolution — fuzzy match by name, abbreviation, or ID
// ============================================================

export function findMLBTeam(query: string): MLBTeamInfo | null {
  if (!query) return null;
  const q = query.trim().toLowerCase();

  // Try exact ID match
  const numId = parseInt(q, 10);
  if (!isNaN(numId)) {
    return MLB_TEAMS.find(t => t.id === numId) || null;
  }

  // Exact abbreviation match
  const byAbbrev = MLB_TEAMS.find(t => t.abbreviation.toLowerCase() === q);
  if (byAbbrev) return byAbbrev;

  // Exact team name match (short name like "Yankees")
  const byShort = MLB_TEAMS.find(t => t.teamName.toLowerCase() === q);
  if (byShort) return byShort;

  // Full name match
  const byFull = MLB_TEAMS.find(t => t.name.toLowerCase() === q);
  if (byFull) return byFull;

  // Partial match (contains)
  const byPartial = MLB_TEAMS.find(t =>
    t.name.toLowerCase().includes(q) ||
    t.teamName.toLowerCase().includes(q) ||
    (t.aliases || []).some(alias => alias.toLowerCase().includes(q) || q.includes(alias.toLowerCase())),
  );
  return byPartial || null;
}

// ============================================================
// Internal fetch helper
// ============================================================

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function mlbFetch(url: string, cacheKey: string, ttl: number): Promise<any> {
  const cached = mlbCache.get(cacheKey);
  if (cached) return cached;

  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(10_000),
  });

  if (!res.ok) {
    throw new Error(`MLB API ${res.status}: ${res.statusText}`);
  }

  const data = await res.json();
  mlbCache.set(cacheKey, data, ttl);
  return data;
}

// ============================================================
// Schedule — today's games with scores, pitchers, linescore
// ============================================================

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchMLBSchedule(date?: string): Promise<any> {
  const gameDate = date || todayET();
  const url = `${MLB_API}/schedule?date=${gameDate}&sportId=1&hydrate=probablePitcher,linescore,team`;
  const raw = await mlbFetch(url, `schedule:${gameDate}`, TTL.SCHEDULE_IDLE);

  if (!raw.dates?.length) return { games: [], date: gameDate };

  const games = raw.dates[0].games.map(cleanGame);

  // If any games are live, re-cache with shorter TTL
  const hasLive = games.some((g: { status: string }) => g.status === 'Live' || g.status === 'In Progress');
  if (hasLive) {
    mlbCache.set(`schedule:${gameDate}`, raw, TTL.SCHEDULE_LIVE);
  }

  return { games, date: gameDate, totalGames: games.length };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function cleanGame(g: any) {
  const away = g.teams?.away;
  const home = g.teams?.home;

  return {
    gamePk: g.gamePk,
    status: g.status?.abstractGameState || g.status?.detailedState || 'Unknown',
    detailedState: g.status?.detailedState,
    startTime: g.gameDate,
    dayNight: g.dayNight,
    venue: g.venue?.name,
    away: {
      name: away?.team?.name,
      abbreviation: away?.team?.abbreviation,
      score: away?.score ?? null,
      wins: away?.leagueRecord?.wins,
      losses: away?.leagueRecord?.losses,
      probablePitcher: away?.probablePitcher
        ? { name: away.probablePitcher.fullName, id: away.probablePitcher.id }
        : null,
    },
    home: {
      name: home?.team?.name,
      abbreviation: home?.team?.abbreviation,
      score: home?.score ?? null,
      wins: home?.leagueRecord?.wins,
      losses: home?.leagueRecord?.losses,
      probablePitcher: home?.probablePitcher
        ? { name: home.probablePitcher.fullName, id: home.probablePitcher.id }
        : null,
    },
    linescore: g.linescore ? {
      currentInning: g.linescore.currentInning,
      inningState: g.linescore.inningState,
      innings: g.linescore.innings?.map((inn: { num: number; home: { runs?: number }; away: { runs?: number } }) => ({
        inning: inn.num,
        away: inn.away?.runs ?? null,
        home: inn.home?.runs ?? null,
      })),
      balls: g.linescore.balls,
      strikes: g.linescore.strikes,
      outs: g.linescore.outs,
    } : null,
  };
}

// ============================================================
// Boxscore — per-player batting and pitching lines
// ============================================================

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchMLBBoxscore(gamePk: number): Promise<any> {
  const url = `${MLB_API}/game/${gamePk}/boxscore`;
  const raw = await mlbFetch(url, `boxscore:${gamePk}`, TTL.BOXSCORE_LIVE);

  return {
    gamePk,
    away: cleanBoxscoreTeam(raw.teams?.away),
    home: cleanBoxscoreTeam(raw.teams?.home),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function cleanBoxscoreTeam(team: any) {
  if (!team) return null;

  const batters = (team.batters || [])
    .map((id: number) => {
      const p = team.players?.[`ID${id}`];
      if (!p) return null;
      const s = p.stats?.batting;
      if (!s) return null;
      return {
        name: p.person?.fullName,
        position: p.position?.abbreviation,
        battingOrder: p.battingOrder,
        stats: {
          ab: s.atBats, r: s.runs, h: s.hits, rbi: s.rbi,
          bb: s.baseOnBalls, k: s.strikeOuts, hr: s.homeRuns,
          avg: s.avg, obp: s.obp, slg: s.slg, ops: s.ops,
        },
      };
    })
    .filter(Boolean);

  const pitchers = (team.pitchers || [])
    .map((id: number) => {
      const p = team.players?.[`ID${id}`];
      if (!p) return null;
      const s = p.stats?.pitching;
      if (!s) return null;
      return {
        name: p.person?.fullName,
        stats: {
          ip: s.inningsPitched, h: s.hits, r: s.runs, er: s.earnedRuns,
          bb: s.baseOnBalls, k: s.strikeOuts, hr: s.homeRuns,
          pitches: s.numberOfPitches, strikes: s.strikes,
          era: s.era, win: s.wins > 0, loss: s.losses > 0, save: s.saves > 0,
        },
      };
    })
    .filter(Boolean);

  return {
    team: team.team?.name,
    batters,
    pitchers,
    teamStats: {
      batting: team.teamStats?.batting,
      pitching: team.teamStats?.pitching,
    },
  };
}

// ============================================================
// Live Feed — pitch-by-pitch, current at-bat
// ============================================================

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchMLBLiveFeed(gamePk: number): Promise<any> {
  const url = `${MLB_API_LIVE}/game/${gamePk}/feed/live`;
  const raw = await mlbFetch(url, `live:${gamePk}`, TTL.LIVE_FEED);

  const plays = raw.liveData?.plays;
  const currentPlay = plays?.currentPlay;
  const linescore = raw.liveData?.linescore;

  return {
    gamePk,
    status: raw.gameData?.status?.abstractGameState,
    detailedState: raw.gameData?.status?.detailedState,
    away: raw.gameData?.teams?.away?.name,
    home: raw.gameData?.teams?.home?.name,
    currentInning: linescore?.currentInning,
    inningState: linescore?.inningState,
    outs: linescore?.outs,
    balls: linescore?.balls,
    strikes: linescore?.strikes,
    currentPlay: currentPlay ? {
      batter: currentPlay.matchup?.batter?.fullName,
      pitcher: currentPlay.matchup?.pitcher?.fullName,
      count: { balls: currentPlay.count?.balls, strikes: currentPlay.count?.strikes, outs: currentPlay.count?.outs },
      description: currentPlay.result?.description,
      event: currentPlay.result?.event,
      pitches: currentPlay.playEvents
        ?.filter((e: { isPitch: boolean }) => e.isPitch)
        .map((p: { pitchData?: { startSpeed?: number }; details?: { type?: { description?: string }; call?: { description?: string } }; index: number }) => ({
          number: p.index + 1,
          type: p.details?.type?.description,
          speed: p.pitchData?.startSpeed,
          call: p.details?.call?.description,
        })),
    } : null,
    recentPlays: plays?.allPlays?.slice(-5).map((p: { result?: { description?: string; event?: string; rbi?: number }; about?: { halfInning?: string; inning?: number } }) => ({
      inning: `${p.about?.halfInning === 'top' ? 'T' : 'B'}${p.about?.inning}`,
      event: p.result?.event,
      description: p.result?.description,
      rbi: p.result?.rbi,
    })),
    score: {
      away: linescore?.teams?.away?.runs,
      home: linescore?.teams?.home?.runs,
    },
  };
}

// ============================================================
// Standings — division standings with records, streaks
// ============================================================

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchMLBStandings(season?: number): Promise<any> {
  const year = season || new Date().getFullYear();
  const url = `${MLB_API}/standings?leagueId=103,104&season=${year}&hydrate=team`;
  const raw = await mlbFetch(url, `standings:${year}`, TTL.STANDINGS);

  if (!raw.records?.length) return { error: 'No standings data available.' };

  const divisions = raw.records.map((div: {
    division?: { name?: string };
    teamRecords?: Array<{
      team?: { id?: number; name?: string; abbreviation?: string };
      wins?: number;
      losses?: number;
      winningPercentage?: string;
      gamesBack?: string;
      wildCardGamesBack?: string;
      runsScored?: number;
      runsAllowed?: number;
      runDifferential?: number;
      streak?: { streakCode?: string };
      divisionRank?: string;
      records?: { splitRecords?: Array<{ type?: string; wins?: number; losses?: number }> };
    }>;
  }) => ({
    division: div.division?.name,
    teams: div.teamRecords?.map(t => {
      const last10 = t.records?.splitRecords?.find(
        (r: { type?: string }) => r.type === 'lastTen',
      );
      return {
        id: t.team?.id,
        name: t.team?.name,
        abbreviation: t.team?.abbreviation,
        wins: t.wins,
        losses: t.losses,
        pct: t.winningPercentage,
        gb: t.gamesBack,
        wcGb: t.wildCardGamesBack,
        runsScored: t.runsScored,
        runsAllowed: t.runsAllowed,
        runDiff: t.runDifferential,
        streak: t.streak?.streakCode,
        rank: t.divisionRank,
        last10: last10 ? `${last10.wins}-${last10.losses}` : null,
      };
    }),
  }));

  return { season: year, divisions };
}

// ============================================================
// Player Stats — season batting/pitching for a specific player
// ============================================================

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchMLBPlayerStats(playerId: number, group: 'hitting' | 'pitching', season?: number): Promise<any> {
  const year = season || new Date().getFullYear();
  const url = `${MLB_API}/people/${playerId}/stats?stats=season&season=${year}&group=${group}`;
  const raw = await mlbFetch(url, `player-stats:${playerId}:${group}:${year}`, TTL.PLAYER_STATS);

  const stats = raw.stats?.[0]?.splits?.[0]?.stat;
  const team = raw.stats?.[0]?.splits?.[0]?.team;

  if (!stats) return { error: `No ${group} stats found for player ${playerId} in ${year}.` };

  return {
    playerId,
    season: year,
    group,
    team: team?.name,
    stats,
  };
}

// ============================================================
// Player Search — find players by name
// ============================================================

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchMLBPlayerSearch(name: string): Promise<any> {
  const url = `${MLB_API}/people/search?names=${encodeURIComponent(name)}&sportId=1`;
  const raw = await mlbFetch(url, `player-search:${name.toLowerCase()}`, TTL.PLAYER_SEARCH);

  if (!raw.people?.length) return { error: `No MLB players found matching "${name}".` };

  return raw.people.slice(0, 5).map((p: {
    id: number; fullName: string; primaryPosition?: { abbreviation?: string };
    currentTeam?: { name?: string }; batSide?: { code?: string }; pitchHand?: { code?: string };
    currentAge?: number; active?: boolean; mlbDebutDate?: string;
  }) => ({
    id: p.id,
    name: p.fullName,
    position: p.primaryPosition?.abbreviation,
    team: p.currentTeam?.name,
    bats: p.batSide?.code,
    throws: p.pitchHand?.code,
    age: p.currentAge,
    active: p.active,
    debutDate: p.mlbDebutDate,
  }));
}

// ============================================================
// Roster — active roster for a team
// ============================================================

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchMLBRoster(teamId: number): Promise<any> {
  const year = new Date().getFullYear();
  const url = `${MLB_API}/teams/${teamId}/roster?rosterType=active&season=${year}`;
  const raw = await mlbFetch(url, `roster:${teamId}:${year}`, TTL.ROSTER);

  const team = MLB_TEAMS.find(t => t.id === teamId);

  return {
    team: team?.name || `Team ${teamId}`,
    abbreviation: team?.abbreviation,
    rosterType: 'active',
    players: (raw.roster || []).map((p: {
      person?: { id?: number; fullName?: string };
      jerseyNumber?: string;
      position?: { abbreviation?: string; name?: string };
      status?: { description?: string };
    }) => ({
      id: p.person?.id,
      name: p.person?.fullName,
      number: p.jerseyNumber,
      position: p.position?.abbreviation,
      positionName: p.position?.name,
      status: p.status?.description,
    })),
  };
}

// ============================================================
// Stat Leaders — league-wide stat leaders
// ============================================================

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchMLBLeaders(categories: string[], season?: number): Promise<any> {
  const year = season || new Date().getFullYear();
  const cats = categories.join(',');
  const url = `${MLB_API}/stats/leaders?leaderCategories=${cats}&season=${year}&sportId=1&limit=10`;
  const raw = await mlbFetch(url, `leaders:${cats}:${year}`, TTL.LEADERS);

  if (!raw.leagueLeaders?.length) return { error: 'No leader data available.' };

  return raw.leagueLeaders.map((cat: {
    leaderCategory?: string;
    leaders?: Array<{
      rank?: number; value?: string;
      person?: { id?: number; fullName?: string };
      team?: { name?: string };
    }>;
  }) => ({
    category: cat.leaderCategory,
    leaders: cat.leaders?.slice(0, 10).map(l => ({
      rank: l.rank,
      name: l.person?.fullName,
      team: l.team?.name,
      value: l.value,
    })),
  }));
}

// ============================================================
// Combined player lookup: search + stats in one call
// ============================================================

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchMLBPlayerWithStats(
  playerName: string,
  group: 'hitting' | 'pitching' = 'hitting',
  season?: number,
): Promise<any> {
  // Step 1: Search for the player
  const searchVariants = buildPlayerQueryVariants(playerName, 'mlb').slice(0, 3);
  const searchResults = await Promise.all(
    searchVariants.map(variant =>
      fetchMLBPlayerSearch(variant).catch(() => ({ error: `Search failed for ${variant}` })),
    ),
  );

  const candidates = searchResults
    .flatMap(result => Array.isArray(result) ? result : [])
    .filter((player, index, all) => all.findIndex(candidate => candidate.id === player.id) === index);
  if (candidates.length === 0) return { error: `No MLB player found matching "${playerName}".` };

  const scored = candidates
    .map(player => ({ player, score: scoreMLBPlayerMatch(playerName, player) }))
    .sort((a, b) => b.score - a.score);

  const alternatives = scored.slice(1, 4).map(entry => entry.player);
  const attemptedErrors: string[] = [];
  const requestedSeason = season || new Date().getFullYear();

  for (const entry of scored) {
    const stats = await fetchMLBPlayerStats(entry.player.id, group, requestedSeason);
    if (!stats.error) {
      return {
        player: entry.player,
        seasonStats: stats,
        ...(entry.score < 120 || alternatives.length > 0
          ? {
              warning: `Matched "${playerName}" to ${entry.player.name}${alternatives.length > 0 ? ' from multiple candidates' : ''}.`,
              alternatives,
            }
          : {}),
      };
    }
    attemptedErrors.push(`${entry.player.name}: ${stats.error}`);
  }

  return {
    player: scored[0].player,
    seasonStats: null,
    warning: `Found player matches for "${playerName}", but no ${group} season stats were available for ${requestedSeason} among the top candidates.`,
    alternatives,
    attemptedErrors,
  };
}

// ============================================================
// Helpers
// ============================================================

function todayET(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
}

function normalizePlayerName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function scoreMLBPlayerMatch(
  query: string,
  player: { name?: string; active?: boolean; team?: string | null },
): number {
  const normalizedName = normalizePlayerName(player.name || '');
  if (!normalizedName) return 0;

  let score = scorePlayerNameMatch(query, player.name || '', 'mlb');
  if (player.active) score += 10;
  if (player.team) score += 3;
  return score;
}
