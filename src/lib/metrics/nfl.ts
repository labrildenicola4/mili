// NFL Advanced Metrics
// Scoring efficiency, turnover analysis, margin distributions
// Derived from espn_games_cache data

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SupabaseClient = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type GameRecord = any;

import { mean, stdDev, normalCDF, normalPDF } from '../math';
import { pythagoreanExpectation } from './common';
import { getSeasonWindow } from '../season';

export interface NFLAdvancedStats {
  team: string;
  gamesPlayed: number;

  // Scoring
  ppg: number;
  oppPpg: number;
  marginPerGame: number;

  // Pythagorean
  pythagorean: {
    expectedWins: number;
    actualWins: number;
    luck: number;
    luckRating: string;
  };

  // Scoring distribution
  scoringDistribution: {
    mean: number;
    stdDev: number;
    shutoutPct: number;           // % of games scoring 0
    thirtyPlusPct: number;        // % of games scoring 30+
    scoringVolatility: string;    // 'high' | 'average' | 'low'
  };

  // Margin analysis
  marginAnalysis: {
    avgWinMargin: number;
    avgLossMargin: number;
    oneScoreGames: { wins: number; losses: number; winPct: number };  // Within 8 pts
    blowouts: { wins: number; losses: number };  // 17+ pt margin
  };

  // Home/Away
  homeRecord: string;
  awayRecord: string;
  homeAdvantage: number;          // PPG at home - PPG away

  // Win probability by score (from season distribution)
  spreadModel: {
    winProb: number;              // Expected win probability (from scoring dist)
    coverProbs: { spread: number; coverProb: number }[];  // Prob of covering common spreads
  };
}

export async function getNFLAdvancedStats(
  supabase: SupabaseClient,
  teamName: string,
): Promise<NFLAdvancedStats | { error: string }> {
  const season = getSeasonWindow('nfl');
  const { data: games, error } = await supabase
    .from('espn_games_cache')
    .select('*')
    .eq('sport_type', 'football_nfl')
    .eq('status', 'final')
    .gte('game_date', season.start)
    .or(`home_team_name.ilike.%${teamName}%,away_team_name.ilike.%${teamName}%`)
    .order('game_date', { ascending: true });

  if (error) return { error: error.message };
  if (!games?.length) return { error: `No NFL games found for "${teamName}".` };

  const teamScores: number[] = [];
  const oppScores: number[] = [];
  const margins: number[] = [];
  let wins = 0, losses = 0;
  let homeWins = 0, homeLosses = 0, awayWins = 0, awayLosses = 0;
  const homePts: number[] = [], awayPts: number[] = [];
  let oneScoreWins = 0, oneScoreLosses = 0;
  let blowoutWins = 0, blowoutLosses = 0;
  const winMargins: number[] = [];
  const lossMargins: number[] = [];

  for (const g of games as GameRecord[]) {
    const isHome = (g.home_team_name || '').toLowerCase().includes(teamName.toLowerCase());
    const ts = isHome ? (g.home_score ?? 0) : (g.away_score ?? 0);
    const os = isHome ? (g.away_score ?? 0) : (g.home_score ?? 0);
    const margin = ts - os;
    const absMarg = Math.abs(margin);
    const won = margin > 0;

    teamScores.push(ts);
    oppScores.push(os);
    margins.push(margin);

    if (won) {
      wins++;
      winMargins.push(absMarg);
    } else {
      losses++;
      lossMargins.push(absMarg);
    }

    if (isHome) {
      homePts.push(ts);
      if (won) homeWins++; else homeLosses++;
    } else {
      awayPts.push(ts);
      if (won) awayWins++; else awayLosses++;
    }

    // One-score games (8 pts or less — one possession)
    if (absMarg <= 8) {
      if (won) oneScoreWins++; else oneScoreLosses++;
    }
    // Blowouts (17+ pts)
    if (absMarg >= 17) {
      if (won) blowoutWins++; else blowoutLosses++;
    }
  }

  const gamesPlayed = games.length;
  const ppg = mean(teamScores);
  const oppPpg = mean(oppScores);
  const totalPF = teamScores.reduce((s, v) => s + v, 0);
  const totalPA = oppScores.reduce((s, v) => s + v, 0);

  // Pythagorean (exponent 2.37 for NFL)
  const pyth = pythagoreanExpectation(totalPF, totalPA, gamesPlayed, 'nfl');
  const luck = Math.round((wins - pyth.expectedWins) * 10) / 10;

  // Scoring distribution
  const scoringSD = stdDev(teamScores);
  const shutouts = teamScores.filter(s => s === 0).length;
  const thirtyPlus = teamScores.filter(s => s >= 30).length;

  // Margin-based spread model using normal distribution
  const marginMean = mean(margins);
  const marginSD = stdDev(margins);

  // Win probability = P(margin > 0)
  const winProb = marginSD > 0 ? normalCDF(0, -marginMean, marginSD) : (marginMean > 0 ? 1 : 0);

  // Common NFL spreads and probability of covering
  const spreads = [-14, -10.5, -7, -3.5, -3, -2.5, -1, 0, 1, 2.5, 3, 3.5, 7, 10.5, 14];
  const coverProbs = spreads.map(spread => ({
    spread,
    coverProb: Math.round(normalCDF(spread, marginMean, marginSD) * 1000) / 10,
  }));

  const luckRating = luck >= 2 ? 'very lucky'
    : luck >= 1 ? 'lucky'
    : luck <= -2 ? 'very unlucky'
    : luck <= -1 ? 'unlucky'
    : 'neutral';

  const oneScoreTotal = oneScoreWins + oneScoreLosses;

  return {
    team: teamName,
    gamesPlayed,
    ppg: Math.round(ppg * 10) / 10,
    oppPpg: Math.round(oppPpg * 10) / 10,
    marginPerGame: Math.round(mean(margins) * 10) / 10,
    pythagorean: {
      expectedWins: pyth.expectedWins,
      actualWins: wins,
      luck,
      luckRating,
    },
    scoringDistribution: {
      mean: Math.round(ppg * 10) / 10,
      stdDev: Math.round(scoringSD * 10) / 10,
      shutoutPct: Math.round(shutouts / gamesPlayed * 1000) / 10,
      thirtyPlusPct: Math.round(thirtyPlus / gamesPlayed * 1000) / 10,
      scoringVolatility: scoringSD >= 11 ? 'high' : scoringSD >= 8 ? 'average' : 'low',
    },
    marginAnalysis: {
      avgWinMargin: winMargins.length > 0 ? Math.round(mean(winMargins) * 10) / 10 : 0,
      avgLossMargin: lossMargins.length > 0 ? Math.round(mean(lossMargins) * 10) / 10 : 0,
      oneScoreGames: {
        wins: oneScoreWins,
        losses: oneScoreLosses,
        winPct: oneScoreTotal > 0 ? Math.round(oneScoreWins / oneScoreTotal * 1000) / 10 : 0,
      },
      blowouts: { wins: blowoutWins, losses: blowoutLosses },
    },
    homeRecord: `${homeWins}-${homeLosses}`,
    awayRecord: `${awayWins}-${awayLosses}`,
    homeAdvantage: homePts.length > 0 && awayPts.length > 0
      ? Math.round((mean(homePts) - mean(awayPts)) * 10) / 10 : 0,
    spreadModel: {
      winProb: Math.round(winProb * 1000) / 10,
      coverProbs: coverProbs.filter(c =>
        c.spread >= -14 && c.spread <= 14 &&
        [- 14, -10.5, -7, -3.5, -3, 0, 3, 3.5, 7, 10.5, 14].includes(c.spread)),
    },
  };
}
