// Soccer Advanced Metrics
// Poisson match simulation, exact score probabilities, O/U analysis
// Derived from fixtures_cache + standings_cache data

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SupabaseClient = any;

import { poissonMatchGrid, poissonOverUnder, poissonPMF, mean } from '../math';
import { fetchAllRows } from '../supabase-utils';

// ============================================================
// Types
// ============================================================

export interface PoissonMatchResult {
  homeTeam: string;
  awayTeam: string;
  homeLambda: number;         // Expected goals for home team
  awayLambda: number;
  homeWinProb: number;        // P(home win)
  drawProb: number;           // P(draw)
  awayWinProb: number;        // P(away win)
  mostLikelyScore: { home: number; away: number; prob: number };
  topScores: { home: number; away: number; prob: number }[];
  overUnder: {
    line: number;
    over: number;
    under: number;
    push: number;
  }[];
  bttsYes: number;            // Both teams to score probability
  bttsNo: number;
  cleanSheetHome: number;     // P(away scores 0)
  cleanSheetAway: number;     // P(home scores 0)
}

export interface LeagueGoalStats {
  league: string;
  gamesAnalyzed: number;
  avgHomeGoals: number;
  avgAwayGoals: number;
  avgTotalGoals: number;
  homeWinPct: number;
  drawPct: number;
  awayWinPct: number;
  over25Pct: number;          // % of games with 3+ goals
  bttsYesPct: number;         // % of games where both teams scored
}

// ============================================================
// League goal averages
// ============================================================

/**
 * Compute league-wide goal averages from fixtures data
 */
export async function getLeagueGoalStats(
  supabase: SupabaseClient,
  leagueCode: string,
): Promise<LeagueGoalStats | { error: string }> {
  // Paginated: the largest league already holds 869 FT fixtures — one more
  // season of caching crosses PostgREST's 1000-row cap
  const { data: fixtures, error } = await fetchAllRows<{
    home_score: number | null; away_score: number | null; status: string;
  }>(
    supabase, 'fixtures_cache', 'home_score, away_score, status',
    q => q
      .eq('league_code', leagueCode)
      .eq('status', 'FT') // Full time only
      .order('match_date', { ascending: true }),
  );

  if (error) return { error: error.message };
  if (!fixtures?.length) return { error: `No completed fixtures for league ${leagueCode}.` };

  const homeGoals: number[] = [];
  const awayGoals: number[] = [];
  let homeWins = 0, draws = 0, awayWins = 0, bttsYes = 0;

  for (const f of fixtures) {
    const hg = f.home_score ?? 0;
    const ag = f.away_score ?? 0;
    homeGoals.push(hg);
    awayGoals.push(ag);
    if (hg > ag) homeWins++;
    else if (hg === ag) draws++;
    else awayWins++;
    if (hg > 0 && ag > 0) bttsYes++;
  }

  const n = fixtures.length;
  const totalGoals = homeGoals.map((h, i) => h + awayGoals[i]);
  const over25 = totalGoals.filter(t => t >= 3).length;

  return {
    league: leagueCode,
    gamesAnalyzed: n,
    avgHomeGoals: Math.round(mean(homeGoals) * 100) / 100,
    avgAwayGoals: Math.round(mean(awayGoals) * 100) / 100,
    avgTotalGoals: Math.round(mean(totalGoals) * 100) / 100,
    homeWinPct: Math.round(homeWins / n * 1000) / 10,
    drawPct: Math.round(draws / n * 1000) / 10,
    awayWinPct: Math.round(awayWins / n * 1000) / 10,
    over25Pct: Math.round(over25 / n * 1000) / 10,
    bttsYesPct: Math.round(bttsYes / n * 1000) / 10,
  };
}

// ============================================================
// Team-specific goal rates
// ============================================================

interface TeamGoalRates {
  team: string;
  homeGamesPlayed: number;
  awayGamesPlayed: number;
  homeGoalsScored: number;     // Per game average
  homeGoalsConceded: number;
  awayGoalsScored: number;
  awayGoalsConceded: number;
}

async function getTeamGoalRates(
  supabase: SupabaseClient,
  teamName: string,
  leagueCode: string,
): Promise<TeamGoalRates | null> {
  // Home games
  const { data: homeGames } = await supabase
    .from('fixtures_cache')
    .select('home_score, away_score')
    .eq('league_code', leagueCode)
    .eq('status', 'FT')
    .ilike('home_team_name', `%${teamName}%`);

  // Away games
  const { data: awayGames } = await supabase
    .from('fixtures_cache')
    .select('home_score, away_score')
    .eq('league_code', leagueCode)
    .eq('status', 'FT')
    .ilike('away_team_name', `%${teamName}%`);

  if ((!homeGames || homeGames.length === 0) && (!awayGames || awayGames.length === 0)) return null;

  const hGames = homeGames || [];
  const aGames = awayGames || [];

  return {
    team: teamName,
    homeGamesPlayed: hGames.length,
    awayGamesPlayed: aGames.length,
    homeGoalsScored: hGames.length > 0
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ? mean(hGames.map((g: any) => g.home_score ?? 0)) : 0,
    homeGoalsConceded: hGames.length > 0
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ? mean(hGames.map((g: any) => g.away_score ?? 0)) : 0,
    awayGoalsScored: aGames.length > 0
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ? mean(aGames.map((g: any) => g.away_score ?? 0)) : 0,
    awayGoalsConceded: aGames.length > 0
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ? mean(aGames.map((g: any) => g.home_score ?? 0)) : 0,
  };
}

// ============================================================
// Poisson Match Simulation
// ============================================================

/**
 * Run Poisson simulation for a soccer match
 *
 * Lambda calculation (Dixon-Coles simplified):
 *   homeLambda = homeTeamAttack * awayTeamDefense * leagueHomeAvg
 *   awayLambda = awayTeamAttack * homeTeamDefense * leagueAwayAvg
 *
 * Where attack = team goals scored / league average
 *       defense = team goals conceded / league average
 */
export async function simulateSoccerMatch(
  supabase: SupabaseClient,
  homeTeam: string,
  awayTeam: string,
  leagueCode: string,
): Promise<PoissonMatchResult | { error: string }> {
  // Get league averages
  const leagueStats = await getLeagueGoalStats(supabase, leagueCode);
  if ('error' in leagueStats) return leagueStats;

  // Get team-specific rates
  const [homeRates, awayRates] = await Promise.all([
    getTeamGoalRates(supabase, homeTeam, leagueCode),
    getTeamGoalRates(supabase, awayTeam, leagueCode),
  ]);

  if (!homeRates) return { error: `No data for home team "${homeTeam}" in league ${leagueCode}.` };
  if (!awayRates) return { error: `No data for away team "${awayTeam}" in league ${leagueCode}.` };

  const leagueAvgHome = leagueStats.avgHomeGoals;
  const leagueAvgAway = leagueStats.avgAwayGoals;

  // Attack and defense strengths (relative to league average)
  const homeAttack = homeRates.homeGoalsScored / Math.max(leagueAvgHome, 0.5);
  const homeDefense = homeRates.homeGoalsConceded / Math.max(leagueAvgAway, 0.5);
  const awayAttack = awayRates.awayGoalsScored / Math.max(leagueAvgAway, 0.5);
  const awayDefense = awayRates.awayGoalsConceded / Math.max(leagueAvgHome, 0.5);

  // Expected goals
  const homeLambda = Math.max(0.3, homeAttack * awayDefense * leagueAvgHome);
  const awayLambda = Math.max(0.3, awayAttack * homeDefense * leagueAvgAway);

  // Poisson grid
  const { grid, homeWin, draw, awayWin } = poissonMatchGrid(homeLambda, awayLambda, 8);

  // Top scores
  const scores: { home: number; away: number; prob: number }[] = [];
  for (let i = 0; i <= 8; i++) {
    for (let j = 0; j <= 8; j++) {
      scores.push({ home: i, away: j, prob: grid[i][j] });
    }
  }
  scores.sort((a, b) => b.prob - a.prob);
  const topScores = scores.slice(0, 10).map(s => ({
    home: s.home,
    away: s.away,
    prob: Math.round(s.prob * 1000) / 10,
  }));

  // Over/Under for common lines
  const lines = [1.5, 2.5, 3.5, 4.5];
  const overUnder = lines.map(line => {
    const result = poissonOverUnder(homeLambda, awayLambda, line);
    return {
      line,
      over: Math.round(result.over * 1000) / 10,
      under: Math.round(result.under * 1000) / 10,
      push: Math.round(result.push * 1000) / 10,
    };
  });

  // BTTS (Both Teams To Score)
  const bttsNo = poissonPMF(0, homeLambda) + poissonPMF(0, awayLambda)
    - poissonPMF(0, homeLambda) * poissonPMF(0, awayLambda);
  const bttsYes = 1 - bttsNo;

  // Clean sheet probabilities
  const cleanSheetHome = poissonPMF(0, awayLambda); // Away team scores 0
  const cleanSheetAway = poissonPMF(0, homeLambda); // Home team scores 0

  return {
    homeTeam,
    awayTeam,
    homeLambda: Math.round(homeLambda * 100) / 100,
    awayLambda: Math.round(awayLambda * 100) / 100,
    homeWinProb: Math.round(homeWin * 1000) / 10,
    drawProb: Math.round(draw * 1000) / 10,
    awayWinProb: Math.round(awayWin * 1000) / 10,
    mostLikelyScore: topScores[0],
    topScores,
    overUnder,
    bttsYes: Math.round(bttsYes * 1000) / 10,
    bttsNo: Math.round(bttsNo * 1000) / 10,
    cleanSheetHome: Math.round(cleanSheetHome * 1000) / 10,
    cleanSheetAway: Math.round(cleanSheetAway * 1000) / 10,
  };
}
