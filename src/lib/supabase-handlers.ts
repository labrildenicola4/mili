// Built-in Supabase tool handlers for Mili
// Queries cron-populated tables: espn_games_cache, standings_cache, player_cache
// Fetches live odds from Polymarket API
// Includes analytics engines: situational splits, Elo ratings, trend detection
//
// Usage in host app:
//   import { createSupabaseHandlers } from '@ball-knowledge/mili';
//   import { registerToolHandlers } from '@ball-knowledge/mili';
//
//   const supabase = createClient(url, serviceKey);
//   registerToolHandlers(createSupabaseHandlers(supabase));

import { getSituationalSplits, getEloRatings, predictMatchup, detectTrends } from './analytics';
import { getSeasonWindow } from './season';
import { checkGlobalBudget } from './security';
import { oddsCache, toolResultCache, buildOddsCacheKey, getTTLForTool } from './cache';
import { generateDayBriefings, generateSingleBriefing } from './briefings';
import { getPredictionRecord, logPrediction, gradePredictions } from './predictions';
import { getAggregatedOddsForDay } from './odds-aggregator';
import { generateDailyDigest, getMultiSportDigest } from './daily-digest';
import { compareTeams, simulateSeason } from './comparison';
import { convinceMe } from './convince-me';
import {
  getMarchMadnessBracket, getMarchMadnessUpsets, getCinderellaTracker,
  getMarchMadnessPredictions, getMarchMadnessRecap, getMarchMadnessStats,
} from './march-madness';
import { buildTournamentProfiles, getTeamTournamentProfile, simulateBracket } from './tournament-profile';
import {
  fetchMLBSchedule, fetchMLBBoxscore, fetchMLBLiveFeed, fetchMLBStandings,
  fetchMLBPlayerWithStats, fetchMLBLeaders, fetchMLBRoster,
  findMLBTeam,
} from './mlb-stats-api';
import { simulateMLBGameFromStats } from './metrics/mlb';
import {
  fetchStatcastLeaders, fetchPlayerExpectedStats, fetchPlayerPercentiles,
  fetchSprintSpeed, fetchPlayerSprintSpeed, fetchPitchArsenal,
} from './statcast';
import { logValueEdge, gradeValueEdges, getValueRecord } from './value/scanner';
import { extractComparisonTarget, normalizeSeasonInput, buildPlayerSearchTerms } from './comparison-targets';
import { fetchNBAPlayerSeason, fetchNBAPlayerShotProfile, getNBAStatLeaders } from './nba-player-stats';
import { fetchLeagueXG, fetchLeaguePlayers, fetchPlayerXG, fetchMatchXG, fetchMatchXGByFixture } from './understat';
import { getTeamDashboard } from './team-dashboard';
import {
  normalizeSoccerFixtureRecord,
  normalizeSoccerFixtureRecords,
  soccerCompetitionCode,
  soccerCompetitionIdFromCode,
} from './soccer-support';
import { getSoccerTeamProcessProfile } from './soccer-process';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SupabaseClient = any;

// ============================================================
// Sport type mapping — matches espn-sync-config.ts in host app
// ============================================================
const SPORT_TYPE_MAP: Record<string, string> = {
  nba: 'basketball_nba',
  nfl: 'football_nfl',
  mlb: 'baseball',
  ncaab: 'basketball',
  cfb: 'football_college',
  nhl: 'hockey_nhl',
};

function todayET(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
}

function dateOffsetISO(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}

const TRACKED_PERFORMANCE_SPORTS = ['nba', 'nfl', 'mlb', 'ncaab', 'cfb', 'nhl'] as const;

async function findTrackableGame(
  supabase: SupabaseClient,
  sport: string,
  homeTeam: string,
  awayTeam: string,
): Promise<{ gameId: string; gameDate: string; homeTeam: string; awayTeam: string } | null> {
  const sportType = SPORT_TYPE_MAP[sport];
  if (!sportType) return null;

  const { data: games } = await supabase
    .from('espn_games_cache')
    .select('espn_game_id, game_date, home_team_name, away_team_name, status')
    .eq('sport_type', sportType)
    .gte('game_date', dateOffsetISO(-3))
    .lte('game_date', dateOffsetISO(14))
    .order('game_date', { ascending: true })
    .limit(200);

  if (!games?.length) return null;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const matches = games.filter((game: any) =>
    teamsMatch(homeTeam, game.home_team_name) && teamsMatch(awayTeam, game.away_team_name),
  );

  if (!matches.length) return null;

  // Prefer upcoming/in-progress games, then nearest final if we're late.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const preferred = matches.find((game: any) => game.status !== 'final') || matches[0];
  if (!preferred?.espn_game_id || !preferred?.game_date) return null;

  return {
    gameId: String(preferred.espn_game_id),
    gameDate: preferred.game_date,
    homeTeam: preferred.home_team_name,
    awayTeam: preferred.away_team_name,
  };
}

async function trackPredictionIfPossible(
  supabase: SupabaseClient,
  sport: string,
  homeTeam: string,
  awayTeam: string,
  prediction: { model?: { homeWinProb?: number; awayWinProb?: number; method?: string } },
): Promise<void> {
  const homeWinProb = prediction.model?.homeWinProb;
  const awayWinProb = prediction.model?.awayWinProb;
  if (homeWinProb == null || awayWinProb == null) return;

  const game = await findTrackableGame(supabase, sport, homeTeam, awayTeam);
  if (!game) return;

  const predictedWinner = homeWinProb >= awayWinProb ? game.homeTeam : game.awayTeam;
  const confidence = Math.max(50, Math.min(100, Math.round(Math.max(homeWinProb, awayWinProb))));

  const logged = await logPrediction(supabase, {
    sport,
    gameId: game.gameId,
    homeTeam: game.homeTeam,
    awayTeam: game.awayTeam,
    gameDate: game.gameDate,
    predictedWinner,
    confidence,
    method: prediction.model?.method || 'ensemble',
    predictedAt: new Date().toISOString(),
  });
  // Best-effort (never blocks the answer), but never silent: an unlogged
  // prediction is a hole in the self-graded track record
  if (!logged.success) console.error('[Mili] Prediction not logged:', logged.error);
}

async function refreshTrackedResults(
  supabase: SupabaseClient,
  sport?: string,
): Promise<void> {
  const cacheKey = `tracking_refresh:${sport || 'all'}`;
  if (toolResultCache.get(cacheKey)) return;

  const sports = sport
    ? TRACKED_PERFORMANCE_SPORTS.filter(sp => sp === sport)
    : Array.from(TRACKED_PERFORMANCE_SPORTS);

  if (sports.length === 0) return;

  const dates = [0, -1, -2, -3].map(dateOffsetISO);
  await Promise.all(
    sports.flatMap(sp => dates.flatMap(date => ([
      gradePredictions(supabase, sp, date).catch(() => null),
      gradeValueEdges(supabase, sp, date).catch(() => null),
    ]))),
  );

  toolResultCache.set(cacheKey, true, 15 * 60_000);
}

// ============================================================
// Polymarket odds (fetched live, not from DB)
// ============================================================
const GAMMA_API = 'https://gamma-api.polymarket.com';

const POLYMARKET_SERIES: Record<string, number[]> = {
  nba: [10345, 2],
  ncaab: [10470],
  nfl: [10187, 1],
  mlb: [10062],
  cfb: [10210, 10002],
};

const SLUG_PREFIX: Record<string, string> = {
  nba: 'nba',
  ncaab: 'cbb',
  nfl: 'nfl',
  mlb: 'mlb',
  cfb: 'cfb',
};

// Soccer league codes → Polymarket series IDs
const SOCCER_SERIES: Record<number, number> = {
  39: 10188,   // Premier League
  140: 10193,  // La Liga
  135: 10203,  // Serie A
  78: 10194,   // Bundesliga
  61: 10195,   // Ligue 1
  2: 10204,    // Champions League
  3: 10209,    // Europa League
};

function normalizeTeamName(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(fc|cf|sc|afc|utd)\b/gi, '')
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function teamsMatch(name1: string, name2: string): boolean {
  const n1 = normalizeTeamName(name1);
  const n2 = normalizeTeamName(name2);
  if (n1 === n2) return true;
  if (n1.includes(n2) || n2.includes(n1)) return true;
  const words1 = n1.split(' ').filter(w => w.length > 3);
  const words2 = n2.split(' ').filter(w => w.length > 3);
  return words1.some(w1 => words2.some(w2 => w1 === w2));
}

function normalizeMLBQueryText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const NBA_TEAM_HINTS = new Set([
  'hawks', 'atlanta', 'atl', 'celtics', 'boston', 'bos', 'nets', 'brooklyn', 'bkn',
  'hornets', 'charlotte', 'cha', 'bulls', 'chicago', 'chi', 'cavaliers', 'cavs', 'cleveland', 'cle',
  'mavericks', 'mavs', 'dallas', 'dal', 'nuggets', 'denver', 'den', 'pistons', 'detroit', 'det',
  'warriors', 'golden state', 'gsw', 'rockets', 'houston', 'hou', 'pacers', 'indiana', 'ind',
  'clippers', 'lac', 'lakers', 'lal', 'grizzlies', 'memphis', 'mem', 'heat', 'miami', 'mia',
  'bucks', 'milwaukee', 'mil', 'timberwolves', 'wolves', 'minnesota', 'min', 'pelicans', 'new orleans', 'nop', 'no',
  'knicks', 'new york', 'nyk', 'thunder', 'oklahoma city', 'okc', 'magic', 'orlando', 'orl',
  '76ers', 'sixers', 'philadelphia', 'phi', 'suns', 'phoenix', 'phx', 'blazers', 'trail blazers', 'portland', 'por',
  'kings', 'sacramento', 'sac', 'spurs', 'san antonio', 'sas', 'raptors', 'toronto', 'tor',
  'jazz', 'utah', 'uta', 'wizards', 'washington', 'was',
]);

function isMLBTeamHint(value: string): boolean {
  const normalized = normalizeMLBQueryText(value);
  if (!normalized) return false;
  if (findMLBTeam(normalized)) return true;
  return ['dbacks', 'd-backs', 'd backs'].map(item => normalizeMLBQueryText(item)).includes(normalized);
}

function isNBATeamHint(value: string): boolean {
  const normalized = normalizeMLBQueryText(value);
  if (!normalized) return false;
  return NBA_TEAM_HINTS.has(normalized);
}

function extractMLBComparisonTarget(rawInput: string, explicitSeason?: number): { name: string; season?: number } {
  return extractComparisonTarget(rawInput, {
    explicitSeason,
    noiseWords: ['season', 'seasons', 'stats', 'statcast', 'profile', 'split', 'splits', 'year'],
    edgeHintMatcher: isMLBTeamHint,
    playerAliasSport: 'mlb',
  });
}

function extractNBAComparisonTarget(rawInput: string, explicitSeason?: number): { name: string; season?: number } {
  return extractComparisonTarget(rawInput, {
    explicitSeason,
    noiseWords: ['season', 'seasons', 'stats', 'stat', 'profile', 'comparison', 'compare', 'splits', 'split', 'year'],
    edgeHintMatcher: isNBATeamHint,
    playerAliasSport: 'nba',
  });
}

function extractSoccerComparisonTarget(rawInput: string, explicitSeason?: number): { name: string; season?: number } {
  return extractComparisonTarget(rawInput, {
    explicitSeason,
    noiseWords: ['season', 'seasons', 'stats', 'stat', 'profile', 'comparison', 'compare', 'xg', 'xa', 'npxg'],
    playerAliasSport: 'soccer',
  });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
interface PolyEvent { title: string; slug: string; endDate: string; markets: any[] }

async function fetchPolymarketOdds(
  sport: string,
  homeTeam: string,
  awayTeam: string,
  homeAbbrev: string,
  awayAbbrev: string,
  gameDate: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<any> {
  const dateStr = new Date(gameDate).toISOString().split('T')[0];

  // Try slug-based lookup first (US sports)
  const prefix = SLUG_PREFIX[sport];
  if (prefix) {
    try {
      const slug = `${prefix}-${awayAbbrev.toLowerCase()}-${homeAbbrev.toLowerCase()}-${dateStr}`;
      const res = await fetch(`${GAMMA_API}/events?slug=${slug}`, {
        headers: { Accept: 'application/json' },
      });
      if (res.ok) {
        const events: PolyEvent[] = await res.json();
        if (events.length) {
          const odds = extractOdds(events[0], homeTeam, awayTeam, false);
          if (odds) return odds;
        }
      }
    } catch { /* fall through */ }
  }

  // Series-based fallback
  const seriesIds = POLYMARKET_SERIES[sport];
  if (!seriesIds?.length) return null;

  for (const sid of seriesIds) {
    try {
      const res = await fetch(
        `${GAMMA_API}/events?series_id=${sid}&active=true&closed=false&limit=200`,
        { headers: { Accept: 'application/json' } },
      );
      if (!res.ok) continue;
      const events: PolyEvent[] = await res.json();

      for (const event of events) {
        const eventDate = new Date(event.endDate).toISOString().split('T')[0];
        const diff = Math.abs(new Date(eventDate).getTime() - new Date(dateStr).getTime());
        if (diff / 86400000 > 1) continue;
        if (teamsMatch(event.title, homeTeam) && teamsMatch(event.title, awayTeam)) {
          const odds = extractOdds(event, homeTeam, awayTeam, false);
          if (odds) return odds;
        }
      }
    } catch { continue; }
  }

  return null;
}

async function fetchSoccerOdds(
  leagueId: number,
  homeTeam: string,
  awayTeam: string,
  matchDate: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<any> {
  const seriesId = SOCCER_SERIES[leagueId];
  if (!seriesId) return null;

  const dateStr = new Date(matchDate).toISOString().split('T')[0];

  try {
    const res = await fetch(
      `${GAMMA_API}/events?series_id=${seriesId}&active=true&closed=false&limit=50`,
      { headers: { Accept: 'application/json' } },
    );
    if (!res.ok) return null;
    const events: PolyEvent[] = await res.json();

    for (const event of events) {
      const eventDate = new Date(event.endDate).toISOString().split('T')[0];
      const diff = Math.abs(new Date(eventDate).getTime() - new Date(dateStr).getTime());
      if (diff / 86400000 > 1) continue;
      if (teamsMatch(event.title, homeTeam) && teamsMatch(event.title, awayTeam)) {
        return extractOdds(event, homeTeam, awayTeam, true);
      }
    }
  } catch { /* */ }

  return null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function extractOdds(event: PolyEvent, home: string, away: string, hasDraw: boolean): any {
  const markets = event.markets || [];
  if (!markets.length) return null;

  let homeWin = 0, awayWin = 0, draw = 0;

  for (const market of markets) {
    const q = (market.question || '').toLowerCase();
    const outcomes: string[] = JSON.parse(market.outcomes || '[]');
    const prices: string[] = JSON.parse(market.outcomePrices || '[]');

    if (outcomes.length === 2 && markets.length === 1) {
      // Single market with two outcomes (US sports moneyline)
      for (let i = 0; i < outcomes.length; i++) {
        const price = parseFloat(prices[i]) || 0;
        if (teamsMatch(outcomes[i], home)) homeWin = price;
        else if (teamsMatch(outcomes[i], away)) awayWin = price;
      }
      if (homeWin === 0 && awayWin === 0 && prices.length === 2) {
        awayWin = parseFloat(prices[0]) || 0;
        homeWin = parseFloat(prices[1]) || 0;
      }
    } else {
      // Multi-market (Yes/No per outcome)
      const yesIdx = outcomes.findIndex(o => o.toLowerCase() === 'yes');
      const yesPrice = yesIdx >= 0 ? parseFloat(prices[yesIdx]) || 0 : 0;
      if (q.includes('draw')) draw = yesPrice;
      else if (teamsMatch(q, home)) homeWin = yesPrice;
      else if (teamsMatch(q, away)) awayWin = yesPrice;
    }
  }

  const total = homeWin + awayWin + draw;
  if (total < 0.3) return null;

  return {
    homeWin: Math.round((homeWin / total) * 1000) / 10,
    awayWin: Math.round((awayWin / total) * 1000) / 10,
    draw: hasDraw ? Math.round((draw / total) * 1000) / 10 : null,
    source: 'polymarket',
    lastUpdated: new Date().toISOString(),
    homeTeam: home,
    awayTeam: away,
  };
}

// ============================================================
// Broadcast-style derived stats (computed from espn_games_cache)
// ============================================================

async function computeBroadcastStats(
  supabase: SupabaseClient,
  sportType: string,
  teamName: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<any> {
  // Pull all finished games for this team this season
  const { data: games, error } = await supabase
    .from('espn_games_cache')
    .select('*')
    .eq('sport_type', sportType)
    .eq('status', 'final')
    .gte('game_date', getSeasonWindow(sportType).start)
    .or(`home_team_name.ilike.%${teamName}%,away_team_name.ilike.%${teamName}%`)
    .order('game_date', { ascending: true });

  if (error || !games?.length) {
    return { error: error?.message || 'No game data found for this team.' };
  }

  // Compute derived stats
  let wins = 0, losses = 0;
  let homeWins = 0, homeLosses = 0, awayWins = 0, awayLosses = 0;
  let totalPointsFor = 0, totalPointsAgainst = 0;
  let blowoutWins = 0; // Won by 15+ (basketball) or 14+ (football) or 5+ (baseball)
  let closeGames = 0; // Decided by ≤5 (basketball/football) or ≤2 (baseball)
  let closeWins = 0;
  let currentStreak = 0;
  let streakType: 'W' | 'L' = 'W';
  const last10: string[] = [];
  const marginHistory: number[] = [];

  const isBaseball = sportType === 'baseball';
  const closeMargin = isBaseball ? 2 : 5;
  const blowoutMargin = isBaseball ? 5 : sportType.includes('basketball') ? 15 : 14;

  for (const game of games) {
    const isHome = game.home_team_name.toLowerCase().includes(teamName.toLowerCase());
    const teamScore = isHome ? (game.home_score ?? 0) : (game.away_score ?? 0);
    const oppScore = isHome ? (game.away_score ?? 0) : (game.home_score ?? 0);
    const margin = teamScore - oppScore;
    const won = margin > 0;

    marginHistory.push(margin);
    totalPointsFor += teamScore;
    totalPointsAgainst += oppScore;

    if (won) {
      wins++;
      if (isHome) homeWins++; else awayWins++;
      if (margin >= blowoutMargin) blowoutWins++;
    } else {
      losses++;
      if (isHome) homeLosses++; else awayLosses++;
    }

    if (Math.abs(margin) <= closeMargin) {
      closeGames++;
      if (won) closeWins++;
    }

    // Streak tracking
    const result = won ? 'W' : 'L';
    last10.push(result);
    if (last10.length > 10) last10.shift();

    if (games.indexOf(game) === 0) {
      currentStreak = 1;
      streakType = won ? 'W' : 'L';
    } else {
      if ((won && streakType === 'W') || (!won && streakType === 'L')) {
        currentStreak++;
      } else {
        currentStreak = 1;
        streakType = won ? 'W' : 'L';
      }
    }
  }

  const totalGames = wins + losses;
  const avgMargin = totalGames > 0 ? (totalPointsFor - totalPointsAgainst) / totalGames : 0;
  const avgPointsFor = totalGames > 0 ? totalPointsFor / totalGames : 0;
  const avgPointsAgainst = totalGames > 0 ? totalPointsAgainst / totalGames : 0;

  // Expected wins based on Pythagorean expectation
  const exponent = isBaseball ? 1.83 : sportType.includes('basketball') ? 13.91 : 2.37;
  const pythagWinPct = totalPointsFor > 0
    ? Math.pow(totalPointsFor, exponent) / (Math.pow(totalPointsFor, exponent) + Math.pow(totalPointsAgainst, exponent))
    : 0.5;
  const expectedWins = Math.round(pythagWinPct * totalGames * 10) / 10;

  // Luck factor: actual wins vs expected
  const luckFactor = wins - expectedWins;

  return {
    team: teamName,
    record: `${wins}-${losses}`,
    homeRecord: `${homeWins}-${homeLosses}`,
    awayRecord: `${awayWins}-${awayLosses}`,
    currentStreak: `${streakType}${currentStreak}`,
    last10: last10.join(''),
    avgPointsFor: Math.round(avgPointsFor * 10) / 10,
    avgPointsAgainst: Math.round(avgPointsAgainst * 10) / 10,
    avgMargin: Math.round(avgMargin * 10) / 10,
    closeGameRecord: `${closeWins}-${closeGames - closeWins} in games decided by ${closeMargin} or fewer`,
    blowoutWins,
    // Pythagorean analysis — the "are they actually good or just lucky" stat
    expectedWins,
    actualWins: wins,
    luckFactor: Math.round(luckFactor * 10) / 10,
    luckAnalysis: luckFactor > 2
      ? `Overperforming expected record by ${Math.round(luckFactor)} wins — potential regression candidate`
      : luckFactor < -2
      ? `Underperforming expected record by ${Math.round(Math.abs(luckFactor))} wins — likely better than their record suggests`
      : `Record tracks closely with expected wins — sustainable performance`,
    gamesPlayed: totalGames,
  };
}

// Win probability estimate based on sport, score, and period/time
function estimateWinProbability(
  sportType: string,
  homeScore: number,
  awayScore: number,
  period: number | null,
  clock: string | null,
  status: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): any {
  if (status === 'final') {
    return {
      homeWinProb: homeScore > awayScore ? 100 : homeScore === awayScore ? 50 : 0,
      awayWinProb: awayScore > homeScore ? 100 : homeScore === awayScore ? 50 : 0,
      status: 'final',
    };
  }

  if (status === 'scheduled') {
    return {
      homeWinProb: 55, // Home advantage baseline
      awayWinProb: 45,
      status: 'pregame',
      note: 'Baseline home-court/field advantage. Check odds for a sharper estimate.',
    };
  }

  const margin = homeScore - awayScore;
  const currentPeriod = period || 1;

  // Sport-specific win probability models (simplified)
  if (sportType.includes('basketball')) {
    // Basketball: ~4 periods, each possession worth ~2 pts
    const totalPeriods = sportType === 'basketball' ? 2 : 4; // College = 2 halves, NBA = 4 quarters
    const progress = Math.min(currentPeriod / totalPeriods, 0.95);
    // Margin impact increases as game progresses
    const marginFactor = margin * (0.5 + progress * 2.5);
    const baseProb = 1 / (1 + Math.exp(-marginFactor / 10));
    const homeAdv = 0.02 * (1 - progress); // Home advantage fades
    const homeProb = Math.max(1, Math.min(99, Math.round((baseProb + homeAdv) * 100)));
    return {
      homeWinProb: homeProb,
      awayWinProb: 100 - homeProb,
      margin,
      period: currentPeriod,
      clock,
      note: margin === 0 ? 'Tied game — slight home edge' :
        `${Math.abs(margin)}-point ${margin > 0 ? 'home' : 'away'} lead`,
    };
  }

  if (sportType.includes('football')) {
    // Football: 4 quarters, scores come in chunks (3, 6, 7, 8)
    const progress = Math.min(currentPeriod / 4, 0.95);
    const marginFactor = margin * (0.3 + progress * 2.0);
    const baseProb = 1 / (1 + Math.exp(-marginFactor / 8));
    const homeAdv = 0.03 * (1 - progress);
    const homeProb = Math.max(1, Math.min(99, Math.round((baseProb + homeAdv) * 100)));
    return {
      homeWinProb: homeProb,
      awayWinProb: 100 - homeProb,
      margin,
      period: currentPeriod,
      clock,
      note: margin === 0 ? 'Tied — home field advantage in play' :
        `${Math.abs(margin)}-point ${margin > 0 ? 'home' : 'away'} lead in Q${currentPeriod}`,
    };
  }

  if (sportType === 'baseball') {
    // Baseball: 9 innings, runs are scarce
    const progress = Math.min(currentPeriod / 9, 0.95);
    const marginFactor = margin * (0.5 + progress * 3.0);
    const baseProb = 1 / (1 + Math.exp(-marginFactor / 3));
    const homeAdv = 0.04 * (1 - progress); // Home bats last = bigger advantage
    const homeProb = Math.max(1, Math.min(99, Math.round((baseProb + homeAdv) * 100)));
    return {
      homeWinProb: homeProb,
      awayWinProb: 100 - homeProb,
      margin,
      inning: currentPeriod,
      clock,
      note: `${Math.abs(margin)}-run ${margin > 0 ? 'home' : 'away'} lead in the ${currentPeriod}${['st','nd','rd'][currentPeriod-1] || 'th'}`,
    };
  }

  // Generic fallback
  const baseProb = 1 / (1 + Math.exp(-margin / 5));
  const homeProb = Math.max(1, Math.min(99, Math.round((baseProb + 0.02) * 100)));
  return { homeWinProb: homeProb, awayWinProb: 100 - homeProb, margin };
}

// ============================================================
// Main handler factory
// ============================================================

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function createSupabaseHandlers(supabase: SupabaseClient): Record<string, (args: any) => Promise<any>> {
  // Helper: query espn_games_cache for a specific sport
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async function getGames(sportType: string, date?: string): Promise<any> {
    const gameDate = date || todayET();
    const { data, error } = await supabase
      .from('espn_games_cache')
      .select('*')
      .eq('sport_type', sportType)
      .eq('game_date', gameDate)
      .order('kickoff', { ascending: true });
    if (error) return { error: error.message };
    return data;
  }

  // Helper: get a single game's details
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async function getGameDetails(sportType: string, gameId: string): Promise<any> {
    const { data, error } = await supabase
      .from('espn_games_cache')
      .select('*')
      .eq('sport_type', sportType)
      .eq('espn_game_id', gameId)
      .single();
    if (error) return { error: error.message };
    return data;
  }

  // Helper: get standings from JSONB cache
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async function getStandings(leagueCode: string): Promise<any> {
    const { data, error } = await supabase
      .from('standings_cache')
      .select('standings, updated_at')
      .eq('league_code', leagueCode)
      .order('updated_at', { ascending: false })
      .limit(1)
      .single();
    if (error) return { error: error.message };
    return data?.standings;
  }

  return {
    // ==================== NBA ====================
    get_nba_games: (args: { date?: string }) => getGames('basketball_nba', args.date),
    get_nba_game_details: (args: { game_id: string }) => getGameDetails('basketball_nba', args.game_id),
    get_nba_standings: () => getStandings('NBA'),
    get_nba_leaders: async () => {
      const cacheKey = 'nba:leaders';
      const cached = toolResultCache.get(cacheKey);
      if (cached) return cached;

      try {
        const result = await getNBAStatLeaders(supabase);
        toolResultCache.set(cacheKey, result, getTTLForTool('get_nba_leaders'));
        return result;
      } catch (error) {
        return {
          error: error instanceof Error ? error.message : 'Unable to load NBA stat leaders.',
        };
      }
    },
    get_nba_team_details: async (args: { team_id: string }) => {
      // Get team's recent games + player cache
      const [games, player] = await Promise.all([
        supabase
          .from('espn_games_cache')
          .select('*')
          .eq('sport_type', 'basketball_nba')
          .or(`home_team_id.eq.${args.team_id},away_team_id.eq.${args.team_id}`)
          .eq('status', 'final')
          .order('game_date', { ascending: false })
          .limit(10),
        supabase
          .from('player_cache')
          .select('*')
          .eq('sport', 'basketball_nba')
          .ilike('player_data->>team_id', args.team_id),
      ]);
      return {
        recentGames: games.data,
        players: player.data,
      };
    },
    get_nba_player_stats: async (args: { player_name: string; season?: number }) => {
      const target = extractNBAComparisonTarget(args.player_name, normalizeSeasonInput(args.season));
      const cacheKey = `nba:player:${target.name}:${target.season || 'current'}`;
      const cached = toolResultCache.get(cacheKey);
      if (cached) return cached;

      const result = await fetchNBAPlayerSeason(supabase, target.name, target.season);
      if (!result.error) toolResultCache.set(cacheKey, result, 15 * 60_000);
      return result;
    },
    get_nba_player_shot_profile: async (args: { player_name: string; season?: number }) => {
      const target = extractNBAComparisonTarget(args.player_name, normalizeSeasonInput(args.season));
      const cacheKey = `nba:shot-profile:${target.name}:${target.season || 'current'}`;
      const cached = toolResultCache.get(cacheKey);
      if (cached) return cached;

      const result = await fetchNBAPlayerShotProfile(supabase, target.name, target.season);
      if (!('error' in result)) toolResultCache.set(cacheKey, result, 15 * 60_000);
      return result;
    },
    get_nba_team_rankings: async () => {
      const cacheKey = 'nba:team-rankings';
      const cached = toolResultCache.get(cacheKey);
      if (cached) return cached;

      const { getNBALeagueAdvancedStats } = await import('./metrics/nba');
      const result = await getNBALeagueAdvancedStats(supabase);
      if ('error' in result) return result;

      const payload = {
        season: new Date().getMonth() + 1 >= 8 ? new Date().getFullYear() : new Date().getFullYear() - 1,
        source: 'espn_games_cache',
        methodology: 'Teams are ranked by net rating, with offensive and defensive rating, pace, margin, and Pythagorean luck included for context.',
        leagueAverages: result.leagueAverages,
        rankings: result.teams.map((team, index) => ({
          rank: index + 1,
          ...team,
        })),
      };

      toolResultCache.set(cacheKey, payload, getTTLForTool('get_nba_team_rankings'));
      return payload;
    },
    get_nba_shot_value: async (args: { team: string; season_type?: string }) => {
      const seasonType = args.season_type === 'Playoffs' ? 'Playoffs' : 'Regular Season';
      const cacheKey = `nba:shot-value:${args.team.toLowerCase()}:${seasonType}`;
      const cached = toolResultCache.get(cacheKey);
      if (cached) return cached;

      const { getNBAShotValue } = await import('./metrics/nba-shot-value');
      const result = await getNBAShotValue(supabase, args.team, { seasonType });
      if (!('error' in result)) toolResultCache.set(cacheKey, result, 60 * 60_000); // 1h
      return result;
    },
    get_nba_clutch_profile: async (args: { team: string }) => {
      const cacheKey = `nba:clutch:${args.team.toLowerCase()}`;
      const cached = toolResultCache.get(cacheKey);
      if (cached) return cached;

      const { getNBAClutchProfile } = await import('./metrics/nba-clutch');
      const result = await getNBAClutchProfile(supabase, args.team);
      if (!('error' in result)) toolResultCache.set(cacheKey, result, 15 * 60_000);
      return result;
    },
    compare_nba_players: async (args: { player_1: string; player_2: string; season_1?: number; season_2?: number }) => {
      const firstTarget = extractNBAComparisonTarget(args.player_1, normalizeSeasonInput(args.season_1));
      const secondTarget = extractNBAComparisonTarget(args.player_2, normalizeSeasonInput(args.season_2));
      const firstSeason = firstTarget.season;
      const secondSeason = secondTarget.season;

      const [firstLookup, secondLookup] = await Promise.all([
        fetchNBAPlayerSeason(supabase, firstTarget.name, firstSeason),
        fetchNBAPlayerSeason(supabase, secondTarget.name, secondSeason),
      ]);

      if (firstLookup.error) return { error: `${firstTarget.name}: ${firstLookup.error}` };
      if (secondLookup.error) return { error: `${secondTarget.name}: ${secondLookup.error}` };

      const { analyzeNBAPlayerComparison } = await import('./nba-comparison');
      return analyzeNBAPlayerComparison({
        firstRequested: firstTarget.name,
        secondRequested: secondTarget.name,
        firstLookup,
        secondLookup,
        firstSeason: firstSeason ?? null,
        secondSeason: secondSeason ?? null,
      });
    },

    // ==================== NFL ====================
    get_nfl_games: (args: { date?: string }) => getGames('football_nfl', args.date),
    get_nfl_game_details: (args: { game_id: string }) => getGameDetails('football_nfl', args.game_id),
    get_nfl_standings: () => getStandings('NFL'),
    get_nfl_leaders: () => getStandings('NFL'),
    get_nfl_team_stats: async (args: { team_id: string }) => {
      // Season-bounded and capped: unbounded select('*') here was a token leak
      const { data } = await supabase
        .from('espn_games_cache')
        .select('*')
        .eq('sport_type', 'football_nfl')
        .or(`home_team_id.eq.${args.team_id},away_team_id.eq.${args.team_id}`)
        .eq('status', 'final')
        .gte('game_date', getSeasonWindow('nfl').start)
        .order('game_date', { ascending: false })
        .limit(30);
      return data;
    },

    // ==================== MLB (API-first, Supabase fallback) ====================
    get_mlb_games: async (args: { date?: string }) => {
      try { return await fetchMLBSchedule(args.date); }
      catch (e) { console.warn('MLB API fallback (games):', e); return getGames('baseball', args.date); }
    },
    get_mlb_game_details: async (args: { game_id: string }) => {
      try { return await fetchMLBBoxscore(parseInt(args.game_id, 10)); }
      catch (e) { console.warn('MLB API fallback (boxscore):', e); return getGameDetails('baseball', args.game_id); }
    },
    get_mlb_standings: async () => {
      try { return await fetchMLBStandings(); }
      catch (e) { console.warn('MLB API fallback (standings):', e); return getStandings('MLB'); }
    },
    get_mlb_team_details: async (args: { team_id: string }) => {
      const { data } = await supabase
        .from('espn_games_cache')
        .select('*')
        .eq('sport_type', 'baseball')
        .or(`home_team_id.eq.${args.team_id},away_team_id.eq.${args.team_id}`)
        .eq('status', 'final')
        .order('game_date', { ascending: false })
        .limit(15);
      return data;
    },
    get_mlb_player_stats: async (args: { player_name: string; group?: string }) => {
      const group = (args.group === 'pitching' ? 'pitching' : 'hitting') as 'hitting' | 'pitching';
      return fetchMLBPlayerWithStats(args.player_name, group);
    },
    get_mlb_live_play: async (args: { game_id: string }) => {
      return fetchMLBLiveFeed(parseInt(args.game_id, 10));
    },
    get_mlb_leaders: async (args: { categories?: string }) => {
      const cats = args.categories
        ? args.categories.split(',').map(c => c.trim())
        : ['homeRuns', 'battingAverage', 'earnedRunAverage'];
      return fetchMLBLeaders(cats);
    },
    get_mlb_roster: async (args: { team_name: string }) => {
      const team = findMLBTeam(args.team_name);
      if (!team) return { error: `Team "${args.team_name}" not found. Try full name (e.g. "Yankees") or abbreviation (e.g. "NYY").` };
      return fetchMLBRoster(team.id);
    },
    get_mlb_matchup: async (args: { home_team: string; away_team: string }) => {
      const home = findMLBTeam(args.home_team);
      const away = findMLBTeam(args.away_team);
      if (!home) return { error: `Home team "${args.home_team}" not found.` };
      if (!away) return { error: `Away team "${args.away_team}" not found.` };

      // Try API-sourced simulation first
      try {
        const standings = await fetchMLBStandings();
        if (standings.divisions) {
          // Extract RPG and RAPG from standings for both teams
          let homeRPG = 0, homeRAPG = 0, awayRPG = 0, awayRAPG = 0;
          let homeGP = 0, awayGP = 0;
          for (const div of standings.divisions) {
            for (const t of div.teams || []) {
              if (t.id === home.id || t.abbreviation === home.abbreviation || t.name === home.name) {
                homeGP = (t.wins || 0) + (t.losses || 0);
                homeRPG = homeGP > 0 ? (t.runsScored || 0) / homeGP : 4.5;
                homeRAPG = homeGP > 0 ? (t.runsAllowed || 0) / homeGP : 4.5;
              }
              if (t.id === away.id || t.abbreviation === away.abbreviation || t.name === away.name) {
                awayGP = (t.wins || 0) + (t.losses || 0);
                awayRPG = awayGP > 0 ? (t.runsScored || 0) / awayGP : 4.5;
                awayRAPG = awayGP > 0 ? (t.runsAllowed || 0) / awayGP : 4.5;
              }
            }
          }
          if (homeGP > 0 && awayGP > 0) {
            return simulateMLBGameFromStats(home.name, away.name, homeRPG, homeRAPG, awayRPG, awayRAPG);
          }
        }
      } catch (e) {
        console.warn('MLB matchup API fallback:', e);
      }

      // Fallback to Supabase-based simulation
      const { simulateMLBGame } = await import('./metrics/mlb');
      return simulateMLBGame(supabase, home.name, away.name);
    },

    // ==================== MLB Statcast (Baseball Savant) ====================
    get_mlb_statcast_leaders: async (args: { type?: string }) => {
      const type = (args.type === 'pitcher' ? 'pitcher' : 'batter') as 'batter' | 'pitcher';
      return fetchStatcastLeaders(type);
    },
    get_mlb_expected_stats: async (args: { player_name: string; type?: string }) => {
      const type = (args.type === 'pitcher' ? 'pitcher' : 'batter') as 'batter' | 'pitcher';
      return fetchPlayerExpectedStats(args.player_name, type);
    },
    get_mlb_hitter_contact_profile: async (args: { player_name: string }) => {
      const playerLookup = await fetchMLBPlayerWithStats(args.player_name, 'hitting');
      if (playerLookup.error) return playerLookup;

      const resolvedName = playerLookup?.player?.name || args.player_name;
      const [expectedStats, percentiles, sprintSpeed] = await Promise.all([
        fetchPlayerExpectedStats(resolvedName, 'batter'),
        fetchPlayerPercentiles(resolvedName, 'batter'),
        fetchPlayerSprintSpeed(resolvedName),
      ]);

      const { analyzeMLBHitterProfile } = await import('./mlb-intelligence');
      return analyzeMLBHitterProfile({
        requestedName: args.player_name,
        playerLookup,
        expectedStats,
        percentiles,
        sprintSpeed,
      });
    },
    get_mlb_percentiles: async (args: { player_name: string; type?: string }) => {
      const type = (args.type === 'pitcher' ? 'pitcher' : 'batter') as 'batter' | 'pitcher';
      return fetchPlayerPercentiles(args.player_name, type);
    },
    get_mlb_sprint_speed: async () => {
      return fetchSprintSpeed();
    },
    get_mlb_pitch_arsenal: async (args: { pitcher_name: string }) => {
      return fetchPitchArsenal(args.pitcher_name);
    },
    get_mlb_pitcher_profile: async (args: { pitcher_name: string }) => {
      const playerLookup = await fetchMLBPlayerWithStats(args.pitcher_name, 'pitching');
      if (playerLookup.error) return playerLookup;

      const resolvedName = playerLookup?.player?.name || args.pitcher_name;
      const [expectedStats, percentiles, arsenal] = await Promise.all([
        fetchPlayerExpectedStats(resolvedName, 'pitcher'),
        fetchPlayerPercentiles(resolvedName, 'pitcher'),
        fetchPitchArsenal(resolvedName),
      ]);

      const { analyzeMLBPitcherProfile } = await import('./mlb-intelligence');
      return analyzeMLBPitcherProfile({
        requestedName: args.pitcher_name,
        playerLookup,
        expectedStats,
        percentiles,
        arsenal,
      });
    },
    compare_mlb_players: async (args: { player_1: string; player_2: string; group?: string; season_1?: number; season_2?: number }) => {
      const group = (args.group === 'pitching' ? 'pitching' : 'hitting') as 'hitting' | 'pitching';
      const firstTarget = extractMLBComparisonTarget(args.player_1, normalizeSeasonInput(args.season_1));
      const secondTarget = extractMLBComparisonTarget(args.player_2, normalizeSeasonInput(args.season_2));
      const season1 = firstTarget.season;
      const season2 = secondTarget.season;
      const [firstLookup, secondLookup] = await Promise.all([
        fetchMLBPlayerWithStats(firstTarget.name, group, season1),
        fetchMLBPlayerWithStats(secondTarget.name, group, season2),
      ]);

      if (firstLookup.error) return firstLookup;
      if (secondLookup.error) return secondLookup;

      const firstResolved = firstLookup?.player?.name || firstTarget.name;
      const secondResolved = secondLookup?.player?.name || secondTarget.name;
      const expectedType = group === 'pitching' ? 'pitcher' : 'batter';
      const [firstExpectedStats, secondExpectedStats, firstPercentiles, secondPercentiles] = await Promise.all([
        fetchPlayerExpectedStats(firstResolved, expectedType, season1),
        fetchPlayerExpectedStats(secondResolved, expectedType, season2),
        fetchPlayerPercentiles(firstResolved, expectedType, season1),
        fetchPlayerPercentiles(secondResolved, expectedType, season2),
      ]);

      const { analyzeMLBPlayerComparison } = await import('./mlb-comparison');
      return analyzeMLBPlayerComparison({
        firstRequested: firstTarget.name,
        secondRequested: secondTarget.name,
        group,
        firstLookup,
        secondLookup,
        firstExpectedStats,
        secondExpectedStats,
        firstPercentiles,
        secondPercentiles,
        firstSeason: season1 ?? null,
        secondSeason: season2 ?? null,
      });
    },

    // ==================== College Basketball ====================
    get_college_basketball_games: (args: { date?: string }) => getGames('basketball', args.date),
    get_college_basketball_game_details: (args: { game_id: string }) => getGameDetails('basketball', args.game_id),
    get_college_basketball_standings: () => getStandings('CBB_RANKINGS'),
    get_college_basketball_rankings: () => getStandings('CBB_RANKINGS'),

    // ==================== College Football ====================
    get_college_football_games: (args: { date?: string }) => getGames('football_college', args.date),
    get_college_football_standings: () => getStandings('CFB_RANKINGS'),
    get_college_football_rankings: () => getStandings('CFB_RANKINGS'),

    // ==================== Soccer ====================
    get_soccer_fixtures: async (args: { date: string; league_id?: number }) => {
      let q = supabase
        .from('fixtures_cache')
        .select('*')
        .eq('match_date', args.date)
        .order('kickoff', { ascending: true });
      if (args.league_id) q = q.eq('league_code', soccerCompetitionCode(args.league_id) || String(args.league_id));
      const { data, error } = await q;
      if (error) {
        // Fallback to espn_games_cache if fixtures_cache doesn't have soccer
        return { error: error.message, hint: 'Soccer fixture data may not be available for this date.' };
      }
      return normalizeSoccerFixtureRecords(data || []);
    },
    get_soccer_match_details: async (args: { fixture_id: number }) => {
      const { data, error } = await supabase
        .from('fixtures_cache')
        .select('*')
        .eq('id', args.fixture_id)
        .single();
      if (error) return { error: error.message };
      return normalizeSoccerFixtureRecord(data);
    },
    get_soccer_match_intelligence: async (args: { fixture_id: number }) => {
      const { data, error } = await supabase
        .from('fixtures_cache')
        .select('*')
        .eq('id', args.fixture_id)
        .single();
      if (error) return { error: error.message };

      const { analyzeSoccerMatch } = await import('./soccer-intelligence');
      return analyzeSoccerMatch(normalizeSoccerFixtureRecord(data));
    },
    get_soccer_match_style_profile: async (args: { fixture_id: number }) => {
      const { data, error } = await supabase
        .from('fixtures_cache')
        .select('*')
        .eq('id', args.fixture_id)
        .single();
      if (error) return { error: error.message };

      const { analyzeSoccerStyleProfile } = await import('./soccer-intelligence');
      return analyzeSoccerStyleProfile(normalizeSoccerFixtureRecord(data));
    },
    get_soccer_standings: async (args: { league_id: number }) => {
      const { data, error } = await supabase
        .from('standings_cache')
        .select('standings, updated_at')
        .eq('league_code', String(args.league_id))
        .order('updated_at', { ascending: false })
        .limit(1)
        .single();
      if (error) return { error: error.message };
      return data?.standings;
    },
    get_soccer_top_scorers: async (args: { league_id: number }) => {
      const { data, error } = await supabase
        .from('standings_cache')
        .select('standings')
        .eq('league_code', `${args.league_id}_SCORERS`)
        .limit(1)
        .single();
      if (error) return { error: error.message, hint: 'Top scorer data may not be synced for this league.' };
      return data?.standings;
    },
    get_soccer_team_info: async (args: { team_id: number }) => {
      const { data } = await supabase
        .from('fixtures_cache')
        .select('*')
        .or(`home_team_id.eq.${args.team_id},away_team_id.eq.${args.team_id}`)
        .order('match_date', { ascending: false })
        .limit(10);
      return normalizeSoccerFixtureRecords(data || []);
    },
    get_soccer_team_style_profile: async (args: { team_id: number; sample_size?: number }) => {
      const requestedSample = Math.min(Math.max(args.sample_size ?? 6, 3), 12);
      const { data, error } = await supabase
        .from('fixtures_cache')
        .select('*')
        .or(`home_team_id.eq.${args.team_id},away_team_id.eq.${args.team_id}`)
        .order('match_date', { ascending: false })
        .limit(requestedSample * 4);
      if (error) return { error: error.message };

      const { analyzeSoccerTeamStyle } = await import('./soccer-intelligence');
      return analyzeSoccerTeamStyle(normalizeSoccerFixtureRecords(data || []), args.team_id, requestedSample);
    },
    compare_soccer_team_styles: async (args: { first_team_id: number; second_team_id: number; sample_size?: number }) => {
      const requestedSample = Math.min(Math.max(args.sample_size ?? 6, 3), 12);
      const { data, error } = await supabase
        .from('fixtures_cache')
        .select('*')
        .or(`home_team_id.eq.${args.first_team_id},away_team_id.eq.${args.first_team_id},home_team_id.eq.${args.second_team_id},away_team_id.eq.${args.second_team_id}`)
        .order('match_date', { ascending: false })
        .limit(requestedSample * 8);
      if (error) return { error: error.message };

      const normalizedFixtures = normalizeSoccerFixtureRecords(data || []);
      const { analyzeSoccerTeamStyle, compareSoccerTeamStyles } = await import('./soccer-intelligence');
      const first = analyzeSoccerTeamStyle(normalizedFixtures, args.first_team_id, requestedSample);
      if ('error' in first) return first;
      const second = analyzeSoccerTeamStyle(normalizedFixtures, args.second_team_id, requestedSample);
      if ('error' in second) return second;
      return compareSoccerTeamStyles(first, second);
    },
    get_soccer_matchup_intelligence: async (args: { fixture_id: number; sample_size?: number }) => {
      const requestedSample = Math.min(Math.max(args.sample_size ?? 6, 3), 12);
      const { data: fixtureRaw, error: fixtureError } = await supabase
        .from('fixtures_cache')
        .select('*')
        .eq('id', args.fixture_id)
        .single();
      if (fixtureError) return { error: fixtureError.message };
      const fixture = normalizeSoccerFixtureRecord(fixtureRaw);

      const homeTeamId = fixture.home_team_id;
      const awayTeamId = fixture.away_team_id;
      if (!homeTeamId || !awayTeamId) {
        return { error: 'Fixture is missing home/away team IDs.' };
      }

      const { data: teamFixtures, error: teamFixturesError } = await supabase
        .from('fixtures_cache')
        .select('*')
        .or(`home_team_id.eq.${homeTeamId},away_team_id.eq.${homeTeamId},home_team_id.eq.${awayTeamId},away_team_id.eq.${awayTeamId}`)
        .in('status', ['FT', 'AET', 'PEN'])
        .order('match_date', { ascending: false })
        .limit(requestedSample * 8);
      if (teamFixturesError) return { error: teamFixturesError.message };
      const normalizedFixtures = normalizeSoccerFixtureRecords(teamFixtures || []);

      const { analyzeSoccerTeamStyle, analyzeSoccerMatchup } = await import('./soccer-intelligence');
      const home = analyzeSoccerTeamStyle(normalizedFixtures, homeTeamId, requestedSample);
      if ('error' in home) return home;
      const away = analyzeSoccerTeamStyle(normalizedFixtures, awayTeamId, requestedSample);
      if ('error' in away) return away;

      let simulation = null;
      const leagueCode = fixture.league_code || (fixture.league_id != null ? soccerCompetitionCode(fixture.league_id) || String(fixture.league_id) : null);
      if (leagueCode && fixture.home_team_name && fixture.away_team_name) {
        const { simulateSoccerMatch } = await import('./metrics/soccer');
        const simResult = await simulateSoccerMatch(supabase, fixture.home_team_name, fixture.away_team_name, String(leagueCode));
        if (!('error' in simResult)) simulation = simResult;
      }

      return analyzeSoccerMatchup(fixture, home, away, simulation);
    },
    get_soccer_progressive_passing_profile: async (args: {
      player_name: string;
      team_id: number;
      competition_id?: number;
      sample_size?: number;
      start_zone?: 'defensive_third' | 'middle_third' | 'attacking_third' | 'any';
    }) => {
      const requestedSample = Math.min(Math.max(args.sample_size ?? 6, 3), 12);
      let q = supabase
        .from('fixtures_cache')
        .select('*')
        .or(`home_team_id.eq.${args.team_id},away_team_id.eq.${args.team_id}`)
        .in('status', ['FT', 'AET', 'PEN'])
        .order('match_date', { ascending: false })
        .limit(requestedSample * 4);
      if (args.competition_id) q = q.eq('league_code', soccerCompetitionCode(args.competition_id) || String(args.competition_id));
      const { data, error } = await q;
      if (error) return { error: error.message };

      const { analyzeSoccerProgressivePassingProfile } = await import('./soccer-events/intelligence');
      return analyzeSoccerProgressivePassingProfile({
        fixtures: normalizeSoccerFixtureRecords(data || []),
        teamId: args.team_id,
        playerName: args.player_name,
        competitionId: args.competition_id,
        sampleSize: requestedSample,
        startZone: args.start_zone || 'any',
      });
    },
    get_soccer_team_spatial_profile: async (args: {
      team_id: number;
      competition_id?: number;
      sample_size?: number;
    }) => {
      const requestedSample = Math.min(Math.max(args.sample_size ?? 6, 3), 12);
      let q = supabase
        .from('fixtures_cache')
        .select('*')
        .or(`home_team_id.eq.${args.team_id},away_team_id.eq.${args.team_id}`)
        .in('status', ['FT', 'AET', 'PEN'])
        .order('match_date', { ascending: false })
        .limit(requestedSample * 4);
      if (args.competition_id) q = q.eq('league_code', soccerCompetitionCode(args.competition_id) || String(args.competition_id));
      const { data, error } = await q;
      if (error) return { error: error.message };

      const { analyzeSoccerTeamSpatialProfile } = await import('./soccer-events/intelligence');
      return analyzeSoccerTeamSpatialProfile({
        fixtures: normalizeSoccerFixtureRecords(data || []),
        teamId: args.team_id,
        competitionId: args.competition_id,
        sampleSize: requestedSample,
      });
    },

    // ==================== Soccer xG (Understat) ====================
    get_soccer_xg_table: async (args: { league: string; season?: number }) => {
      const season = normalizeSeasonInput(args.season);
      return fetchLeagueXG(args.league, season ? String(season) : undefined);
    },
    get_soccer_player_xg: async (args: { player_name: string; league?: string; season?: number }) => {
      const season = normalizeSeasonInput(args.season);
      return fetchPlayerXG(args.player_name, args.league, season ? String(season) : undefined);
    },
    compare_soccer_players: async (args: {
      player_1: string;
      player_2: string;
      season_1?: number;
      season_2?: number;
      league_1?: string;
      league_2?: string;
    }) => {
      const firstTarget = extractSoccerComparisonTarget(args.player_1, normalizeSeasonInput(args.season_1));
      const secondTarget = extractSoccerComparisonTarget(args.player_2, normalizeSeasonInput(args.season_2));
      const firstSeason = firstTarget.season;
      const secondSeason = secondTarget.season;
      const [firstProfile, secondProfile] = await Promise.all([
        fetchPlayerXG(firstTarget.name, args.league_1, firstSeason ? String(firstSeason) : undefined),
        fetchPlayerXG(secondTarget.name, args.league_2, secondSeason ? String(secondSeason) : undefined),
      ]);

      if (firstProfile.error) {
        return { error: `${firstTarget.name}: ${firstProfile.error}` };
      }
      if (secondProfile.error) {
        return { error: `${secondTarget.name}: ${secondProfile.error}` };
      }

      const { analyzeSoccerPlayerComparison } = await import('./soccer-player-comparison');
      return analyzeSoccerPlayerComparison({
        firstRequested: firstTarget.name,
        secondRequested: secondTarget.name,
        firstProfile,
        secondProfile,
        firstSeason: firstSeason ?? null,
        secondSeason: secondSeason ?? null,
      });
    },
    get_soccer_xg_leaders: async (args: { league: string; season?: number; sort_by?: string }) => {
      const season = normalizeSeasonInput(args.season);
      return fetchLeaguePlayers(args.league, season ? String(season) : undefined, args.sort_by);
    },
    get_soccer_team_process_profile: async (args: {
      team: string;
      league?: string;
      season?: number;
      competition_id?: number;
      team_id?: number;
    }) => {
      const season = normalizeSeasonInput(args.season);
      return getSoccerTeamProcessProfile(supabase, {
        team: args.team,
        league: args.league,
        season,
        competition_id: args.competition_id,
        team_id: args.team_id,
      });
    },
    get_soccer_match_xg: async (args: { fixture_id?: number; match_id?: number }) => {
      if (args.fixture_id != null) {
        const { data: fixture, error } = await supabase
          .from('fixtures_cache')
          .select('id, league_code, match_date, status, home_team_name, away_team_name')
          .eq('id', args.fixture_id)
          .single();
        if (error) return { error: error.message };
        if (!fixture) return { error: `Fixture ${args.fixture_id} not found.` };
        if (!['FT', 'AET', 'PEN', 'FINAL'].includes(String(fixture.status || '').toUpperCase())) {
          return { error: `xG data is only available after a match is completed. Fixture ${args.fixture_id} is currently ${fixture.status || 'not final'}.` };
        }

        return fetchMatchXGByFixture({
          league_id: soccerCompetitionIdFromCode(fixture.league_code),
          fixture_date: fixture.match_date,
          home_team_name: fixture.home_team_name,
          away_team_name: fixture.away_team_name,
        });
      }

      if (args.match_id != null) {
        return fetchMatchXG(args.match_id);
      }

      return { error: 'Provide either fixture_id or match_id.' };
    },

    // ==================== Odds (Polymarket live, budget-protected + cached) ====================
    get_game_odds: async (args: { sport: string; game_id?: string }) => {
      const sportType = SPORT_TYPE_MAP[args.sport];

      if (args.game_id) {
        const table = args.sport === 'soccer' ? 'fixtures_cache' : 'espn_games_cache';
        const idCol = args.sport === 'soccer' ? 'id' : 'espn_game_id';
        const { data: game } = await supabase.from(table).select('*').eq(idCol, args.game_id).single();
        if (!game) return { error: 'Game not found' };

        const homeTeam = game.home_team_name;
        const awayTeam = game.away_team_name;
        const homeAbbrev = game.home_team_abbrev || '';
        const awayAbbrev = game.away_team_abbrev || '';
        const gameDate = game.game_date || game.match_date || game.fixture_date;
        const soccerLeagueId = game.league_id ?? soccerCompetitionIdFromCode(game.league_code);

        // Check cache first
        const cacheKey = buildOddsCacheKey(args.sport, homeTeam, awayTeam, gameDate);
        const cached = oddsCache.get(cacheKey);
        if (cached) return cached;

        // Check Polymarket budget
        if (!checkGlobalBudget('polymarket')) {
          return { error: 'Odds service temporarily unavailable — API budget exhausted. Try again in a few minutes.' };
        }

        const result = args.sport === 'soccer'
          ? (soccerLeagueId != null ? await fetchSoccerOdds(soccerLeagueId, homeTeam, awayTeam, gameDate) : null)
          : await fetchPolymarketOdds(args.sport, homeTeam, awayTeam, homeAbbrev, awayAbbrev, gameDate);

        if (result) oddsCache.set(cacheKey, result);
        return result;
      }

      // Bulk odds — limit Polymarket calls
      if (!sportType) return { error: `Unknown sport: ${args.sport}` };
      const today = todayET();
      const { data: games } = await supabase
        .from('espn_games_cache')
        .select('*')
        .eq('sport_type', sportType)
        .gte('game_date', today)
        .in('status', ['scheduled'])
        .order('kickoff', { ascending: true })
        .limit(8); // Cap at 8 to limit Polymarket calls

      if (!games?.length) return { message: 'No upcoming games found.' };

      const results = await Promise.all(
        games.map(async (game: { home_team_name: string; away_team_name: string; home_team_abbrev: string; away_team_abbrev: string; game_date: string; espn_game_id: string }) => {
          const cacheKey = buildOddsCacheKey(args.sport, game.home_team_name, game.away_team_name, game.game_date);
          const cached = oddsCache.get(cacheKey);
          if (cached) return { game_id: game.espn_game_id, matchup: `${game.away_team_name} @ ${game.home_team_name}`, date: game.game_date, odds: cached };

          if (!checkGlobalBudget('polymarket')) return null; // Skip if budget gone

          const odds = await fetchPolymarketOdds(
            args.sport, game.home_team_name, game.away_team_name,
            game.home_team_abbrev, game.away_team_abbrev, game.game_date,
          );
          if (odds) oddsCache.set(cacheKey, odds);
          return {
            game_id: game.espn_game_id,
            matchup: `${game.away_team_name} @ ${game.home_team_name}`,
            date: game.game_date,
            odds,
          };
        }),
      );

      return results.filter(r => r !== null && r.odds !== null);
    },

    get_odds_comparison: async (args: { sport: string; game_id: string }) => {
      const sportType = SPORT_TYPE_MAP[args.sport];
      if (!sportType) return { error: `Unknown sport: ${args.sport}` };

      const { data: game } = await supabase
        .from('espn_games_cache')
        .select('*')
        .eq('espn_game_id', args.game_id)
        .single();
      if (!game) return { error: 'Game not found' };

      // Cache + budget check
      const cacheKey = buildOddsCacheKey(args.sport, game.home_team_name, game.away_team_name, game.game_date);
      let odds = oddsCache.get(cacheKey);
      if (!odds) {
        if (!checkGlobalBudget('polymarket')) {
          return { error: 'Odds service temporarily unavailable.' };
        }
        odds = await fetchPolymarketOdds(
          args.sport, game.home_team_name, game.away_team_name,
          game.home_team_abbrev, game.away_team_abbrev, game.game_date,
        );
        if (odds) oddsCache.set(cacheKey, odds);
      }

      return {
        matchup: `${game.away_team_name} @ ${game.home_team_name}`,
        date: game.game_date,
        polymarket: odds,
        source: 'Polymarket prediction markets — reflects real money being wagered by the public',
      };
    },

    // ==================== Search ====================
    search_players: async (args: { query: string; sport?: string }) => {
      const sportType = args.sport ? SPORT_TYPE_MAP[args.sport] || args.sport : null;
      const aliasSport = args.sport === 'nba' || sportType === 'basketball_nba'
        ? 'nba'
        : args.sport === 'mlb' || sportType === 'baseball'
          ? 'mlb'
          : args.sport === 'soccer'
            ? 'soccer'
            : undefined;
      const searchTerms = buildPlayerSearchTerms(args.query, aliasSport).slice(0, 4);

      let q = supabase
        .from('player_cache')
        .select('*')
        .limit(10);
      if (sportType) q = q.eq('sport', sportType);
      q = searchTerms.length > 0
        ? q.or(searchTerms.map(term => `player_name.ilike.%${term}%`).join(','))
        : q.ilike('player_name', `%${args.query}%`);
      const { data, error } = await q;
      if (error) return { error: error.message };
      return data;
    },

    search_teams: async (args: { query: string; sport?: string }) => {
      const sportType = args.sport ? SPORT_TYPE_MAP[args.sport] : null;

      // Search espn_games_cache for team names (most reliable source)
      let q = supabase
        .from('espn_games_cache')
        .select('sport_type, home_team_id, home_team_name, home_team_abbrev, home_team_record, home_team_logo')
        .or(`home_team_name.ilike.%${args.query}%,away_team_name.ilike.%${args.query}%`)
        .order('game_date', { ascending: false })
        .limit(5);
      if (sportType) q = q.eq('sport_type', sportType);
      const { data, error } = await q;
      if (error) return { error: error.message };

      // Deduplicate teams
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const seen = new Set<string>();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const teams: any[] = [];
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const game of (data || []) as any[]) {
        const key = `${game.sport_type}_${game.home_team_id}`;
        if (!seen.has(key)) {
          seen.add(key);
          teams.push({
            sport: game.sport_type,
            team_id: game.home_team_id,
            name: game.home_team_name,
            abbrev: game.home_team_abbrev,
            record: game.home_team_record,
            logo: game.home_team_logo,
          });
        }
      }
      return teams;
    },

    get_head_to_head: async (args: { sport: string; team_1: string; team_2: string }) => {
      const sportType = SPORT_TYPE_MAP[args.sport];
      if (!sportType) return { error: `Unknown sport: ${args.sport}` };

      // Find games where both teams played each other
      const { data, error } = await supabase
        .from('espn_games_cache')
        .select('*')
        .eq('sport_type', sportType)
        .eq('status', 'final')
        .or(
          `and(home_team_name.ilike.%${args.team_1}%,away_team_name.ilike.%${args.team_2}%),` +
          `and(home_team_name.ilike.%${args.team_2}%,away_team_name.ilike.%${args.team_1}%)`
        )
        .order('game_date', { ascending: false })
        .limit(20);

      if (error) return { error: error.message };
      if (!data?.length) return { message: `No head-to-head matchups found between ${args.team_1} and ${args.team_2} in recent data.` };

      let team1Wins = 0, team2Wins = 0;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const game of data as any[]) {
        const homeWon = (game.home_score ?? 0) > (game.away_score ?? 0);
        const homeIsTeam1 = game.home_team_name.toLowerCase().includes(args.team_1.toLowerCase());
        if ((homeIsTeam1 && homeWon) || (!homeIsTeam1 && !homeWon)) team1Wins++;
        else team2Wins++;
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const gameDates = (data as any[]).map(g => g.game_date).filter(Boolean).sort();
      return {
        team1: args.team_1,
        team2: args.team_2,
        matchups: data.length,
        record: `${args.team_1} leads ${team1Wins}-${team2Wins}`,
        // H2H spans multiple seasons by design — label the span so the model
        // never presents a multi-year tally as this season's series
        dateRange: gameDates.length
          ? { from: gameDates[0], to: gameDates[gameDates.length - 1] }
          : null,
        note: 'Head-to-head record covers the listed date range, which may span multiple seasons.',
        recentGames: data.slice(0, 10),
      };
    },

    get_injuries: async (args: { sport: string; team_id?: string }) => {
      // Injuries might be in player_cache extra_data or a dedicated table
      // For now, return what we can from player_cache
      const sportType = SPORT_TYPE_MAP[args.sport];
      if (!sportType) return { error: `Unknown sport: ${args.sport}` };

      let q = supabase
        .from('player_cache')
        .select('*')
        .eq('sport', sportType)
        .not('player_data->injury', 'is', null);

      if (args.team_id) q = q.ilike('player_data->>team_id', args.team_id);
      const { data, error } = await q.limit(50);

      if (error) return { error: error.message, hint: 'Injury data may not be available in the current sync.' };
      if (!data?.length) return { message: 'No injury data currently available. Try using web search for the latest injury report.' };
      return data;
    },

    // ==================== Broadcast Stats & Win Probability ====================
    get_broadcast_stats: async (args: { sport: string; team: string }) => {
      const cacheKey = `broadcast:${args.sport}:${args.team}`;
      const cached = toolResultCache.get(cacheKey);
      if (cached) return cached;

      const sportType = SPORT_TYPE_MAP[args.sport];
      if (!sportType) return { error: `Unknown sport: ${args.sport}` };
      const result = await computeBroadcastStats(supabase, sportType, args.team);
      if (!result.error) toolResultCache.set(cacheKey, result, getTTLForTool('get_broadcast_stats'));
      return result;
    },

    get_win_probability: async (args: { game_id: string; sport: string }) => {
      const sportType = SPORT_TYPE_MAP[args.sport];
      if (!sportType) return { error: `Unknown sport: ${args.sport}` };

      const { data: game, error } = await supabase
        .from('espn_games_cache')
        .select('*')
        .eq('sport_type', sportType)
        .eq('espn_game_id', args.game_id)
        .single();

      if (error || !game) return { error: 'Game not found' };

      const wp = estimateWinProbability(
        sportType,
        game.home_score ?? 0,
        game.away_score ?? 0,
        game.period,
        game.clock,
        game.status,
      );

      return {
        matchup: `${game.away_team_name} @ ${game.home_team_name}`,
        score: `${game.away_team_name} ${game.away_score ?? 0} - ${game.home_team_name} ${game.home_score ?? 0}`,
        status: game.status,
        period: game.period,
        clock: game.clock,
        winProbability: wp,
      };
    },

    // ==================== Analytics (Splits, Elo, Trends) ====================
    get_situational_splits: async (args: { sport: string; team: string }) => {
      const cacheKey = `splits:${args.sport}:${args.team}`;
      const cached = toolResultCache.get(cacheKey);
      if (cached) return cached;

      const result = await getSituationalSplits(supabase, args.sport, args.team);
      if (!result.error) toolResultCache.set(cacheKey, result, getTTLForTool('get_situational_splits'));
      return result;
    },

    get_elo_ratings: async (args: { sport: string }) => {
      const cacheKey = `elo:${args.sport}`;
      const cached = toolResultCache.get(cacheKey);
      if (cached) return cached;

      const full = await getEloRatings(supabase, args.sport);
      // The full ranking (allTeams) is for internal lookups; the model sees the display slice
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { allTeams: _allTeams, ...result } = full as typeof full & { allTeams?: unknown };
      if (!result.error) toolResultCache.set(cacheKey, result, 30 * 60_000); // 30 min — Elo changes slowly
      return result;
    },

    predict_matchup: async (args: { sport: string; team_1: string; team_2: string; neutral_site?: boolean }) => {
      const cacheKey = `predict:${args.sport}:${args.team_1}:${args.team_2}`;
      const cached = toolResultCache.get(cacheKey);
      if (cached) return cached;

      const result = await predictMatchup(supabase, args.sport, args.team_1, args.team_2, args.neutral_site ?? false);
      if (!result.error) toolResultCache.set(cacheKey, result, 15 * 60_000);
      return result;
    },

    detect_trends: async (args: { sport: string; team: string }) => {
      const cacheKey = `trends:${args.sport}:${args.team}`;
      const cached = toolResultCache.get(cacheKey);
      if (cached) return cached;

      const result = await detectTrends(supabase, args.sport, args.team);
      if (!result.error) toolResultCache.set(cacheKey, result, getTTLForTool('detect_trends'));
      return result;
    },

    // ==================== Briefings ====================
    get_day_briefings: async (args: { sport: string; date?: string }) => {
      const cacheKey = `briefings:${args.sport}:${args.date || 'today'}`;
      const cached = toolResultCache.get(cacheKey);
      if (cached) return cached;

      const result = await generateDayBriefings(supabase, args.sport, args.date);
      if (!result.error) toolResultCache.set(cacheKey, result, 10 * 60_000);
      return result;
    },

    get_single_briefing: async (args: { sport: string; game_id: string }) => {
      const cacheKey = `briefing:${args.sport}:${args.game_id}`;
      const cached = toolResultCache.get(cacheKey);
      if (cached) return cached;

      const result = await generateSingleBriefing(supabase, args.sport, args.game_id);
      if (!result.error) toolResultCache.set(cacheKey, result, 10 * 60_000);
      return result;
    },

    // ==================== Predictions ====================
    get_prediction_record: async (args: { sport?: string }) => {
      await refreshTrackedResults(supabase, args.sport);
      return getPredictionRecord(supabase, args.sport);
    },

    // ==================== Aggregated Odds ====================
    get_aggregated_odds: async (args: { sport: string; date?: string }) => {
      const cacheKey = `agg_odds:${args.sport}:${args.date || 'today'}`;
      const cached = toolResultCache.get(cacheKey);
      if (cached) return cached;

      const result = await getAggregatedOddsForDay(supabase, args.sport, args.date);
      if (!result.error) toolResultCache.set(cacheKey, result, 5 * 60_000);
      return result;
    },

    // ==================== Daily Digest ====================
    get_daily_digest: async (args: { sport?: string }) => {
      if (!args.sport) return getMultiSportDigest(supabase);

      const cacheKey = `digest:${args.sport}`;
      const cached = toolResultCache.get(cacheKey);
      if (cached) return cached;

      const result = await generateDailyDigest(supabase, args.sport);
      if (!('error' in result)) toolResultCache.set(cacheKey, result, 10 * 60_000);
      return result;
    },

    // ==================== Comparison & Simulation ====================
    compare_teams: async (args: { sport: string; team_1: string; team_2: string }) => {
      const cacheKey = `compare:${args.sport}:${args.team_1}:${args.team_2}`;
      const cached = toolResultCache.get(cacheKey);
      if (cached) return cached;

      const result = await compareTeams(supabase, args.sport, args.team_1, args.team_2);
      if (!result.error) toolResultCache.set(cacheKey, result, 15 * 60_000);
      return result;
    },

    get_team_dashboard: async (args: { sport: string; team: string; team_id?: number; competition_id?: number; sample_size?: number }) => {
      const cacheKey = `team-dashboard:${args.sport}:${args.team}:${args.team_id || ''}:${args.competition_id || ''}:${args.sample_size || ''}`;
      const cached = toolResultCache.get(cacheKey);
      if (cached) return cached;

      const result = await getTeamDashboard(supabase, args);
      if (!('error' in result)) toolResultCache.set(cacheKey, result, 10 * 60_000);
      return result;
    },

    simulate_season: async (args: { sport: string; simulations?: number }) => {
      const cacheKey = `sim:${args.sport}`;
      const cached = toolResultCache.get(cacheKey);
      if (cached) return cached;

      const result = await simulateSeason(supabase, args.sport, args.simulations);
      if (!result.error) toolResultCache.set(cacheKey, result, 30 * 60_000);
      return result;
    },

    // ==================== Convince Me ====================
    convince_me: async (args: { sport: string; team: string; will_win: boolean; opponent?: string }) => {
      return convinceMe(supabase, args.sport, args.team, args.will_win, args.opponent);
    },

    // ==================== March Madness ====================
    get_march_madness_bracket: async () => {
      const cacheKey = 'mm:bracket';
      const cached = toolResultCache.get(cacheKey);
      if (cached) return cached;
      const result = await getMarchMadnessBracket(supabase);
      if (!result.error) toolResultCache.set(cacheKey, result, 2 * 60_000); // 2 min — tournament moves fast
      return result;
    },

    get_march_madness_upsets: async () => {
      const cacheKey = 'mm:upsets';
      const cached = toolResultCache.get(cacheKey);
      if (cached) return cached;
      const result = await getMarchMadnessUpsets(supabase);
      if (!result.error) toolResultCache.set(cacheKey, result, 2 * 60_000);
      return result;
    },

    get_march_madness_cinderellas: async () => {
      const cacheKey = 'mm:cinderellas';
      const cached = toolResultCache.get(cacheKey);
      if (cached) return cached;
      const result = await getCinderellaTracker(supabase);
      if (!result.error) toolResultCache.set(cacheKey, result, 5 * 60_000);
      return result;
    },

    get_march_madness_predictions: async (args: { date?: string }) => {
      const cacheKey = `mm:predictions:${args.date || 'today'}`;
      const cached = toolResultCache.get(cacheKey);
      if (cached) return cached;
      const result = await getMarchMadnessPredictions(supabase, args.date);
      if (!result.error) toolResultCache.set(cacheKey, result, 10 * 60_000);
      return result;
    },

    get_march_madness_recap: async (args: { date?: string }) => {
      const cacheKey = `mm:recap:${args.date || 'today'}`;
      const cached = toolResultCache.get(cacheKey);
      if (cached) return cached;
      const result = await getMarchMadnessRecap(supabase, args.date);
      if (!result.error) toolResultCache.set(cacheKey, result, 2 * 60_000);
      return result;
    },

    get_march_madness_stats: async () => {
      const cacheKey = 'mm:stats';
      const cached = toolResultCache.get(cacheKey);
      if (cached) return cached;
      const result = await getMarchMadnessStats(supabase);
      if (!result.error) toolResultCache.set(cacheKey, result, 5 * 60_000);
      return result;
    },

    // ==================== Tournament Analytics ====================
    get_tournament_profiles: async () => {
      const cacheKey = 'mm:profiles';
      const cached = toolResultCache.get(cacheKey);
      if (cached) return cached;
      const result = await buildTournamentProfiles(supabase);
      if (!result.error) toolResultCache.set(cacheKey, result, 30 * 60_000); // 30 min — profiles change slowly
      return result;
    },

    get_team_tournament_profile: async (args: { team: string }) => {
      const cacheKey = `mm:profile:${args.team}`;
      const cached = toolResultCache.get(cacheKey);
      if (cached) return cached;
      const result = await getTeamTournamentProfile(supabase, args.team);
      if (!result.error) toolResultCache.set(cacheKey, result, 30 * 60_000);
      return result;
    },

    simulate_bracket: async (args: { simulations?: number }) => {
      const cacheKey = `mm:sim:${args.simulations || 1000}`;
      const cached = toolResultCache.get(cacheKey);
      if (cached) return cached;
      const result = await simulateBracket(supabase, args.simulations);
      if (!result.error) toolResultCache.set(cacheKey, result, 15 * 60_000);
      return result;
    },

    // ============================================================
    // Advanced Analytics (Moneyball Engine)
    // ============================================================

    get_advanced_stats: async (args: { sport: string; team: string }) => {
      const cacheKey = `adv:${args.sport}:${args.team}`;
      const cached = toolResultCache.get(cacheKey);
      if (cached) return cached;

      let result;
      switch (args.sport) {
        case 'nba':
        case 'ncaab': {
          const { getNBAAdvancedStats } = await import('./metrics/nba');
          result = await getNBAAdvancedStats(supabase, args.team);
          break;
        }
        case 'nfl':
        case 'cfb': {
          const { getNFLAdvancedStats } = await import('./metrics/nfl');
          result = await getNFLAdvancedStats(supabase, args.team);
          break;
        }
        case 'mlb': {
          const { getMLBAdvancedStats } = await import('./metrics/mlb');
          result = await getMLBAdvancedStats(supabase, args.team);
          break;
        }
        case 'soccer': {
          result = await getSoccerTeamProcessProfile(supabase, { team: args.team });
          break;
        }
        case 'nhl': {
          const { getNHLAdvancedStats } = await import('./metrics/hockey');
          result = await getNHLAdvancedStats(supabase, args.team);
          break;
        }
        default:
          result = { error: `Advanced stats not available for sport: ${args.sport}` };
      }

      if (result && !('error' in result)) toolResultCache.set(cacheKey, result, 15 * 60_000);
      return result;
    },

    get_market_odds: async (args: { sport: string }) => {
      const cacheKey = `market:${args.sport}`;
      const cached = toolResultCache.get(cacheKey);
      if (cached) return cached;

      const { getMarketOdds } = await import('./odds-engine');
      const result = await getMarketOdds(args.sport);
      if (!('error' in result)) {
        toolResultCache.set(cacheKey, result, 5 * 60_000);
        // Capture odds snapshot for line movement tracking (zero extra API calls)
        try {
          const { captureOddsBatch } = await import('./line-movement');
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const events = (result as any).games || (result as any).events || [];
          if (events.length > 0) captureOddsBatch(supabase, args.sport, events).catch(() => {});
        } catch { /* snapshot is optional */ }
      }
      return result;
    },

    find_value_opportunities: async (args: { sport: string }) => {
      const { scanForValue } = await import('./odds-engine');
      const result = await scanForValue(supabase, args.sport);
      if (!('error' in result)) {
        await Promise.all(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          result.opportunities.map(async (opportunity: any) => {
            if (!opportunity.gameId || !opportunity.gameDate || opportunity.valueSide === 'none') return;
            const ev = opportunity.valueSide === 'home'
              ? opportunity.homeEV
              : opportunity.awayEV;
            const kelly = opportunity.valueSide === 'home'
              ? opportunity.homeKelly
              : opportunity.awayKelly;
            const bestLine = opportunity.valueSide === 'home'
              ? opportunity.bestLine?.home
              : opportunity.bestLine?.away;
            const edge = opportunity.valueSide === 'home'
              ? opportunity.comparison.homeEdge
              : opportunity.comparison.awayEdge;
            const marketProb = opportunity.valueSide === 'home'
              ? opportunity.market.homeWinProb
              : opportunity.market.awayWinProb;
            const modelProb = opportunity.valueSide === 'home'
              ? opportunity.model.homeWinProb
              : opportunity.model.awayWinProb;

            if (!ev || !kelly || !bestLine) return;

            await logValueEdge(supabase, {
              sport: args.sport,
              gameId: opportunity.gameId,
              homeTeam: opportunity.homeTeam,
              awayTeam: opportunity.awayTeam,
              gameDate: opportunity.gameDate,
              valueSide: opportunity.valueSide,
              modelProb,
              marketProb,
              edge,
              ev: ev.evPercent,
              bestOdds: bestLine.odds,
              kellyFraction: kelly.fullKelly * 100,
              timestamp: new Date().toISOString(),
            });
          }),
        );
      }
      return result;
    },

    get_model_probability: async (args: { sport: string; home_team: string; away_team: string }) => {
      const cacheKey = `model:${args.sport}:${args.home_team}:${args.away_team}`;
      const cached = toolResultCache.get(cacheKey);
      if (cached) return cached;

      // Fetch market odds so the ensemble actually includes them
      let marketHomeProb: number | undefined;
      try {
        const { getGameOdds, toOddsSport } = await import('./the-odds-api');
        const oddsSport = toOddsSport(args.sport);
        if (oddsSport) {
          const odds = await getGameOdds(oddsSport, args.home_team, args.away_team);
          if (odds) marketHomeProb = odds.homeWinProb;
        }
      } catch {
        // Odds unavailable — predictor falls back to Elo + regression
      }

      const { predictGame } = await import('./model');
      const result = await predictGame(supabase, args.sport, args.home_team, args.away_team, marketHomeProb);
      if (!('error' in result)) {
        toolResultCache.set(cacheKey, result, 5 * 60_000);
        await trackPredictionIfPossible(supabase, args.sport, args.home_team, args.away_team, result);
      }
      return result;
    },

    get_prediction_calibration: async (args: { sport?: string }) => {
      await refreshTrackedResults(supabase, args.sport);
      return await getPredictionRecord(supabase, args.sport);
    },

    run_scoring_simulation: async (args: { sport: string; home_team: string; away_team: string; league_code?: string }) => {
      const cacheKey = `sim:${args.sport}:${args.home_team}:${args.away_team}`;
      const cached = toolResultCache.get(cacheKey);
      if (cached) return cached;

      let result;
      switch (args.sport) {
        case 'soccer': {
          const { simulateSoccerMatch } = await import('./metrics/soccer');
          if (!args.league_code) return { error: 'league_code is required for soccer simulations.' };
          result = await simulateSoccerMatch(supabase, args.home_team, args.away_team, args.league_code);
          break;
        }
        case 'nhl': {
          const { simulateNHLGame } = await import('./metrics/hockey');
          result = await simulateNHLGame(supabase, args.home_team, args.away_team);
          break;
        }
        case 'mlb': {
          const { simulateMLBGame } = await import('./metrics/mlb');
          result = await simulateMLBGame(supabase, args.home_team, args.away_team);
          break;
        }
        default:
          result = { error: `Scoring simulation works best for soccer, hockey, and baseball. For ${args.sport}, use get_model_probability instead.` };
      }

      if (result && !('error' in result)) toolResultCache.set(cacheKey, result, 15 * 60_000);
      return result;
    },

    get_schedule_factors: async (args: { sport: string; team: string }) => {
      const cacheKey = `sched:${args.sport}:${args.team}`;
      const cached = toolResultCache.get(cacheKey);
      if (cached) return cached;

      const { getScheduleFactors } = await import('./metrics/common');
      const result = await getScheduleFactors(supabase, args.sport, args.team);
      if (!('error' in result)) toolResultCache.set(cacheKey, result, 30 * 60_000);
      return result;
    },

    get_pitcher_projection: async (args: { pitcher_name: string }) => {
      const query = String(args.pitcher_name || '').trim().toLowerCase();
      if (!query) return { error: 'pitcher_name is required.' };

      // The projection dataset (game logs + probables) is heavy — build the
      // tracker once and cache it; refreshed by scripts/backfill-mlb-pitchers.mjs
      const dataKey = 'pitcherproj:data';
      let data = toolResultCache.get(dataKey) as {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        tracker: any;
        nameToId: Map<string, number>;
        teamNames: Map<number, string>;
      } | undefined;

      if (!data) {
        const { fetchAllRows } = await import('./supabase-utils');
        const { PitcherProjectionTracker } = await import('./projections');
        const [logsResult, probablesResult] = await Promise.all([
          fetchAllRows(supabase, 'mili_mlb_pitcher_gamelogs',
            'pitcher_id, game_pk, game_date, ip_outs, so, bf, gs',
            q => q.order('game_date', { ascending: true }).order('pitcher_id', { ascending: true })),
          fetchAllRows(supabase, 'mili_mlb_probables',
            'game_pk, game_date, home_team_id, away_team_id, home_prob_id, home_prob_name, away_prob_id, away_prob_name, home_team_name, away_team_name',
            q => q.order('game_date', { ascending: true })),
        ]);
        if (logsResult.error || !logsResult.data?.length) {
          return { error: 'Pitcher projection data unavailable — run scripts/backfill-mlb-pitchers.mjs.' };
        }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const appearances = (logsResult.data as any[]).map(r => ({
          pitcherId: r.pitcher_id, gamePk: r.game_pk, date: r.game_date,
          ipOuts: r.ip_outs ?? 0, so: r.so ?? 0, bf: r.bf ?? 0, gs: r.gs ?? 0,
        }));
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const probables = (probablesResult.data as any[] || []).map(r => ({
          gamePk: r.game_pk, date: r.game_date,
          homeTeamId: r.home_team_id, awayTeamId: r.away_team_id,
          homeProbId: r.home_prob_id, awayProbId: r.away_prob_id,
        }));
        const tracker = new PitcherProjectionTracker(appearances, probables);
        tracker.advanceTo('9999-12-31'); // consume all history

        const nameToId = new Map<string, number>();
        const teamNames = new Map<number, string>();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        for (const r of probablesResult.data as any[] || []) {
          if (r.home_prob_id && r.home_prob_name) nameToId.set(r.home_prob_name.toLowerCase(), r.home_prob_id);
          if (r.away_prob_id && r.away_prob_name) nameToId.set(r.away_prob_name.toLowerCase(), r.away_prob_id);
          if (r.home_team_id && r.home_team_name) teamNames.set(r.home_team_id, r.home_team_name);
          if (r.away_team_id && r.away_team_name) teamNames.set(r.away_team_id, r.away_team_name);
        }
        data = { tracker, nameToId, teamNames };
        toolResultCache.set(dataKey, data, 30 * 60_000);
      }

      // Resolve the pitcher by name
      const matches = Array.from(data.nameToId.entries())
        .filter(([name]) => name.includes(query) || query.includes(name));
      if (matches.length === 0) {
        return { error: `No starting pitcher matching "${args.pitcher_name}" in the projection data.` };
      }
      if (matches.length > 1 && new Set(matches.map(([, id]) => id)).size > 1) {
        return { error: `Ambiguous pitcher name "${args.pitcher_name}"`, candidates: matches.slice(0, 5).map(([name]) => name) };
      }
      const [pitcherName, pitcherId] = matches[0];

      // Upcoming start: today's/tomorrow's live schedule (announced probables)
      let opponentTeamId: number | null = null;
      let upcomingStart: { date: string; opponent: string; isHome: boolean } | null = null;
      try {
        const today = new Date().toISOString().slice(0, 10);
        const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
        for (const date of [today, tomorrow]) {
          const schedule = await fetchMLBSchedule(date);
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          for (const game of (schedule?.games as any[]) || []) {
            if (game.away?.probablePitcher?.id === pitcherId) {
              opponentTeamId = game.home?.teamId ?? null;
              upcomingStart = { date, opponent: game.home?.name ?? 'unknown', isHome: false };
            } else if (game.home?.probablePitcher?.id === pitcherId) {
              opponentTeamId = game.away?.teamId ?? null;
              upcomingStart = { date, opponent: game.away?.name ?? 'unknown', isHome: true };
            }
            if (upcomingStart) break;
          }
          if (upcomingStart) break;
        }
      } catch {
        // Live schedule unavailable — project vs league-average opponent
      }

      const projection = data.tracker.project(pitcherId, opponentTeamId);
      if (!projection) {
        return { error: `Not enough starts on record to project ${pitcherName} (needs 5+).` };
      }

      return {
        pitcher: pitcherName,
        upcomingStart: upcomingStart ?? 'No confirmed probable start today/tomorrow — projection assumes a league-average opponent.',
        projectedStrikeouts: Math.round(projection.projectedK * 10) / 10,
        projectedInnings: Math.round((projection.projectedOuts / 3) * 10) / 10,
        expectedBattersFaced: Math.round(projection.expectedBF * 10) / 10,
        opponentStrikeoutFactor: Math.round(projection.opponentFactor * 1000) / 1000,
        strikeoutOverProbabilities: Object.fromEntries(
          Object.entries(projection.overProbabilities as Record<string, number>)
            .map(([line, p]) => [`over_${line}`, `${(Number(p) * 100).toFixed(1)}%`]),
        ),
        basedOnStarts: projection.priorStarts,
        method: 'Marcel-class shrunk rates, recency-weighted, opponent-adjusted. Walk-forward measured: K MAE 1.80 vs 1.82 naive / 2.11 league; over-probabilities calibrated within 2 points (qa/projections).',
      };
    },

    get_hitter_projection: async (args: { hitter_name: string }) => {
      const query = String(args.hitter_name || '').trim().toLowerCase();
      if (!query) return { error: 'hitter_name is required.' };

      const dataKey = 'hitterproj:data';
      let data = toolResultCache.get(dataKey) as {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        tracker: any;
        nameToId: Map<string, number>;
        teamByBatter: Map<number, number>;
        pitcherHand: Map<number, string>;
      } | undefined;

      if (!data) {
        const { fetchAllRows } = await import('./supabase-utils');
        const { HitterProjectionTracker } = await import('./projections');
        const [logsResult, probablesResult, playersResult] = await Promise.all([
          fetchAllRows(supabase, 'mili_mlb_hitter_gamelogs',
            'batter_id, game_pk, game_date, team_id, pa, h, doubles, triples, hr',
            q => q.order('game_date', { ascending: true }).order('batter_id', { ascending: true })),
          fetchAllRows(supabase, 'mili_mlb_probables',
            'game_pk, game_date, home_team_id, away_team_id, home_prob_id, away_prob_id',
            q => q.order('game_date', { ascending: true })),
          fetchAllRows(supabase, 'mili_mlb_players',
            'player_id, full_name, pitch_hand',
            q => q.order('player_id', { ascending: true })),
        ]);
        if (logsResult.error || !logsResult.data?.length) {
          return { error: 'Hitter projection data unavailable — run scripts/backfill-mlb-hitters.mjs.' };
        }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const appearances = (logsResult.data as any[]).map(r => ({
          batterId: r.batter_id, gamePk: r.game_pk, date: r.game_date,
          teamId: r.team_id, pa: r.pa ?? 0, hits: r.h ?? 0,
          singles: Math.max(0, (r.h ?? 0) - (r.doubles ?? 0) - (r.triples ?? 0) - (r.hr ?? 0)),
          totalBases: (r.h ?? 0) + (r.doubles ?? 0) + 2 * (r.triples ?? 0) + 3 * (r.hr ?? 0),
          homeRuns: r.hr ?? 0,
        }));
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const probables = (probablesResult.data as any[] || []).map(r => ({
          gamePk: r.game_pk, date: r.game_date,
          homeTeamId: r.home_team_id, awayTeamId: r.away_team_id,
          homeProbId: r.home_prob_id, awayProbId: r.away_prob_id,
        }));
        const pitcherHand = new Map<number, string>();
        const nameToId = new Map<string, number>();
        const batterIds = new Set(appearances.map(a => a.batterId));
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        for (const r of playersResult.data as any[] || []) {
          if (r.pitch_hand) pitcherHand.set(r.player_id, r.pitch_hand);
          if (r.full_name && batterIds.has(r.player_id)) {
            nameToId.set(r.full_name.toLowerCase(), r.player_id);
          }
        }
        const teamByBatter = new Map<number, number>();
        for (const appearance of appearances) {
          if (appearance.teamId != null) teamByBatter.set(appearance.batterId, appearance.teamId);
        }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const tracker = new HitterProjectionTracker(appearances, probables, pitcherHand as any);
        tracker.advanceTo('9999-12-31');
        data = { tracker, nameToId, teamByBatter, pitcherHand };
        toolResultCache.set(dataKey, data, 30 * 60_000);
      }

      const matches = Array.from(data.nameToId.entries())
        .filter(([name]) => name.includes(query) || query.includes(name));
      if (matches.length === 0) {
        return { error: `No hitter matching "${args.hitter_name}" in the projection data (50+ PA hitters).` };
      }
      if (matches.length > 1 && new Set(matches.map(([, id]) => id)).size > 1) {
        return { error: `Ambiguous hitter name "${args.hitter_name}"`, candidates: matches.slice(0, 5).map(([name]) => name) };
      }
      const [hitterName, batterId] = matches[0];

      // Opposing probable starter for the hitter's next game (live schedule)
      let opposingStarterId: number | null = null;
      let upcomingGame: { date: string; opponent: string; starter: string | null } | null = null;
      const teamId = data.teamByBatter.get(batterId);
      if (teamId != null) {
        try {
          const today = new Date().toISOString().slice(0, 10);
          const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
          for (const date of [today, tomorrow]) {
            const schedule = await fetchMLBSchedule(date);
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            for (const game of (schedule?.games as any[]) || []) {
              if (game.home?.teamId === teamId && game.away?.probablePitcher?.id) {
                opposingStarterId = game.away.probablePitcher.id;
                upcomingGame = { date, opponent: game.away?.name ?? 'unknown', starter: game.away.probablePitcher.name ?? null };
              } else if (game.away?.teamId === teamId && game.home?.probablePitcher?.id) {
                opposingStarterId = game.home.probablePitcher.id;
                upcomingGame = { date, opponent: game.home?.name ?? 'unknown', starter: game.home.probablePitcher.name ?? null };
              }
              if (upcomingGame) break;
            }
            if (upcomingGame) break;
          }
        } catch {
          // Live schedule unavailable — overall rates
        }
      }

      const projection = data.tracker.project(batterId, opposingStarterId);
      if (!projection) {
        return { error: `Not enough games on record to project ${hitterName} (needs 15+).` };
      }

      const pct = (p: number) => `${(p * 100).toFixed(1)}%`;
      return {
        hitter: hitterName,
        upcomingGame: upcomingGame ?? 'No confirmed game/probable starter today/tomorrow — overall rates used.',
        vsHand: projection.vsHand ?? 'overall',
        expectedPlateAppearances: Math.round(projection.expectedPA * 10) / 10,
        projectedHits: Math.round(projection.projectedHits * 100) / 100,
        projectedTotalBases: Math.round(projection.projectedTotalBases * 100) / 100,
        projectedHomeRuns: Math.round(projection.projectedHomeRuns * 100) / 100,
        propProbabilities: {
          over_0_5_hits: pct(projection.overProbabilities.hits_0_5),
          over_1_5_hits: pct(projection.overProbabilities.hits_1_5),
          over_1_5_total_bases: pct(projection.overProbabilities.totalBases_1_5),
          home_run: pct(projection.overProbabilities.homeRun),
        },
        basedOnGames: projection.priorGames,
        method: 'Per-PA shrunk rates x expected PA, recency-weighted, platoon-adjusted vs the opposing starter\'s hand. Walk-forward measured vs naive baselines (qa/projections).',
      };
    },

    get_strength_of_schedule: async (args: { sport: string; team: string }) => {
      const cacheKey = `sos:${args.sport}:${args.team}`;
      const cached = toolResultCache.get(cacheKey);
      if (cached) return cached;

      const { getStrengthOfSchedule } = await import('./metrics/common');
      const result = await getStrengthOfSchedule(supabase, args.sport, args.team);
      if (!('error' in result)) toolResultCache.set(cacheKey, result, 30 * 60_000);
      return result;
    },

    // ============================================================
    // Moneyball Engine — Player Impact, Line Movement, Performance
    // ============================================================

    get_player_impact: async (args: { sport: string; team: string; opponent?: string }) => {
      const cacheKey = `impact:${args.sport}:${args.team}`;
      const cached = toolResultCache.get(cacheKey);
      if (cached) return cached;

      const { getPlayerImpact } = await import('./player-impact');
      const result = await getPlayerImpact(supabase, args.sport, args.team, args.opponent);
      if (!('error' in result)) toolResultCache.set(cacheKey, result, 15 * 60_000); // 15 min
      return result;
    },

    get_line_movement: async (args: { sport: string; game_id?: string }) => {
      const cacheKey = `linemove:${args.sport}:${args.game_id || 'all'}`;
      const cached = toolResultCache.get(cacheKey);
      if (cached) return cached;

      const { getLineMovement } = await import('./line-movement');
      const result = await getLineMovement(supabase, args.sport, args.game_id);
      if (!('error' in result)) toolResultCache.set(cacheKey, result, 5 * 60_000); // 5 min (odds move fast)
      return result;
    },

    get_value_record: async (args: { sport?: string }) => {
      const cacheKey = `valrec:${args.sport || 'all'}`;
      const cached = toolResultCache.get(cacheKey);
      if (cached) return cached;

      await refreshTrackedResults(supabase, args.sport);
      const result = await getValueRecord(supabase, args.sport);
      if (!('error' in result)) toolResultCache.set(cacheKey, result, 30 * 60_000);
      return result;
    },

    get_model_performance: async (args: { sport?: string }) => {
      const cacheKey = `perf:${args.sport || 'all'}`;
      const cached = toolResultCache.get(cacheKey);
      if (cached) return cached;

      // Combine prediction record + value record + calibration
      await refreshTrackedResults(supabase, args.sport);
      const [predRecord, valRecord] = await Promise.all([
        getPredictionRecord(supabase, args.sport),
        getValueRecord(supabase, args.sport),
      ]);

      const result = {
        predictions: 'error' in predRecord ? null : predRecord,
        valueEdges: 'error' in valRecord ? null : valRecord,
        summary: buildPerformanceSummary(predRecord, valRecord),
      };

      toolResultCache.set(cacheKey, result, 30 * 60_000);
      return result;
    },
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function buildPerformanceSummary(predRecord: any, valRecord: any): string {
  const parts: string[] = [];

  if (predRecord && !('error' in predRecord)) {
    const acc = predRecord.overall?.accuracy;
    const brier = predRecord.calibration?.brierScore;
    if (acc != null) parts.push(`Prediction accuracy: ${acc}%`);
    if (brier != null) parts.push(`Brier score: ${brier} (${brier < 0.2 ? 'excellent' : brier < 0.25 ? 'good' : 'needs work'})`);
    if (predRecord.overall?.total) parts.push(`Total predictions: ${predRecord.overall.total}`);
  }

  if (valRecord && !('error' in valRecord)) {
    if (valRecord.hitRate) parts.push(`Value edge hit rate: ${valRecord.hitRate}%`);
    if (valRecord.avgEV) parts.push(`Average EV: ${valRecord.avgEV > 0 ? '+' : ''}${valRecord.avgEV}%`);
    if (valRecord.total) parts.push(`Total edges tracked: ${valRecord.total} (${valRecord.wins}W-${valRecord.losses}L, ${valRecord.pending} pending)`);
  }

  return parts.length > 0
    ? parts.join(' | ')
    : 'No performance data yet — predictions and value edges need to accumulate before metrics are meaningful.';
}
