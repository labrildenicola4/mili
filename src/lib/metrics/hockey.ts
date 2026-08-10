// NHL Advanced Metrics
// Pythagorean expectation, Poisson goal simulation
// Derived from espn_games_cache data

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SupabaseClient = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type GameRecord = any;

import { poissonMatchGrid, poissonOverUnder, mean, stdDev } from '../math';
import { pythagoreanExpectation } from './common';
import { getSeasonWindow } from '../season';

export interface NHLAdvancedStats {
  team: string;
  gamesPlayed: number;
  goalsPerGame: number;
  goalsAgainstPerGame: number;
  goalDifferential: number;
  goalDiffPerGame: number;
  pythagorean: {
    expectedWins: number;
    actualWins: number;
    luck: number;
    luckRating: string;
  };
  goalDistribution: {
    lambda: number;
    lambdaAllowed: number;
    consistency: number;
    shutoutPct: number;
    fourPlusGoalsPct: number;
  };
  oneGoalGames: { wins: number; losses: number; winPct: number };
  homeSplits: { gpg: number; gapg: number; winPct: number };
  awaySplits: { gpg: number; gapg: number; winPct: number };
}

export interface NHLPoissonResult {
  homeTeam: string;
  awayTeam: string;
  homeLambda: number;
  awayLambda: number;
  homeWinProb: number;
  awayWinProb: number;
  regulationDrawProb: number;
  topScores: { home: number; away: number; prob: number }[];
  overUnder: { line: number; over: number; under: number }[];
}

export async function getNHLAdvancedStats(
  supabase: SupabaseClient,
  teamName: string,
): Promise<NHLAdvancedStats | { error: string }> {
  const season = getSeasonWindow('nhl');
  const { data: games, error } = await supabase
    .from('espn_games_cache')
    .select('*')
    .eq('sport_type', 'hockey_nhl')
    .eq('status', 'final')
    .gte('game_date', season.start)
    .or(`home_team_name.ilike.%${teamName}%,away_team_name.ilike.%${teamName}%`)
    .order('game_date', { ascending: true });

  if (error) return { error: error.message };
  if (!games?.length) return { error: `No NHL games found for "${teamName}".` };

  const teamGoals: number[] = [];
  const oppGoals: number[] = [];
  let wins = 0, losses = 0;
  let oneGoalWins = 0, oneGoalLosses = 0;
  let homeWins = 0, homeLosses = 0, awayWins = 0, awayLosses = 0;
  const homeG: number[] = [], homeGA: number[] = [];
  const awayG: number[] = [], awayGA: number[] = [];

  for (const g of games as GameRecord[]) {
    const isHome = (g.home_team_name || '').toLowerCase().includes(teamName.toLowerCase());
    const ts = isHome ? (g.home_score ?? 0) : (g.away_score ?? 0);
    const os = isHome ? (g.away_score ?? 0) : (g.home_score ?? 0);

    teamGoals.push(ts);
    oppGoals.push(os);
    const won = ts > os;
    if (won) wins++; else losses++;

    if (Math.abs(ts - os) === 1) {
      if (won) oneGoalWins++; else oneGoalLosses++;
    }

    if (isHome) {
      homeG.push(ts); homeGA.push(os);
      if (won) homeWins++; else homeLosses++;
    } else {
      awayG.push(ts); awayGA.push(os);
      if (won) awayWins++; else awayLosses++;
    }
  }

  const gp = games.length;
  const gpg = mean(teamGoals);
  const gapg = mean(oppGoals);
  const totalGF = teamGoals.reduce((s, v) => s + v, 0);
  const totalGA = oppGoals.reduce((s, v) => s + v, 0);

  const pyth = pythagoreanExpectation(totalGF, totalGA, gp, 'nhl');
  const luck = Math.round((wins - pyth.expectedWins) * 10) / 10;

  const shutouts = oppGoals.filter(g => g === 0).length;
  const fourPlus = teamGoals.filter(g => g >= 4).length;
  const oneGoalTotal = oneGoalWins + oneGoalLosses;

  const luckRating = luck >= 4 ? 'very lucky' : luck >= 2 ? 'lucky'
    : luck <= -4 ? 'very unlucky' : luck <= -2 ? 'unlucky' : 'neutral';

  return {
    team: teamName,
    gamesPlayed: gp,
    goalsPerGame: Math.round(gpg * 100) / 100,
    goalsAgainstPerGame: Math.round(gapg * 100) / 100,
    goalDifferential: totalGF - totalGA,
    goalDiffPerGame: Math.round((gpg - gapg) * 100) / 100,
    pythagorean: { expectedWins: pyth.expectedWins, actualWins: wins, luck, luckRating },
    goalDistribution: {
      lambda: Math.round(gpg * 100) / 100,
      lambdaAllowed: Math.round(gapg * 100) / 100,
      consistency: Math.round(stdDev(teamGoals) * 100) / 100,
      shutoutPct: Math.round(shutouts / gp * 1000) / 10,
      fourPlusGoalsPct: Math.round(fourPlus / gp * 1000) / 10,
    },
    oneGoalGames: {
      wins: oneGoalWins, losses: oneGoalLosses,
      winPct: oneGoalTotal > 0 ? Math.round(oneGoalWins / oneGoalTotal * 1000) / 10 : 0,
    },
    homeSplits: {
      gpg: homeG.length > 0 ? Math.round(mean(homeG) * 100) / 100 : 0,
      gapg: homeGA.length > 0 ? Math.round(mean(homeGA) * 100) / 100 : 0,
      winPct: homeWins + homeLosses > 0 ? Math.round(homeWins / (homeWins + homeLosses) * 1000) / 10 : 0,
    },
    awaySplits: {
      gpg: awayG.length > 0 ? Math.round(mean(awayG) * 100) / 100 : 0,
      gapg: awayGA.length > 0 ? Math.round(mean(awayGA) * 100) / 100 : 0,
      winPct: awayWins + awayLosses > 0 ? Math.round(awayWins / (awayWins + awayLosses) * 1000) / 10 : 0,
    },
  };
}

/**
 * Poisson simulation for an NHL game
 */
export async function simulateNHLGame(
  supabase: SupabaseClient,
  homeTeam: string,
  awayTeam: string,
): Promise<NHLPoissonResult | { error: string }> {
  const [homeStats, awayStats] = await Promise.all([
    getNHLAdvancedStats(supabase, homeTeam),
    getNHLAdvancedStats(supabase, awayTeam),
  ]);

  if ('error' in homeStats) return homeStats;
  if ('error' in awayStats) return awayStats;

  const leagueAvg = (homeStats.goalsPerGame + awayStats.goalsPerGame +
    homeStats.goalsAgainstPerGame + awayStats.goalsAgainstPerGame) / 4;

  const homeLambda = Math.max(1.5,
    homeStats.homeSplits.gpg * (awayStats.goalsAgainstPerGame / Math.max(leagueAvg, 1)));
  const awayLambda = Math.max(1.5,
    awayStats.awaySplits.gpg * (homeStats.goalsAgainstPerGame / Math.max(leagueAvg, 1)));

  const { grid, homeWin, draw, awayWin } = poissonMatchGrid(homeLambda, awayLambda, 10);

  const scores: { home: number; away: number; prob: number }[] = [];
  for (let i = 0; i <= 10; i++) {
    for (let j = 0; j <= 10; j++) {
      if (grid[i][j] > 0.005) {
        scores.push({ home: i, away: j, prob: Math.round(grid[i][j] * 1000) / 10 });
      }
    }
  }
  scores.sort((a, b) => b.prob - a.prob);

  const lines = [4.5, 5.0, 5.5, 6.0, 6.5, 7.0];
  const overUnder = lines.map(line => {
    const result = poissonOverUnder(homeLambda, awayLambda, line, 12);
    return { line, over: Math.round(result.over * 1000) / 10, under: Math.round(result.under * 1000) / 10 };
  });

  return {
    homeTeam, awayTeam,
    homeLambda: Math.round(homeLambda * 100) / 100,
    awayLambda: Math.round(awayLambda * 100) / 100,
    homeWinProb: Math.round((homeWin + draw * 0.5) * 1000) / 10, // Regulation + OT estimate
    awayWinProb: Math.round((awayWin + draw * 0.5) * 1000) / 10,
    regulationDrawProb: Math.round(draw * 1000) / 10,
    topScores: scores.slice(0, 10),
    overUnder,
  };
}
