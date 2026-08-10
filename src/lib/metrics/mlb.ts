// MLB Advanced Metrics
// Poisson run model, Pythagorean wins, run differential analysis
// Derived from espn_games_cache data

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SupabaseClient = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type GameRecord = any;

import { poissonMatchGrid, poissonOverUnder, mean, stdDev } from '../math';
import { pythagoreanExpectation } from './common';
import { getSeasonWindow } from '../season';

export interface MLBAdvancedStats {
  team: string;
  gamesPlayed: number;

  // Run production
  runsPerGame: number;
  runsAllowedPerGame: number;
  runDifferential: number;
  runDiffPerGame: number;

  // Pythagorean
  pythagorean: {
    expectedWins: number;
    actualWins: number;
    luck: number;
    luckRating: string;
    regressionCandidate: boolean;
  };

  // 1-run games (luck indicator)
  oneRunGames: {
    record: string;
    wins: number;
    losses: number;
    winPct: number;
    leagueAvgWinPct: number;  // ~50% historically
    overperforming: boolean;
  };

  // Run distribution (Poisson model)
  runDistribution: {
    lambda: number;           // Average runs scored
    lambdaAllowed: number;    // Average runs allowed
    scoringConsistency: number;
    shutoutPct: number;       // % of games scoring 0
    fivePlusRunsPct: number;  // % of games scoring 5+
  };

  // Home/Away splits
  homeSplits: { rpg: number; rapg: number; winPct: number };
  awaySplits: { rpg: number; rapg: number; winPct: number };
}

export interface MLBPoissonMatchResult {
  homeTeam: string;
  awayTeam: string;
  homeLambda: number;
  awayLambda: number;
  homeWinProb: number;
  awayWinProb: number;
  extraInningsProb: number;
  topScores: { home: number; away: number; prob: number }[];
  overUnder: { line: number; over: number; under: number }[];
  oneRunGameProb: number;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function resolveBaseballOutcomeProbabilities(
  homeWin: number,
  draw: number,
  awayWin: number,
  homeLambda: number,
  awayLambda: number,
): { homeWinProb: number; awayWinProb: number; extraInningsProb: number } {
  const coveredMass = homeWin + draw + awayWin;
  const truncatedTail = Math.max(0, 1 - coveredMass);
  const extraInningsMass = draw + truncatedTail;
  const totalLambda = homeLambda + awayLambda;
  const homeExtraShare = totalLambda > 0 ? homeLambda / totalLambda : 0.5;
  const homeProb = homeWin + extraInningsMass * homeExtraShare;
  const awayProb = awayWin + extraInningsMass * (1 - homeExtraShare);
  const roundedHome = round1(homeProb * 100);

  return {
    homeWinProb: roundedHome,
    awayWinProb: round1(100 - roundedHome),
    extraInningsProb: round1(extraInningsMass * 100),
  };
}

export async function getMLBAdvancedStats(
  supabase: SupabaseClient,
  teamName: string,
): Promise<MLBAdvancedStats | { error: string }> {
  const season = getSeasonWindow('mlb');
  const { data: games, error } = await supabase
    .from('espn_games_cache')
    .select('*')
    .eq('sport_type', 'baseball')
    .eq('status', 'final')
    .gte('game_date', season.start)
    .or(`home_team_name.ilike.%${teamName}%,away_team_name.ilike.%${teamName}%`)
    .order('game_date', { ascending: true });

  if (error) return { error: error.message };
  if (!games?.length) return { error: `No MLB games found for "${teamName}".` };

  const teamScores: number[] = [];
  const oppScores: number[] = [];
  let wins = 0, losses = 0;
  let oneRunWins = 0, oneRunLosses = 0;
  let homeRuns: number[] = [], homeAllowed: number[] = [];
  let awayRuns: number[] = [], awayAllowed: number[] = [];
  let homeWins = 0, homeLosses = 0, awayWins = 0, awayLosses = 0;

  for (const g of games as GameRecord[]) {
    const isHome = (g.home_team_name || '').toLowerCase().includes(teamName.toLowerCase());
    const ts = isHome ? (g.home_score ?? 0) : (g.away_score ?? 0);
    const os = isHome ? (g.away_score ?? 0) : (g.home_score ?? 0);

    teamScores.push(ts);
    oppScores.push(os);

    const won = ts > os;
    const margin = Math.abs(ts - os);
    if (won) wins++; else losses++;

    // 1-run games
    if (margin === 1) {
      if (won) oneRunWins++; else oneRunLosses++;
    }

    // Home/Away
    if (isHome) {
      homeRuns.push(ts); homeAllowed.push(os);
      if (won) homeWins++; else homeLosses++;
    } else {
      awayRuns.push(ts); awayAllowed.push(os);
      if (won) awayWins++; else awayLosses++;
    }
  }

  const gamesPlayed = games.length;
  const rpg = mean(teamScores);
  const rapg = mean(oppScores);
  const totalRF = teamScores.reduce((s, v) => s + v, 0);
  const totalRA = oppScores.reduce((s, v) => s + v, 0);

  // Pythagorean (exponent 1.83 for baseball)
  const pyth = pythagoreanExpectation(totalRF, totalRA, gamesPlayed, 'mlb');
  const luck = Math.round((wins - pyth.expectedWins) * 10) / 10;

  // 1-run game analysis
  const oneRunTotal = oneRunWins + oneRunLosses;
  const oneRunWinPct = oneRunTotal > 0 ? Math.round(oneRunWins / oneRunTotal * 1000) / 10 : 0;

  // Run distribution
  const shutouts = teamScores.filter(s => s === 0).length;
  const fivePlus = teamScores.filter(s => s >= 5).length;

  const luckRating = luck >= 4 ? 'very lucky'
    : luck >= 2 ? 'lucky'
    : luck <= -4 ? 'very unlucky'
    : luck <= -2 ? 'unlucky'
    : 'neutral';

  return {
    team: teamName,
    gamesPlayed,
    runsPerGame: Math.round(rpg * 100) / 100,
    runsAllowedPerGame: Math.round(rapg * 100) / 100,
    runDifferential: totalRF - totalRA,
    runDiffPerGame: Math.round((rpg - rapg) * 100) / 100,
    pythagorean: {
      expectedWins: pyth.expectedWins,
      actualWins: wins,
      luck,
      luckRating,
      regressionCandidate: Math.abs(luck) >= 4,
    },
    oneRunGames: {
      record: `${oneRunWins}-${oneRunLosses}`,
      wins: oneRunWins,
      losses: oneRunLosses,
      winPct: oneRunWinPct,
      leagueAvgWinPct: 50, // Historical ~50%
      overperforming: oneRunWinPct > 55,
    },
    runDistribution: {
      lambda: Math.round(rpg * 100) / 100,
      lambdaAllowed: Math.round(rapg * 100) / 100,
      scoringConsistency: Math.round(stdDev(teamScores) * 100) / 100,
      shutoutPct: Math.round(shutouts / gamesPlayed * 1000) / 10,
      fivePlusRunsPct: Math.round(fivePlus / gamesPlayed * 1000) / 10,
    },
    homeSplits: {
      rpg: homeRuns.length > 0 ? Math.round(mean(homeRuns) * 100) / 100 : 0,
      rapg: homeAllowed.length > 0 ? Math.round(mean(homeAllowed) * 100) / 100 : 0,
      winPct: homeWins + homeLosses > 0
        ? Math.round(homeWins / (homeWins + homeLosses) * 1000) / 10 : 0,
    },
    awaySplits: {
      rpg: awayRuns.length > 0 ? Math.round(mean(awayRuns) * 100) / 100 : 0,
      rapg: awayAllowed.length > 0 ? Math.round(mean(awayAllowed) * 100) / 100 : 0,
      winPct: awayWins + awayLosses > 0
        ? Math.round(awayWins / (awayWins + awayLosses) * 1000) / 10 : 0,
    },
  };
}

/**
 * Poisson simulation from pre-computed stats (MLB Stats API sourced).
 * No Supabase dependency — accepts run production numbers directly.
 */
export function simulateMLBGameFromStats(
  homeTeam: string,
  awayTeam: string,
  homeRPG: number,
  homeRAPG: number,
  awayRPG: number,
  awayRAPG: number,
): MLBPoissonMatchResult {
  const leagueAvgRuns = (homeRPG + awayRPG + homeRAPG + awayRAPG) / 4;

  const homeLambda = Math.max(1, homeRPG * (awayRAPG / Math.max(leagueAvgRuns, 1)));
  const awayLambda = Math.max(1, awayRPG * (homeRAPG / Math.max(leagueAvgRuns, 1)));

  const { grid, homeWin, draw, awayWin } = poissonMatchGrid(homeLambda, awayLambda, 15);
  const normalizedOutcome = resolveBaseballOutcomeProbabilities(
    homeWin,
    draw,
    awayWin,
    homeLambda,
    awayLambda,
  );

  const scores: { home: number; away: number; prob: number }[] = [];
  for (let i = 0; i <= 15; i++) {
    for (let j = 0; j <= 15; j++) {
      if (grid[i] && grid[i][j] > 0.005) {
        scores.push({ home: i, away: j, prob: Math.round(grid[i][j] * 1000) / 10 });
      }
    }
  }
  scores.sort((a, b) => b.prob - a.prob);

  const lines = [6.5, 7.0, 7.5, 8.0, 8.5, 9.0, 9.5];
  const overUnder = lines.map(line => {
    const result = poissonOverUnder(homeLambda, awayLambda, line, 20);
    return {
      line,
      over: Math.round(result.over * 1000) / 10,
      under: Math.round(result.under * 1000) / 10,
    };
  });

  let oneRunProb = 0;
  for (let i = 0; i <= 15; i++) {
    if (grid[i] && i + 1 <= 15 && grid[i + 1]) oneRunProb += (grid[i][i + 1] || 0);
    if (i > 0 && grid[i] && grid[i - 1]) oneRunProb += (grid[i][i - 1] || 0);
  }

  return {
    homeTeam,
    awayTeam,
    homeLambda: Math.round(homeLambda * 100) / 100,
    awayLambda: Math.round(awayLambda * 100) / 100,
    homeWinProb: normalizedOutcome.homeWinProb,
    awayWinProb: normalizedOutcome.awayWinProb,
    extraInningsProb: normalizedOutcome.extraInningsProb,
    topScores: scores.slice(0, 10),
    overUnder,
    oneRunGameProb: Math.round(oneRunProb * 1000) / 10,
  };
}

/**
 * Poisson simulation for an MLB game
 */
export async function simulateMLBGame(
  supabase: SupabaseClient,
  homeTeam: string,
  awayTeam: string,
): Promise<MLBPoissonMatchResult | { error: string }> {
  // Get both teams' stats
  const [homeStats, awayStats] = await Promise.all([
    getMLBAdvancedStats(supabase, homeTeam),
    getMLBAdvancedStats(supabase, awayTeam),
  ]);

  if ('error' in homeStats) return homeStats;
  if ('error' in awayStats) return awayStats;

  // Lambda calculation (adjusted for matchup)
  // Home team lambda = home scoring rate * (away team allowing rate / league avg)
  const leagueAvgRuns = (homeStats.runsPerGame + awayStats.runsPerGame +
    homeStats.runsAllowedPerGame + awayStats.runsAllowedPerGame) / 4;

  const homeLambda = Math.max(1,
    homeStats.homeSplits.rpg * (awayStats.runsAllowedPerGame / Math.max(leagueAvgRuns, 1)));
  const awayLambda = Math.max(1,
    awayStats.awaySplits.rpg * (homeStats.runsAllowedPerGame / Math.max(leagueAvgRuns, 1)));

  const { grid, homeWin, draw, awayWin } = poissonMatchGrid(homeLambda, awayLambda, 15);
  const normalizedOutcome = resolveBaseballOutcomeProbabilities(
    homeWin,
    draw,
    awayWin,
    homeLambda,
    awayLambda,
  );

  // Top scores
  const scores: { home: number; away: number; prob: number }[] = [];
  for (let i = 0; i <= 15; i++) {
    for (let j = 0; j <= 15; j++) {
      if (grid[i] && grid[i][j] > 0.005) {
        scores.push({ home: i, away: j, prob: Math.round(grid[i][j] * 1000) / 10 });
      }
    }
  }
  scores.sort((a, b) => b.prob - a.prob);

  // O/U for common lines
  const lines = [6.5, 7.0, 7.5, 8.0, 8.5, 9.0, 9.5];
  const overUnder = lines.map(line => {
    const result = poissonOverUnder(homeLambda, awayLambda, line, 20);
    return {
      line,
      over: Math.round(result.over * 1000) / 10,
      under: Math.round(result.under * 1000) / 10,
    };
  });

  // 1-run game probability
  let oneRunProb = 0;
  for (let i = 0; i <= 15; i++) {
    if (grid[i] && i + 1 <= 15 && grid[i + 1]) oneRunProb += (grid[i][i + 1] || 0);
    if (i > 0 && grid[i] && grid[i - 1]) oneRunProb += (grid[i][i - 1] || 0);
  }

  return {
    homeTeam,
    awayTeam,
    homeLambda: Math.round(homeLambda * 100) / 100,
    awayLambda: Math.round(awayLambda * 100) / 100,
    homeWinProb: normalizedOutcome.homeWinProb,
    awayWinProb: normalizedOutcome.awayWinProb,
    extraInningsProb: normalizedOutcome.extraInningsProb,
    topScores: scores.slice(0, 10),
    overUnder,
    oneRunGameProb: Math.round(oneRunProb * 1000) / 10,
  };
}
