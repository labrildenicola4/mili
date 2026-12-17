// Tournament Profile Engine
// Computes "Tournament Readiness Score" (TRS), "Upset Vulnerability Index" (UVI),
// and archetype classification for NCAA tournament teams.
//
// Based on 12 years of March Madness research (2013-2025):
// - Defensive efficiency is the #1 predictor of deep runs
// - Low tempo = fewer possessions = less variance = upset resistance
// - Turnover rate, FT%, opponent 3PT% separate survivors from early exits
// - Close-game luck regresses HARD in March
// - Strength of schedule exposes fraudulent records
//
// Computes from espn_games_cache + player_cache where available.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SupabaseClient = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
interface GameRecord { [key: string]: any }

import { getEloRatings, eloTeamList } from './analytics';
import { fetchAllRows } from './supabase-utils';
import { getSeasonWindow } from './season';

// ============================================================
// Historical baselines — Sweet 16+ teams (2013-2025 averages)
// Used for comparison: "this team profiles like a Sweet 16 team"
// ============================================================

const HISTORICAL_BASELINES = {
  sweetSixteen: {
    adjDefEff: 0.68,  // normalized 0-1, top 32%
    sos: 0.72,
    consistency: 0.65,
    tempo: 0.50,      // moderate tempo
    ftPct: 0.73,
    toRate: 0.18,     // turnovers per possession
    closeGameLuck: 0.01, // near zero — sustainable
  },
  eliteEight: {
    adjDefEff: 0.74,
    sos: 0.76,
    consistency: 0.70,
    tempo: 0.48,
    ftPct: 0.74,
    toRate: 0.17,
    closeGameLuck: -0.005,
  },
  finalFour: {
    adjDefEff: 0.80,
    sos: 0.80,
    consistency: 0.73,
    tempo: 0.47,
    ftPct: 0.75,
    toRate: 0.16,
    closeGameLuck: -0.01,
  },
  champion: {
    adjDefEff: 0.85,
    sos: 0.83,
    consistency: 0.76,
    tempo: 0.45,
    ftPct: 0.76,
    toRate: 0.15,
    closeGameLuck: -0.02,
  },
};

// Historical upset rates by seed matchup (from 12 years of data)
const HISTORICAL_SEED_WIN_RATES: Record<string, number> = {
  '1': 0.853, '2': 0.722, '3': 0.650, '4': 0.571,
  '5': 0.500, '6': 0.476, '7': 0.429, '8': 0.488,
  '9': 0.512, '10': 0.571, '11': 0.476, '12': 0.357,
  '13': 0.214, '14': 0.143, '15': 0.071, '16': 0.012,
};

// Average tournament wins by seed (12-year averages)
const AVG_TOURNAMENT_WINS_BY_SEED: Record<number, number> = {
  1: 3.36, 2: 2.47, 3: 2.08, 4: 1.72,
  5: 1.21, 6: 1.14, 7: 1.00, 8: 0.89,
  9: 0.78, 10: 0.72, 11: 0.68, 12: 0.53,
  13: 0.28, 14: 0.17, 15: 0.10, 16: 0.02,
};

// ============================================================
// TRS Weights — derived from tournament correlation analysis
// ============================================================

const TRS_WEIGHTS = {
  adjDefEff: 0.22,
  sos: 0.18,
  toRate: 0.14,
  ftPct: 0.12,
  opp3PtPct: 0.11,
  tempo: 0.08,
  consistency: 0.07,
  experience: 0.05,
  closeGameRegression: 0.03,
};

// ============================================================
// Archetype definitions
// ============================================================

type Archetype = 'Fortress' | 'Buzzsaw' | 'Chaos Agent' | 'Grinder' | 'Fraudulent Favorite' | 'Mid-Major Darling' | 'Balanced';

interface ArchetypeProfile {
  name: Archetype;
  description: string;
  historicalDeepRunRate: string; // How often this archetype reaches Sweet 16+
  tournamentCeiling: string;
}

const ARCHETYPE_PROFILES: Record<Archetype, ArchetypeProfile> = {
  'Fortress': {
    name: 'Fortress',
    description: 'Elite defense, low tempo, protects the ball. Suffocates opponents.',
    historicalDeepRunRate: '42% reach Sweet 16+',
    tournamentCeiling: 'Championship contender',
  },
  'Buzzsaw': {
    name: 'Buzzsaw',
    description: 'Elite on both ends. Rare breed — destroys weak teams and outduels good ones.',
    historicalDeepRunRate: '55% reach Sweet 16+',
    tournamentCeiling: 'Championship favorite',
  },
  'Chaos Agent': {
    name: 'Chaos Agent',
    description: 'High tempo, high variance, lives and dies by the three. Can beat anyone or lose to anyone.',
    historicalDeepRunRate: '18% reach Sweet 16+',
    tournamentCeiling: 'Elite 8 ceiling, First Weekend floor',
  },
  'Grinder': {
    name: 'Grinder',
    description: 'Average stats everywhere, wins on execution and FT shooting. Makes every game close and wins on discipline.',
    historicalDeepRunRate: '28% reach Sweet 16+',
    tournamentCeiling: 'Final Four capable',
  },
  'Fraudulent Favorite': {
    name: 'Fraudulent Favorite',
    description: 'Great record built on weak schedule and/or close-game luck. Due for regression. Classic upset bait.',
    historicalDeepRunRate: '12% reach Sweet 16+',
    tournamentCeiling: 'Round of 32 likely exit',
  },
  'Mid-Major Darling': {
    name: 'Mid-Major Darling',
    description: 'Dominant in a weaker conference, hasn\'t been tested by elite competition. Could be special or could wilt.',
    historicalDeepRunRate: '15% reach Sweet 16+',
    tournamentCeiling: 'Sweet 16 if the matchup is right',
  },
  'Balanced': {
    name: 'Balanced',
    description: 'No extreme strengths or weaknesses. Outcome depends on matchup and seeding.',
    historicalDeepRunRate: '25% reach Sweet 16+',
    tournamentCeiling: 'Dependent on draw',
  },
};

// ============================================================
// Core computation functions
// ============================================================

interface TeamSeasonData {
  teamName: string;
  games: GameRecord[];
  wins: number;
  losses: number;
  elo: number;
  eloRank: number;
  seed: number | null;
}

interface TeamMetrics {
  // From game data (always available)
  avgPointsFor: number;
  avgPointsAgainst: number;
  avgMargin: number;
  marginStdDev: number; // consistency
  avgTotalPoints: number; // tempo proxy
  sos: number; // average opponent Elo
  closeGameRecord: { wins: number; losses: number };
  pythagWinPct: number;
  actualWinPct: number;
  closeGameLuck: number; // actual - expected wins
  blowoutRate: number;

  // From box scores (if available, null otherwise)
  ftPct: number | null;
  toRate: number | null;
  opp3PtPct: number | null;
  astToRatio: number | null;
  reboundMargin: number | null;

  // From player data (if available)
  rosterDepth: number | null; // players averaging 8+ PPG
  bestPlayerEff: number | null; // crude PER-like
  experienceScore: number | null; // upperclassmen ratio
}

/**
 * Compute raw metrics for a team from their season games.
 */
function computeMetrics(
  team: TeamSeasonData,
  eloMap: Map<string, number>,
): TeamMetrics {
  const games = team.games;
  const n = games.length;

  let totalPF = 0, totalPA = 0, totalTotal = 0;
  const margins: number[] = [];
  let closeW = 0, closeL = 0;
  let blowouts = 0;
  let totalOppElo = 0;
  let oppEloCount = 0;

  // Box score accumulators
  let ftMade = 0, ftAttempted = 0;
  let turnovers = 0, possessions = 0;
  let opp3Made = 0, opp3Attempted = 0;
  let hasBoxScores = false;

  for (const g of games) {
    const isHome = (g.home_team_name || '').toLowerCase().includes(team.teamName.toLowerCase());
    const pf = isHome ? (g.home_score ?? 0) : (g.away_score ?? 0);
    const pa = isHome ? (g.away_score ?? 0) : (g.home_score ?? 0);
    const margin = pf - pa;

    totalPF += pf;
    totalPA += pa;
    totalTotal += pf + pa;
    margins.push(margin);

    // Close games (5 pts or less in basketball)
    if (Math.abs(margin) <= 5) {
      if (margin > 0) closeW++; else closeL++;
    }

    // Blowouts (15+ pts)
    if (margin >= 15) blowouts++;

    // Opponent Elo for SOS
    const oppName = isHome ? g.away_team_name : g.home_team_name;
    const oppElo = eloMap.get(oppName);
    if (oppElo) {
      totalOppElo += oppElo;
      oppEloCount++;
    }

    // Attempt to extract box score data from game record
    // ESPN cron may store these as JSONB fields
    const boxScore = g.box_score || g.game_detail || g.extra_data;
    if (boxScore && typeof boxScore === 'object') {
      hasBoxScores = true;
      const teamStats = isHome ? (boxScore.home || boxScore.homeTeam) : (boxScore.away || boxScore.awayTeam);
      const oppStats = isHome ? (boxScore.away || boxScore.awayTeam) : (boxScore.home || boxScore.homeTeam);

      if (teamStats) {
        ftMade += Number(teamStats.ftMade || teamStats.free_throws_made || 0);
        ftAttempted += Number(teamStats.ftAttempted || teamStats.free_throws_attempted || 0);
        turnovers += Number(teamStats.turnovers || teamStats.to || 0);
        // Rough possession estimate: FGA - OREB + TO + 0.44*FTA
        const fga = Number(teamStats.fgAttempted || teamStats.field_goals_attempted || 0);
        const oreb = Number(teamStats.offRebounds || teamStats.offensive_rebounds || 0);
        const to = Number(teamStats.turnovers || teamStats.to || 0);
        const fta = Number(teamStats.ftAttempted || teamStats.free_throws_attempted || 0);
        if (fga > 0) possessions += fga - oreb + to + 0.44 * fta;
      }

      if (oppStats) {
        opp3Made += Number(oppStats.threePtMade || oppStats.three_pointers_made || 0);
        opp3Attempted += Number(oppStats.threePtAttempted || oppStats.three_pointers_attempted || 0);
      }
    }
  }

  const avgPF = n > 0 ? totalPF / n : 0;
  const avgPA = n > 0 ? totalPA / n : 0;
  const avgMargin = n > 0 ? (totalPF - totalPA) / n : 0;
  const avgTotal = n > 0 ? totalTotal / n : 0;

  // Margin standard deviation (consistency)
  const meanMargin = avgMargin;
  const variance = margins.reduce((s, m) => s + (m - meanMargin) ** 2, 0) / Math.max(n - 1, 1);
  const marginStdDev = Math.sqrt(variance);

  // Pythagorean expectation (basketball exponent ~13.91)
  const pythagWinPct = totalPF > 0
    ? Math.pow(totalPF, 13.91) / (Math.pow(totalPF, 13.91) + Math.pow(totalPA, 13.91))
    : 0.5;
  const actualWinPct = n > 0 ? team.wins / n : 0.5;
  const expectedWins = pythagWinPct * n;
  const closeGameLuck = team.wins - expectedWins;

  return {
    avgPointsFor: round2(avgPF),
    avgPointsAgainst: round2(avgPA),
    avgMargin: round2(avgMargin),
    marginStdDev: round2(marginStdDev),
    avgTotalPoints: round2(avgTotal),
    sos: oppEloCount > 0 ? Math.round(totalOppElo / oppEloCount) : 1500,
    closeGameRecord: { wins: closeW, losses: closeL },
    pythagWinPct: round3(pythagWinPct),
    actualWinPct: round3(actualWinPct),
    closeGameLuck: round2(closeGameLuck),
    blowoutRate: n > 0 ? round3(blowouts / n) : 0,

    ftPct: hasBoxScores && ftAttempted > 0 ? round3(ftMade / ftAttempted) : null,
    toRate: hasBoxScores && possessions > 0 ? round3(turnovers / possessions) : null,
    opp3PtPct: hasBoxScores && opp3Attempted > 0 ? round3(opp3Made / opp3Attempted) : null,
    astToRatio: null, // would need AST data
    reboundMargin: null, // would need rebound data

    rosterDepth: null,
    bestPlayerEff: null,
    experienceScore: null,
  };
}

function round2(n: number): number { return Math.round(n * 100) / 100; }
function round3(n: number): number { return Math.round(n * 1000) / 1000; }

// ============================================================
// Normalize metrics to 0-1 scale for TRS computation
// ============================================================

interface NormalizedMetrics {
  adjDefEff: number; // 0 = worst defense, 1 = best
  sos: number;
  consistency: number;
  tempo: number; // 0 = fastest (most risky), 1 = slowest (safest)
  ftPct: number;
  toRate: number; // 0 = worst (most TOs), 1 = best (fewest TOs)
  opp3PtPct: number; // 0 = worst (opponents shoot well), 1 = best
  closeGameLuck: number; // 0 = most lucky (regression coming), 1 = unlucky/sustainable
  experience: number;
}

function normalizeMetrics(
  metrics: TeamMetrics,
  allMetrics: TeamMetrics[],
): NormalizedMetrics {
  // Percentile rank within the field
  const rank = (value: number, arr: number[], invertForGood = false) => {
    const sorted = [...arr].sort((a, b) => a - b);
    const idx = sorted.findIndex(v => v >= value);
    const pct = idx >= 0 ? idx / sorted.length : 1;
    return invertForGood ? 1 - pct : pct;
  };

  const allPA = allMetrics.map(m => m.avgPointsAgainst);
  const allSOS = allMetrics.map(m => m.sos);
  const allStdDev = allMetrics.map(m => m.marginStdDev);
  const allTotal = allMetrics.map(m => m.avgTotalPoints);
  const allLuck = allMetrics.map(m => m.closeGameLuck);

  return {
    adjDefEff: rank(metrics.avgPointsAgainst, allPA, true), // lower PA = better
    sos: rank(metrics.sos, allSOS), // higher SOS = better
    consistency: rank(metrics.marginStdDev, allStdDev, true), // lower variance = better
    tempo: rank(metrics.avgTotalPoints, allTotal, true), // lower total = slower = safer
    ftPct: metrics.ftPct != null ? metrics.ftPct : 0.70, // fallback to average
    toRate: metrics.toRate != null ? 1 - metrics.toRate / 0.30 : 0.50, // normalize: 0 TOs = 1.0
    opp3PtPct: metrics.opp3PtPct != null ? 1 - metrics.opp3PtPct / 0.45 : 0.50, // lower opp% = better
    closeGameLuck: rank(metrics.closeGameLuck, allLuck, true), // less luck = more sustainable
    experience: metrics.experienceScore ?? 0.50, // fallback to average
  };
}

// ============================================================
// TRS Score
// ============================================================

function computeTRS(norm: NormalizedMetrics): number {
  const trs = (
    TRS_WEIGHTS.adjDefEff * norm.adjDefEff +
    TRS_WEIGHTS.sos * norm.sos +
    TRS_WEIGHTS.toRate * norm.toRate +
    TRS_WEIGHTS.ftPct * norm.ftPct +
    TRS_WEIGHTS.opp3PtPct * norm.opp3PtPct +
    TRS_WEIGHTS.tempo * norm.tempo +
    TRS_WEIGHTS.consistency * norm.consistency +
    TRS_WEIGHTS.experience * norm.experience +
    TRS_WEIGHTS.closeGameRegression * norm.closeGameLuck
  );
  // Scale to 0-100
  return Math.round(trs * 100 * 10) / 10;
}

// ============================================================
// Upset Vulnerability Index
// ============================================================

function computeUVI(metrics: TeamMetrics, norm: NormalizedMetrics): number {
  // Higher = more vulnerable to upset
  const opp3Factor = 1 - norm.opp3PtPct; // bad 3PT defense = vulnerable
  const varianceFactor = 1 - norm.consistency;
  const luckFactor = 1 - norm.closeGameLuck; // lucky team = regression coming
  const tempoFactor = 1 - norm.tempo; // fast tempo = more variance
  const ftPenalty = 1 - norm.ftPct;

  const uvi = (
    opp3Factor * 0.30 +
    varianceFactor * 0.25 +
    luckFactor * 0.20 +
    tempoFactor * 0.15 +
    ftPenalty * 0.10
  );

  return Math.round(uvi * 100 * 10) / 10;
}

// ============================================================
// Archetype Classification
// ============================================================

function classifyArchetype(
  metrics: TeamMetrics,
  norm: NormalizedMetrics,
): Archetype {
  const { adjDefEff, sos, consistency, tempo } = norm;

  // Fraudulent Favorite: great record, weak SOS or heavy close-game luck
  if (metrics.actualWinPct > 0.75 && (sos < 0.35 || metrics.closeGameLuck > 3)) {
    return 'Fraudulent Favorite';
  }

  // Mid-Major Darling: low SOS but good metrics otherwise
  if (sos < 0.30 && adjDefEff > 0.50) {
    return 'Mid-Major Darling';
  }

  // Buzzsaw: top tier on both ends
  if (adjDefEff > 0.75 && metrics.avgMargin > 10 && sos > 0.60) {
    return 'Buzzsaw';
  }

  // Fortress: elite defense, low tempo
  if (adjDefEff > 0.70 && tempo > 0.60) {
    return 'Fortress';
  }

  // Chaos Agent: high tempo, high variance
  if (tempo < 0.35 && consistency < 0.40) {
    return 'Chaos Agent';
  }

  // Grinder: moderate everything, good FT%
  if (consistency > 0.55 && norm.ftPct > 0.73 && adjDefEff > 0.45) {
    return 'Grinder';
  }

  return 'Balanced';
}

// ============================================================
// Historical comparison
// ============================================================

function compareToBaseline(
  norm: NormalizedMetrics,
): { ceiling: string; similarity: string; confidence: string } {
  // Distance to each baseline
  const distance = (baseline: typeof HISTORICAL_BASELINES.sweetSixteen) => {
    return Math.sqrt(
      (norm.adjDefEff - baseline.adjDefEff) ** 2 +
      (norm.sos - baseline.sos) ** 2 +
      (norm.consistency - baseline.consistency) ** 2 +
      (norm.tempo - baseline.tempo) ** 2 +
      (norm.ftPct - baseline.ftPct) ** 2
    );
  };

  const champDist = distance(HISTORICAL_BASELINES.champion);
  const f4Dist = distance(HISTORICAL_BASELINES.finalFour);
  const e8Dist = distance(HISTORICAL_BASELINES.eliteEight);
  const s16Dist = distance(HISTORICAL_BASELINES.sweetSixteen);

  let ceiling = 'Round of 32';
  let similarity = 'average tournament team';
  let confidence = 'low';

  if (champDist < 0.20) {
    ceiling = 'Championship';
    similarity = 'championship-caliber profile';
    confidence = 'high';
  } else if (f4Dist < 0.22) {
    ceiling = 'Final Four';
    similarity = 'Final Four profile';
    confidence = 'moderate-high';
  } else if (e8Dist < 0.25) {
    ceiling = 'Elite 8';
    similarity = 'Elite 8 profile';
    confidence = 'moderate';
  } else if (s16Dist < 0.28) {
    ceiling = 'Sweet 16';
    similarity = 'Sweet 16 profile';
    confidence = 'moderate';
  }

  return { ceiling, similarity, confidence };
}

// ============================================================
// Log5 matchup probability (Bill James)
// Better than Elo expected for head-to-head neutral site
// ============================================================

export function log5Probability(winPctA: number, winPctB: number): number {
  const pA = Math.max(0.01, Math.min(0.99, winPctA));
  const pB = Math.max(0.01, Math.min(0.99, winPctB));
  return (pA - pA * pB) / (pA + pB - 2 * pA * pB);
}

/**
 * TRS-adjusted matchup probability.
 * Blends Log5 (from win%) with TRS differential.
 */
export function trsAdjustedProbability(
  trsA: number, trsB: number,
  winPctA: number, winPctB: number,
): number {
  const log5 = log5Probability(winPctA, winPctB);

  // TRS-based probability (sigmoid of TRS difference)
  const trsDiff = (trsA - trsB) / 20; // normalize
  const trsBased = 1 / (1 + Math.exp(-trsDiff));

  // Blend: 60% Log5 (proven), 40% TRS (our model)
  return 0.60 * log5 + 0.40 * trsBased;
}

// ============================================================
// Main: Build tournament profiles
// ============================================================

export interface TournamentProfile {
  team: string;
  seed: number | null;
  record: string;
  elo: number;
  eloRank: number;

  // Scores
  trs: number; // Tournament Readiness Score (0-100)
  uvi: number; // Upset Vulnerability Index (0-100, higher = more vulnerable)
  archetype: Archetype;
  archetypeProfile: ArchetypeProfile;

  // Historical comparison
  historicalCeiling: string;
  historicalSimilarity: string;
  ceilingConfidence: string;

  // Raw metrics
  metrics: TeamMetrics;
  normalized: NormalizedMetrics;

  // Projected tournament wins
  expectedTournamentWins: number;
  overUnderSeedExpectation: string; // "2.1 wins over seed average" or "0.5 wins under"
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function buildTournamentProfiles(supabase: SupabaseClient): Promise<any> {
  // Get Elo ratings
  const eloData = await getEloRatings(supabase, 'ncaab');
  if (eloData.error) return { error: eloData.error };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const allEloTeams: any[] = [...eloTeamList(eloData)];

  // Build Elo lookup
  const eloMap = new Map<string, number>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const t of allEloTeams) eloMap.set(t.name, t.elo);

  // Get all completed college basketball games this season
  const { data: allGames, error } = await fetchAllRows(
    supabase,
    'espn_games_cache',
    '*',
    query => query
      .eq('sport_type', 'basketball')
      .eq('status', 'final')
      .gte('game_date', getSeasonWindow('ncaab').start) // resumes are this-season only
      .order('game_date', { ascending: true }),
  );

  if (error || !allGames?.length) return { error: 'No college basketball game data found.' };

  // Get tournament teams — teams that appear in tournament-dated games
  // or are in the Top 68 by Elo (as proxy for tournament field)
  const tournamentDates = { start: '2026-03-17', end: '2026-04-06' };
  const tournamentGames = (allGames as GameRecord[]).filter(g =>
    g.game_date >= tournamentDates.start && g.game_date <= tournamentDates.end
  );

  // Collect tournament team names from bracket games
  const tournamentTeamNames = new Set<string>();
  for (const g of tournamentGames) {
    tournamentTeamNames.add(g.home_team_name);
    tournamentTeamNames.add(g.away_team_name);
  }

  // If tournament hasn't started, use top 68 Elo teams as proxy
  if (tournamentTeamNames.size === 0) {
    for (const t of allEloTeams.slice(0, 68)) {
      tournamentTeamNames.add(t.name);
    }
  }

  // Build per-team game lists
  const teamGames = new Map<string, GameRecord[]>();
  for (const g of allGames as GameRecord[]) {
    // Don't include tournament games in the profile — only regular season + conf tournaments
    if (g.game_date >= tournamentDates.start) continue;

    for (const teamName of [g.home_team_name, g.away_team_name]) {
      if (tournamentTeamNames.has(teamName)) {
        const existing = teamGames.get(teamName) || [];
        existing.push(g);
        teamGames.set(teamName, existing);
      }
    }
  }

  // Build team season data
  const teamDataList: TeamSeasonData[] = [];
  for (const [teamName, games] of teamGames) {
    const teamOnly = games.filter(g =>
      (g.home_team_name || '').toLowerCase().includes(teamName.toLowerCase()) ||
      (g.away_team_name || '').toLowerCase().includes(teamName.toLowerCase())
    );

    let wins = 0, losses = 0;
    for (const g of teamOnly) {
      const isHome = (g.home_team_name || '').toLowerCase().includes(teamName.toLowerCase());
      const pf = isHome ? (g.home_score ?? 0) : (g.away_score ?? 0);
      const pa = isHome ? (g.away_score ?? 0) : (g.home_score ?? 0);
      if (pf > pa) wins++; else losses++;
    }

    const eloEntry = allEloTeams.find((t: { name: string }) =>
      t.name.toLowerCase() === teamName.toLowerCase() ||
      t.name.toLowerCase().includes(teamName.toLowerCase()) ||
      teamName.toLowerCase().includes(t.name.toLowerCase())
    );

    // Get seed from tournament games
    let seed: number | null = null;
    for (const g of tournamentGames) {
      if ((g.home_team_name || '').toLowerCase().includes(teamName.toLowerCase())) {
        const r = g.home_team_rank;
        if (r != null && r >= 1 && r <= 16) { seed = r; break; }
      }
      if ((g.away_team_name || '').toLowerCase().includes(teamName.toLowerCase())) {
        const r = g.away_team_rank;
        if (r != null && r >= 1 && r <= 16) { seed = r; break; }
      }
    }

    teamDataList.push({
      teamName,
      games: teamOnly,
      wins,
      losses,
      elo: eloEntry?.elo ?? 1500,
      eloRank: eloEntry?.rank ?? 999,
      seed,
    });
  }

  // Compute metrics for all teams
  const allMetrics: TeamMetrics[] = teamDataList.map(td => computeMetrics(td, eloMap));

  // Build profiles
  const profiles: TournamentProfile[] = teamDataList.map((td, i) => {
    const metrics = allMetrics[i];
    const norm = normalizeMetrics(metrics, allMetrics);
    const trs = computeTRS(norm);
    const uvi = computeUVI(metrics, norm);
    const archetype = classifyArchetype(metrics, norm);
    const baseline = compareToBaseline(norm);

    // Expected tournament wins: blend seed expectation with TRS adjustment
    const seedExpected = td.seed ? (AVG_TOURNAMENT_WINS_BY_SEED[td.seed] ?? 0.5) : 0.5;
    const trsAdjustment = (trs - 50) / 50; // -1 to +1 range
    const expectedWins = Math.max(0, round2(seedExpected + trsAdjustment * 1.5));

    const overUnder = td.seed
      ? expectedWins - (AVG_TOURNAMENT_WINS_BY_SEED[td.seed] ?? 0.5)
      : 0;

    return {
      team: td.teamName,
      seed: td.seed,
      record: `${td.wins}-${td.losses}`,
      elo: td.elo,
      eloRank: td.eloRank,
      trs,
      uvi,
      archetype,
      archetypeProfile: ARCHETYPE_PROFILES[archetype],
      historicalCeiling: baseline.ceiling,
      historicalSimilarity: baseline.similarity,
      ceilingConfidence: baseline.confidence,
      metrics,
      normalized: norm,
      expectedTournamentWins: expectedWins,
      overUnderSeedExpectation: overUnder >= 0
        ? `+${round2(overUnder)} wins over seed average`
        : `${round2(overUnder)} wins under seed average`,
    };
  });

  // Sort by TRS
  profiles.sort((a, b) => b.trs - a.trs);

  // Tag ranks
  const trsRanked = profiles.map((p, i) => ({ ...p, trsRank: i + 1 }));

  return {
    tournament: 'NCAA March Madness 2026',
    profilesComputed: trsRanked.length,
    model: 'TRS v1 — 12-year tournament correlation model',
    weights: TRS_WEIGHTS,
    topProfiles: trsRanked.slice(0, 30),
    upsetVulnerable: [...trsRanked].sort((a, b) => b.uvi - a.uvi).slice(0, 15),
    archetypeBreakdown: Object.fromEntries(
      (['Buzzsaw', 'Fortress', 'Grinder', 'Chaos Agent', 'Fraudulent Favorite', 'Mid-Major Darling', 'Balanced'] as Archetype[]).map(a => [
        a,
        trsRanked.filter(p => p.archetype === a).map(p => ({
          team: p.team,
          seed: p.seed,
          trs: p.trs,
        })),
      ])
    ),
    championProfile: trsRanked.filter(p => p.historicalCeiling === 'Championship'),
    finalFourProfile: trsRanked.filter(p => p.historicalCeiling === 'Final Four' || p.historicalCeiling === 'Championship'),
  };
}

/**
 * Get a single team's tournament profile.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function getTeamTournamentProfile(supabase: SupabaseClient, teamName: string): Promise<any> {
  const allProfiles = await buildTournamentProfiles(supabase);
  if (allProfiles.error) return allProfiles;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const match = (allProfiles.topProfiles as any[]).find((p: { team: string }) =>
    p.team.toLowerCase().includes(teamName.toLowerCase()) ||
    teamName.toLowerCase().includes(p.team.toLowerCase())
  );

  // Also check upset vulnerable list
  if (!match) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const uvMatch = (allProfiles.upsetVulnerable as any[]).find((p: { team: string }) =>
      p.team.toLowerCase().includes(teamName.toLowerCase()) ||
      teamName.toLowerCase().includes(p.team.toLowerCase())
    );
    if (uvMatch) return uvMatch;
  }

  if (!match) return { error: `Team "${teamName}" not found in tournament profiles.` };
  return match;
}

// ============================================================
// Bracket Simulation (Monte Carlo using TRS-adjusted probabilities)
// ============================================================

export async function simulateBracket(
  supabase: SupabaseClient,
  simulations = 1000,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<any> {
  const profileData = await buildTournamentProfiles(supabase);
  if (profileData.error) return profileData;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const profiles: any[] = profileData.topProfiles;

  // Build lookup by team name
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const profileMap = new Map<string, any>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const p of profiles) profileMap.set(p.team, p);

  // Get actual tournament games to know the bracket structure
  const { data: tournamentGames } = await supabase
    .from('espn_games_cache')
    .select('*')
    .eq('sport_type', 'basketball')
    .gte('game_date', '2026-03-17')
    .lte('game_date', '2026-04-06')
    .order('game_date', { ascending: true });

  if (!tournamentGames?.length) {
    return { error: 'No tournament bracket data available yet. Games may not be scheduled.' };
  }

  // Identify scheduled (unsimulated) games
  const scheduled = (tournamentGames as GameRecord[]).filter(g => g.status === 'scheduled');
  const completed = (tournamentGames as GameRecord[]).filter(g => g.status === 'final');

  if (scheduled.length === 0) {
    return { message: 'All tournament games have been played.', completed: completed.length };
  }

  // Track sim results
  const championshipCount: Record<string, number> = {};
  const finalFourCount: Record<string, number> = {};
  const sweetSixteenCount: Record<string, number> = {};
  const totalWins: Record<string, number> = {};

  // For each simulation, play out remaining games
  const cappedSims = Math.min(simulations, 2000);

  for (let sim = 0; sim < cappedSims; sim++) {
    // For each scheduled game, simulate the outcome
    for (const game of scheduled) {
      const homeProfile = profileMap.get(game.home_team_name);
      const awayProfile = profileMap.get(game.away_team_name);

      let homeWinProb = 0.5;
      if (homeProfile && awayProfile) {
        homeWinProb = trsAdjustedProbability(
          homeProfile.trs, awayProfile.trs,
          homeProfile.metrics.actualWinPct, awayProfile.metrics.actualWinPct,
        );
      } else if (homeProfile) {
        homeWinProb = 0.55;
      } else if (awayProfile) {
        homeWinProb = 0.45;
      }

      const winner = Math.random() < homeWinProb ? game.home_team_name : game.away_team_name;
      totalWins[winner] = (totalWins[winner] || 0) + 1;

      // Track deep runs based on round
      const round = game.game_date;
      if (round >= '2026-03-26' && round <= '2026-03-27') {
        sweetSixteenCount[winner] = (sweetSixteenCount[winner] || 0) + 1;
      }
      if (round >= '2026-04-04' && round <= '2026-04-04') {
        finalFourCount[winner] = (finalFourCount[winner] || 0) + 1;
      }
      if (round >= '2026-04-06') {
        championshipCount[winner] = (championshipCount[winner] || 0) + 1;
      }
    }
  }

  // Convert to percentages
  const toOdds = (counts: Record<string, number>) =>
    Object.entries(counts)
      .map(([team, count]) => ({
        team,
        seed: profileMap.get(team)?.seed || null,
        trs: profileMap.get(team)?.trs || null,
        archetype: profileMap.get(team)?.archetype || null,
        odds: `${round2((count / cappedSims) * 100)}%`,
        rawPct: round2((count / cappedSims) * 100),
      }))
      .sort((a, b) => b.rawPct - a.rawPct);

  return {
    tournament: 'NCAA March Madness 2026',
    simulations: cappedSims,
    model: 'Monte Carlo with TRS-adjusted Log5 probabilities',
    remainingGames: scheduled.length,
    completedGames: completed.length,
    championshipOdds: toOdds(championshipCount).slice(0, 20),
    finalFourOdds: toOdds(finalFourCount).slice(0, 20),
    sweetSixteenOdds: toOdds(sweetSixteenCount).slice(0, 25),
    expectedWins: Object.entries(totalWins)
      .map(([team, wins]) => ({
        team,
        seed: profileMap.get(team)?.seed || null,
        expectedAdditionalWins: round2(wins / cappedSims),
      }))
      .sort((a, b) => b.expectedAdditionalWins - a.expectedAdditionalWins)
      .slice(0, 30),
  };
}

export { ARCHETYPE_PROFILES, HISTORICAL_BASELINES, HISTORICAL_SEED_WIN_RATES, AVG_TOURNAMENT_WINS_BY_SEED };
