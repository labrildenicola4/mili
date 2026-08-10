// Cross-sport advanced metrics
// Strength of Schedule, rest days, travel, regression detection
// Derived from espn_games_cache data

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SupabaseClient = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type GameRecord = any;

import { mean, stdDev, welchTTest, percentileRank } from '../math';
import { fetchAllRows } from '../supabase-utils';
import { getSeasonWindow } from '../season';

const SPORT_TYPE_MAP: Record<string, string> = {
  nba: 'basketball_nba',
  nfl: 'football_nfl',
  mlb: 'baseball',
  ncaab: 'basketball',
  cfb: 'football_college',
  nhl: 'hockey_nhl',
};

// ============================================================
// Pythagorean Expectation (per sport)
// ============================================================

/** Sport-specific Pythagorean exponents (empirically derived) */
const PYTHAGOREAN_EXPONENTS: Record<string, number> = {
  nba: 16.5,       // Modern NBA (Daryl Morey's research)
  nfl: 2.37,       // Pro-Football-Reference
  mlb: 1.83,       // Bill James original
  ncaab: 11.5,     // College basketball
  cfb: 2.37,       // Same as NFL
  nhl: 2.05,       // Hockey-Reference
};

export interface PythagoreanResult {
  team: string;
  sport: string;
  actualWins: number;
  actualLosses: number;
  pointsFor: number;
  pointsAgainst: number;
  pythagoreanWinPct: number;
  expectedWins: number;
  expectedLosses: number;
  luck: number;              // Actual wins - Expected wins (positive = lucky)
  luckRating: string;        // 'very lucky' | 'lucky' | 'neutral' | 'unlucky' | 'very unlucky'
  regressionCandidate: boolean;
}

/**
 * Pythagorean expectation: expected win% = PF^exp / (PF^exp + PA^exp)
 *
 * Bill James (baseball) → extended to all sports with sport-specific exponents
 * A team with +luck is expected to regress (win fewer games going forward)
 * A team with -luck is expected to improve
 */
export function pythagoreanExpectation(
  pointsFor: number,
  pointsAgainst: number,
  gamesPlayed: number,
  sport: string,
): { winPct: number; expectedWins: number } {
  const exp = PYTHAGOREAN_EXPONENTS[sport] || 2.0;
  const pfExp = Math.pow(pointsFor, exp);
  const paExp = Math.pow(pointsAgainst, exp);
  const winPct = pfExp / (pfExp + paExp);
  return {
    winPct: Math.round(winPct * 1000) / 1000,
    expectedWins: Math.round(winPct * gamesPlayed * 10) / 10,
  };
}

/**
 * Full Pythagorean analysis for a team
 */
export async function getPythagoreanAnalysis(
  supabase: SupabaseClient,
  sport: string,
  teamName: string,
): Promise<PythagoreanResult | { error: string }> {
  const sportType = SPORT_TYPE_MAP[sport];
  if (!sportType) return { error: `Unknown sport: ${sport}` };

  const season = getSeasonWindow(sport);
  const { data: games, error } = await supabase
    .from('espn_games_cache')
    .select('home_team_name, home_score, away_score')
    .eq('sport_type', sportType)
    .eq('status', 'final')
    .gte('game_date', season.start)
    .or(`home_team_name.ilike.%${teamName}%,away_team_name.ilike.%${teamName}%`);

  if (error) return { error: error.message };
  if (!games?.length) return { error: 'No games found.' };

  let wins = 0, losses = 0, pf = 0, pa = 0;

  for (const g of games as GameRecord[]) {
    const isHome = (g.home_team_name || '').toLowerCase().includes(teamName.toLowerCase());
    const teamScore = isHome ? (g.home_score ?? 0) : (g.away_score ?? 0);
    const oppScore = isHome ? (g.away_score ?? 0) : (g.home_score ?? 0);

    pf += teamScore;
    pa += oppScore;
    if (teamScore > oppScore) wins++;
    else losses++;
  }

  const total = wins + losses;
  const { winPct, expectedWins } = pythagoreanExpectation(pf, pa, total, sport);
  const luck = Math.round((wins - expectedWins) * 10) / 10;

  const luckRating = luck >= 4 ? 'very lucky'
    : luck >= 2 ? 'lucky'
    : luck <= -4 ? 'very unlucky'
    : luck <= -2 ? 'unlucky'
    : 'neutral';

  return {
    team: teamName,
    sport,
    actualWins: wins,
    actualLosses: losses,
    pointsFor: pf,
    pointsAgainst: pa,
    pythagoreanWinPct: winPct,
    expectedWins,
    expectedLosses: Math.round((total - expectedWins) * 10) / 10,
    luck,
    luckRating,
    regressionCandidate: Math.abs(luck) >= 3,
  };
}

// ============================================================
// 2nd-Order Strength of Schedule
// ============================================================

export interface SOSResult {
  team: string;
  sport: string;
  firstOrderSOS: number;    // Average opponent win%
  secondOrderSOS: number;   // Average opponent's opponent win%
  combinedSOS: number;      // Weighted: 67% first-order + 33% second-order
  rank: number;
  totalTeams: number;
  interpretation: string;
}

/**
 * Compute 2nd-order Strength of Schedule
 * 1st order: average win% of all opponents played
 * 2nd order: average win% of opponents' opponents
 * Combined: 2/3 first-order + 1/3 second-order (NCAA RPI-style)
 */
export async function getStrengthOfSchedule(
  supabase: SupabaseClient,
  sport: string,
  teamName: string,
): Promise<SOSResult | { error: string }> {
  const sportType = SPORT_TYPE_MAP[sport];
  if (!sportType) return { error: `Unknown sport: ${sport}` };

  // Get ALL final games for the sport this season
  const season = getSeasonWindow(sport);
  const { data: allGames, error } = await fetchAllRows(
    supabase,
    'espn_games_cache',
    'home_team_name, away_team_name, home_score, away_score',
    (query) => query
      .eq('sport_type', sportType)
      .eq('status', 'final')
      .gte('game_date', season.start)
      .order('game_date', { ascending: true }),
  );

  if (error) return { error: error.message };
  if (!allGames?.length) return { error: 'No games found.' };

  // Build team records
  const records = new Map<string, { wins: number; losses: number; opponents: string[] }>();

  for (const g of allGames as GameRecord[]) {
    const home = g.home_team_name;
    const away = g.away_team_name;
    const homeWon = (g.home_score ?? 0) > (g.away_score ?? 0);

    if (!records.has(home)) records.set(home, { wins: 0, losses: 0, opponents: [] });
    if (!records.has(away)) records.set(away, { wins: 0, losses: 0, opponents: [] });

    const homeRec = records.get(home)!;
    const awayRec = records.get(away)!;

    homeRec.opponents.push(away);
    awayRec.opponents.push(home);

    if (homeWon) { homeRec.wins++; awayRec.losses++; }
    else { awayRec.wins++; homeRec.losses++; }
  }

  // Find the target team
  const teamKey = Array.from(records.keys()).find(k =>
    k.toLowerCase().includes(teamName.toLowerCase()));
  if (!teamKey) return { error: `Team "${teamName}" not found.` };

  const teamRecord = records.get(teamKey)!;

  // 1st order SOS: average opponent win%
  const oppWinPcts: number[] = [];
  for (const opp of teamRecord.opponents) {
    const oppRec = records.get(opp);
    if (oppRec) {
      const total = oppRec.wins + oppRec.losses;
      if (total > 0) oppWinPcts.push(oppRec.wins / total);
    }
  }
  const firstOrderSOS = oppWinPcts.length > 0 ? mean(oppWinPcts) : 0.5;

  // 2nd order SOS: average opponent's opponent win%
  const oppOppWinPcts: number[] = [];
  for (const opp of teamRecord.opponents) {
    const oppRec = records.get(opp);
    if (!oppRec) continue;
    for (const oppOpp of oppRec.opponents) {
      const ooRec = records.get(oppOpp);
      if (ooRec) {
        const total = ooRec.wins + ooRec.losses;
        if (total > 0) oppOppWinPcts.push(ooRec.wins / total);
      }
    }
  }
  const secondOrderSOS = oppOppWinPcts.length > 0 ? mean(oppOppWinPcts) : 0.5;

  // Combined (RPI-style weighting)
  const combinedSOS = 0.667 * firstOrderSOS + 0.333 * secondOrderSOS;

  // Rank against all teams
  const allCombinedSOS: { team: string; sos: number }[] = [];
  for (const [name, rec] of records) {
    const total = rec.wins + rec.losses;
    if (total < 5) continue; // Min games

    const oWP: number[] = [];
    for (const o of rec.opponents) {
      const oR = records.get(o);
      if (oR) { const t = oR.wins + oR.losses; if (t > 0) oWP.push(oR.wins / t); }
    }
    const sos1 = oWP.length > 0 ? mean(oWP) : 0.5;

    const ooWP: number[] = [];
    for (const o of rec.opponents) {
      const oR = records.get(o);
      if (!oR) continue;
      for (const oo of oR.opponents) {
        const ooR = records.get(oo);
        if (ooR) { const t = ooR.wins + ooR.losses; if (t > 0) ooWP.push(ooR.wins / t); }
      }
    }
    const sos2 = ooWP.length > 0 ? mean(ooWP) : 0.5;

    allCombinedSOS.push({ team: name, sos: 0.667 * sos1 + 0.333 * sos2 });
  }

  allCombinedSOS.sort((a, b) => b.sos - a.sos);
  const rank = allCombinedSOS.findIndex(t => t.team === teamKey) + 1;

  const interpretation = combinedSOS >= 0.55
    ? `Elite strength of schedule (top ${Math.round(rank / allCombinedSOS.length * 100)}%) — wins are highly credible.`
    : combinedSOS >= 0.50
    ? `Above-average schedule — opponents have a winning record overall.`
    : combinedSOS >= 0.45
    ? `Below-average schedule — record may be inflated by weaker competition.`
    : `Weak schedule — significant regression risk if facing tougher opponents.`;

  return {
    team: teamKey,
    sport,
    firstOrderSOS: Math.round(firstOrderSOS * 1000) / 1000,
    secondOrderSOS: Math.round(secondOrderSOS * 1000) / 1000,
    combinedSOS: Math.round(combinedSOS * 1000) / 1000,
    rank,
    totalTeams: allCombinedSOS.length,
    interpretation,
  };
}

// ============================================================
// Rest Days & Schedule Factors
// ============================================================

export interface ScheduleFactors {
  team: string;
  sport: string;
  nextGame: {
    opponent: string;
    date: string;
    isHome: boolean;
    restDays: number;
    opponentRestDays: number | null;
    restAdvantage: number | null;
  } | null;
  restDayPerformance: {
    restDays: number;
    games: number;
    wins: number;
    losses: number;
    winPct: number;
    avgMargin: number;
  }[];
  backToBackRecord: { wins: number; losses: number; winPct: number } | null;
  homeAwayGap: {
    homeWinPct: number;
    awayWinPct: number;
    gap: number;
    significant: boolean;
  };
}

/**
 * Analyze schedule factors: rest days, back-to-back, home/away efficiency
 */
export async function getScheduleFactors(
  supabase: SupabaseClient,
  sport: string,
  teamName: string,
): Promise<ScheduleFactors | { error: string }> {
  const sportType = SPORT_TYPE_MAP[sport];
  if (!sportType) return { error: `Unknown sport: ${sport}` };

  // Get all games (completed + scheduled) this season
  const season = getSeasonWindow(sport);
  const { data: allGames, error } = await supabase
    .from('espn_games_cache')
    .select('*')
    .eq('sport_type', sportType)
    .gte('game_date', season.start)
    .or(`home_team_name.ilike.%${teamName}%,away_team_name.ilike.%${teamName}%`)
    .order('game_date', { ascending: true });

  if (error) return { error: error.message };
  if (!allGames?.length) return { error: 'No games found.' };

  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

  // Separate completed and upcoming
  const completed = allGames.filter((g: GameRecord) => g.status === 'final');
  const upcoming = allGames.filter((g: GameRecord) =>
    g.status === 'scheduled' || g.status === 'pre');

  // Rest day analysis for completed games
  const restBuckets = new Map<number, { wins: number; losses: number; margins: number[] }>();

  for (let i = 0; i < completed.length; i++) {
    const g = completed[i];
    const isHome = (g.home_team_name || '').toLowerCase().includes(teamName.toLowerCase());
    const teamScore = isHome ? (g.home_score ?? 0) : (g.away_score ?? 0);
    const oppScore = isHome ? (g.away_score ?? 0) : (g.home_score ?? 0);
    const margin = teamScore - oppScore;
    const won = margin > 0;

    // Calculate rest days from previous game
    let restDays = 3; // Default for first game
    if (i > 0) {
      const prevDate = new Date(completed[i - 1].game_date);
      const thisDate = new Date(g.game_date);
      restDays = Math.round((thisDate.getTime() - prevDate.getTime()) / (1000 * 60 * 60 * 24));
    }

    // Cap at 5+ for bucketing
    const bucket = Math.min(restDays, 5);
    if (!restBuckets.has(bucket)) restBuckets.set(bucket, { wins: 0, losses: 0, margins: [] });
    const b = restBuckets.get(bucket)!;
    if (won) b.wins++; else b.losses++;
    b.margins.push(margin);
  }

  const restDayPerformance = Array.from(restBuckets.entries())
    .map(([days, data]) => ({
      restDays: days,
      games: data.wins + data.losses,
      wins: data.wins,
      losses: data.losses,
      winPct: Math.round(data.wins / (data.wins + data.losses) * 1000) / 10,
      avgMargin: Math.round(mean(data.margins) * 10) / 10,
    }))
    .sort((a, b) => a.restDays - b.restDays);

  // Back-to-back record (1 rest day)
  const b2b = restBuckets.get(1);
  const backToBackRecord = b2b ? {
    wins: b2b.wins,
    losses: b2b.losses,
    winPct: Math.round(b2b.wins / (b2b.wins + b2b.losses) * 1000) / 10,
  } : null;

  // Home/away split with significance test
  const homeScores: number[] = [];
  const awayScores: number[] = [];
  let homeWins = 0, homeLosses = 0, awayWins = 0, awayLosses = 0;

  for (const g of completed) {
    const isHome = (g.home_team_name || '').toLowerCase().includes(teamName.toLowerCase());
    const teamScore = isHome ? (g.home_score ?? 0) : (g.away_score ?? 0);
    const oppScore = isHome ? (g.away_score ?? 0) : (g.home_score ?? 0);
    const margin = teamScore - oppScore;

    if (isHome) {
      homeScores.push(margin);
      if (margin > 0) homeWins++; else homeLosses++;
    } else {
      awayScores.push(margin);
      if (margin > 0) awayWins++; else awayLosses++;
    }
  }

  const homeTotal = homeWins + homeLosses;
  const awayTotal = awayWins + awayLosses;
  const homeWinPct = homeTotal > 0 ? Math.round(homeWins / homeTotal * 1000) / 10 : 0;
  const awayWinPct = awayTotal > 0 ? Math.round(awayWins / awayTotal * 1000) / 10 : 0;

  let significant = false;
  if (homeScores.length >= 5 && awayScores.length >= 5) {
    const test = welchTTest(homeScores, awayScores);
    significant = test.significant;
  }

  // Next game info
  let nextGame: ScheduleFactors['nextGame'] = null;
  if (upcoming.length > 0) {
    const next = upcoming[0];
    const isHome = (next.home_team_name || '').toLowerCase().includes(teamName.toLowerCase());
    const opponent = isHome ? next.away_team_name : next.home_team_name;

    // Rest days since last completed game
    let restDays = 3;
    if (completed.length > 0) {
      const lastDate = new Date(completed[completed.length - 1].game_date);
      const nextDate = new Date(next.game_date);
      restDays = Math.round((nextDate.getTime() - lastDate.getTime()) / (1000 * 60 * 60 * 24));
    }

    nextGame = {
      opponent,
      date: next.game_date,
      isHome,
      restDays,
      opponentRestDays: null, // Would require opponent's schedule lookup
      restAdvantage: null,
    };
  }

  return {
    team: teamName,
    sport,
    nextGame,
    restDayPerformance,
    backToBackRecord,
    homeAwayGap: {
      homeWinPct,
      awayWinPct,
      gap: Math.round((homeWinPct - awayWinPct) * 10) / 10,
      significant,
    },
  };
}
