// NBA Advanced Metrics
// Offensive/Defensive Rating, Net Rating, Four Factors, Pace
// Derived from espn_games_cache + player_cache data

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SupabaseClient = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type GameRecord = any;

import { mean, stdDev, percentileRank } from '../math';
import { pythagoreanExpectation } from './common';
import { fetchAllRows } from '../supabase-utils';

// ============================================================
// Types
// ============================================================

export interface NBAAdvancedStats {
  team: string;
  gamesPlayed: number;

  // Efficiency ratings (per 100 possessions)
  offensiveRating: number;
  defensiveRating: number;
  netRating: number;

  // Pace
  pace: number;                // Estimated possessions per game
  paceRank: string;            // 'fast' | 'average' | 'slow'

  // Scoring
  ppg: number;
  oppPpg: number;
  marginPerGame: number;

  // Four Factors (if box score data available)
  fourFactors: {
    eFGPct: number | null;         // Effective FG% = (FGM + 0.5 * 3PM) / FGA
    turnoverRate: number | null;   // TO / (FGA + 0.44 * FTA + TO)
    orbPct: number | null;         // OREB / (OREB + OPP_DREB)
    ftRate: number | null;         // FTA / FGA
    available: boolean;
  };

  // Pythagorean
  pythagorean: {
    expectedWins: number;
    actualWins: number;
    luck: number;
    regressionCandidate: boolean;
  };

  // Consistency
  scoringConsistency: number;  // Lower std dev = more consistent
  marginConsistency: number;

  // Percentile ranks (0-100, relative to league)
  rankings: {
    offensiveRating: number;
    defensiveRating: number;
    netRating: number;
    pace: number;
  } | null;
}

// ============================================================
// Core calculations
// ============================================================

/**
 * Estimate possessions from box score:
 * Poss ≈ FGA + 0.44 * FTA - OREB + TO
 *
 * When box score data isn't available, estimate from scoring:
 * Pace ≈ (teamPts + oppPts) / 2 * (48 / minutes) * leagueAvgFactor
 */
function estimatePace(ppg: number, oppPpg: number): number {
  // NBA average pace ≈ 99-101 possessions per game
  // Scoring average correlates with pace
  // Simple regression: pace ≈ 0.44 * ((ppg + oppPpg) / 2) + 50
  const totalScoring = ppg + oppPpg;
  return Math.round(0.22 * totalScoring + 50);
}

/**
 * Offensive Rating = (Points / Possessions) * 100
 * Without true possessions, use scoring-estimated pace
 */
function calculateRating(points: number, possessions: number): number {
  if (possessions === 0) return 0;
  return Math.round((points / possessions) * 100 * 10) / 10;
}

function getCurrentNBASeason(): number {
  const now = new Date();
  const month = now.getMonth() + 1;
  const year = now.getFullYear();
  return month >= 8 ? year : year - 1;
}

function getNBASeasonDateRange(season: number): { start: string; end: string } {
  return {
    start: `${season}-08-01`,
    end: `${season + 1}-07-31`,
  };
}

// ============================================================
// Main function
// ============================================================

export async function getNBAAdvancedStats(
  supabase: SupabaseClient,
  teamName: string,
): Promise<NBAAdvancedStats | { error: string }> {
  const { start, end } = getNBASeasonDateRange(getCurrentNBASeason());

  // Get all completed games for this team
  const { data: games, error } = await supabase
    .from('espn_games_cache')
    .select('*')
    .eq('sport_type', 'basketball_nba')
    .eq('status', 'final')
    .gte('game_date', start)
    .lte('game_date', end)
    .or(`home_team_name.ilike.%${teamName}%,away_team_name.ilike.%${teamName}%`)
    .order('game_date', { ascending: true });

  if (error) return { error: error.message };
  if (!games?.length) return { error: `No NBA games found for "${teamName}".` };

  // Extract per-game data
  const teamScores: number[] = [];
  const oppScores: number[] = [];
  const margins: number[] = [];
  let wins = 0, losses = 0;

  for (const g of games as GameRecord[]) {
    const isHome = (g.home_team_name || '').toLowerCase().includes(teamName.toLowerCase());
    const ts = isHome ? (g.home_score ?? 0) : (g.away_score ?? 0);
    const os = isHome ? (g.away_score ?? 0) : (g.home_score ?? 0);

    teamScores.push(ts);
    oppScores.push(os);
    margins.push(ts - os);
    if (ts > os) wins++; else losses++;
  }

  const gamesPlayed = games.length;
  const ppg = mean(teamScores);
  const oppPpg = mean(oppScores);
  const marginPerGame = mean(margins);

  // Pace estimation
  const pace = estimatePace(ppg, oppPpg);

  // Offensive/Defensive Rating
  const offensiveRating = calculateRating(ppg, pace);
  const defensiveRating = calculateRating(oppPpg, pace);
  const netRating = Math.round((offensiveRating - defensiveRating) * 10) / 10;

  // Pace classification
  const paceRank = pace >= 102 ? 'fast' : pace >= 97 ? 'average' : 'slow';

  // Try to get Four Factors from player_cache
  let fourFactors = {
    eFGPct: null as number | null,
    turnoverRate: null as number | null,
    orbPct: null as number | null,
    ftRate: null as number | null,
    available: false,
  };

  try {
    const { data: players } = await supabase
      .from('player_cache')
      .select('player_data')
      .eq('sport', 'basketball_nba')
      .ilike('team_name', `%${teamName}%`)
      .limit(15);

    if (players?.length) {
      let totalFGM = 0, totalFGA = 0, total3PM = 0, totalFTA = 0, totalTO = 0, totalOREB = 0;
      let hasStats = false;

      for (const p of players) {
        const data = p.player_data;
        if (!data) continue;

        // Try to extract from various ESPN data formats
        const stats = data.statistics || data.stats || data.splits;
        if (!stats) continue;

        // Look for season averages
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const findStat = (names: string[]): number => {
          for (const name of names) {
            if (data[name] != null) return parseFloat(data[name]);
          }
          return 0;
        };

        const fgm = findStat(['fieldGoalsMade', 'fgm', 'FGM']);
        const fga = findStat(['fieldGoalsAttempted', 'fga', 'FGA']);
        const tpm = findStat(['threePointFieldGoalsMade', 'fg3m', '3PM']);
        const fta = findStat(['freeThrowsAttempted', 'fta', 'FTA']);
        const to = findStat(['turnovers', 'to', 'TO']);
        const oreb = findStat(['offensiveRebounds', 'oreb', 'OREB']);

        if (fga > 0) {
          hasStats = true;
          totalFGM += fgm;
          totalFGA += fga;
          total3PM += tpm;
          totalFTA += fta;
          totalTO += to;
          totalOREB += oreb;
        }
      }

      if (hasStats && totalFGA > 0) {
        fourFactors = {
          eFGPct: Math.round(((totalFGM + 0.5 * total3PM) / totalFGA) * 1000) / 10,
          turnoverRate: totalTO > 0
            ? Math.round((totalTO / (totalFGA + 0.44 * totalFTA + totalTO)) * 1000) / 10
            : null,
          orbPct: totalOREB > 0 ? Math.round((totalOREB / (totalOREB + 30)) * 1000) / 10 : null, // Rough estimate
          ftRate: Math.round((totalFTA / totalFGA) * 1000) / 10,
          available: true,
        };
      }
    }
  } catch {
    // Player data unavailable — Four Factors will be null
  }

  // Pythagorean
  const totalPF = teamScores.reduce((s, v) => s + v, 0);
  const totalPA = oppScores.reduce((s, v) => s + v, 0);
  const pyth = pythagoreanExpectation(totalPF, totalPA, gamesPlayed, 'nba');
  const luck = Math.round((wins - pyth.expectedWins) * 10) / 10;

  // Consistency
  const scoringConsistency = Math.round(stdDev(teamScores) * 10) / 10;
  const marginConsistency = Math.round(stdDev(margins) * 10) / 10;

  return {
    team: teamName,
    gamesPlayed,
    offensiveRating,
    defensiveRating,
    netRating,
    pace,
    paceRank,
    ppg: Math.round(ppg * 10) / 10,
    oppPpg: Math.round(oppPpg * 10) / 10,
    marginPerGame: Math.round(marginPerGame * 10) / 10,
    fourFactors,
    pythagorean: {
      expectedWins: pyth.expectedWins,
      actualWins: wins,
      luck,
      regressionCandidate: Math.abs(luck) >= 3,
    },
    scoringConsistency,
    marginConsistency,
    rankings: null, // Filled in when comparing across league
  };
}

/**
 * Get advanced stats for ALL NBA teams with league-wide rankings
 */
export async function getNBALeagueAdvancedStats(
  supabase: SupabaseClient,
): Promise<{ teams: NBAAdvancedStats[]; leagueAverages: { ortg: number; drtg: number; pace: number } } | { error: string }> {
  const { start, end } = getNBASeasonDateRange(getCurrentNBASeason());

  // Get all completed NBA games (paginated — a full season exceeds the row cap)
  const { data: allGames, error } = await fetchAllRows(
    supabase,
    'espn_games_cache',
    'home_team_name, away_team_name, home_score, away_score',
    (query) => query
      .eq('sport_type', 'basketball_nba')
      .eq('status', 'final')
      .gte('game_date', start)
      .lte('game_date', end)
      .order('game_date', { ascending: true }),
  );

  if (error) return { error: error.message };
  if (!allGames?.length) return { error: 'No NBA games found.' };

  // Build per-team stats
  const teamData = new Map<string, { scores: number[]; oppScores: number[]; wins: number; losses: number }>();

  for (const g of allGames as GameRecord[]) {
    const home = g.home_team_name;
    const away = g.away_team_name;
    const hs = g.home_score ?? 0;
    const as_ = g.away_score ?? 0;

    if (!teamData.has(home)) teamData.set(home, { scores: [], oppScores: [], wins: 0, losses: 0 });
    if (!teamData.has(away)) teamData.set(away, { scores: [], oppScores: [], wins: 0, losses: 0 });

    const hd = teamData.get(home)!;
    const ad = teamData.get(away)!;

    hd.scores.push(hs); hd.oppScores.push(as_);
    ad.scores.push(as_); ad.oppScores.push(hs);

    if (hs > as_) { hd.wins++; ad.losses++; }
    else { ad.wins++; hd.losses++; }
  }

  // Compute advanced stats for each team
  const teams: NBAAdvancedStats[] = [];
  const allORtg: number[] = [];
  const allDRtg: number[] = [];
  const allPace: number[] = [];

  for (const [name, data] of teamData) {
    if (data.scores.length < 5) continue; // Min games

    const ppg = mean(data.scores);
    const oppPpg = mean(data.oppScores);
    const pace = estimatePace(ppg, oppPpg);
    const ortg = calculateRating(ppg, pace);
    const drtg = calculateRating(oppPpg, pace);

    const totalPF = data.scores.reduce((s, v) => s + v, 0);
    const totalPA = data.oppScores.reduce((s, v) => s + v, 0);
    const pyth = pythagoreanExpectation(totalPF, totalPA, data.scores.length, 'nba');
    const luck = Math.round((data.wins - pyth.expectedWins) * 10) / 10;

    allORtg.push(ortg);
    allDRtg.push(drtg);
    allPace.push(pace);

    teams.push({
      team: name,
      gamesPlayed: data.scores.length,
      offensiveRating: ortg,
      defensiveRating: drtg,
      netRating: Math.round((ortg - drtg) * 10) / 10,
      pace,
      paceRank: pace >= 102 ? 'fast' : pace >= 97 ? 'average' : 'slow',
      ppg: Math.round(ppg * 10) / 10,
      oppPpg: Math.round(oppPpg * 10) / 10,
      marginPerGame: Math.round((ppg - oppPpg) * 10) / 10,
      fourFactors: { eFGPct: null, turnoverRate: null, orbPct: null, ftRate: null, available: false },
      pythagorean: {
        expectedWins: pyth.expectedWins,
        actualWins: data.wins,
        luck,
        regressionCandidate: Math.abs(luck) >= 3,
      },
      scoringConsistency: Math.round(stdDev(data.scores) * 10) / 10,
      marginConsistency: Math.round(stdDev(data.scores.map((s, i) => s - data.oppScores[i])) * 10) / 10,
      rankings: null,
    });
  }

  // Add percentile rankings
  for (const team of teams) {
    team.rankings = {
      offensiveRating: Math.round(percentileRank(team.offensiveRating, allORtg)),
      defensiveRating: Math.round(100 - percentileRank(team.defensiveRating, allDRtg)), // Lower is better
      netRating: Math.round(percentileRank(team.netRating, teams.map(t => t.netRating))),
      pace: Math.round(percentileRank(team.pace, allPace)),
    };
  }

  // Sort by net rating
  teams.sort((a, b) => b.netRating - a.netRating);

  return {
    teams,
    leagueAverages: {
      ortg: Math.round(mean(allORtg) * 10) / 10,
      drtg: Math.round(mean(allDRtg) * 10) / 10,
      pace: Math.round(mean(allPace)),
    },
  };
}
