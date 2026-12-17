// Multi-factor Prediction Model — Moneyball Engine
// Combines Elo, advanced sport-specific metrics, schedule factors, and market odds
// Outputs probability with confidence interval and key factor explanations

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SupabaseClient = any;

import { getEloRatings, eloTeamList } from '../analytics';
import { getTeamAliases } from '../team-directory';
import { getSeasonWindow } from '../season';
import { getSourceWeights } from './weights';
import {
  getStrengthOfSchedule, getScheduleFactors, pythagoreanExpectation,
  getNBAAdvancedStats, getNFLAdvancedStats, getMLBAdvancedStats,
  getNHLAdvancedStats, getNBAShotValue, getNBAClutchProfile,
} from '../metrics';
import { toolResultCache, buildToolCacheKey } from '../cache';
import {
  fitLogistic, predictLogistic, normalCDF,
  mean, stdDev, proportionConfidenceInterval,
  brierScore,
  type LogisticRegressionModel,
} from '../math';

// ============================================================
// Types
// ============================================================

export interface FeatureVector {
  // Core features (all sports)
  eloDiff: number;            // Home Elo - Away Elo + home advantage
  sosDiff: number;            // Home SOS - Away SOS (2nd-order RPI-style)
  momentumDiff: number;       // Home recent form - Away recent form (Elo change last 5)
  marginDiff: number;         // Home avg margin - Away avg margin
  restDiff: number;           // Home rest days - Away rest days (0 if unknown)
  pythLuckHome: number;       // Home Pythagorean luck (positive = lucky → regression risk)
  pythLuckAway: number;       // Away Pythagorean luck

  // Sport-specific features (optional — model degrades gracefully)
  sportSpecific?: SportFeatures;
}

/** Sport-specific features extracted from the metrics modules */
export interface SportFeatures {
  sport: string;

  // NBA: Net Rating, pace, Four Factors differentials
  netRatingDiff?: number;     // Home NetRtg - Away NetRtg (per 100 possessions)
  paceDiff?: number;          // Pace differential
  shotQualityDiff?: number;   // Home xPPS vs league - Away xPPS vs league (shot-diet edge)
  shotMakingDiff?: number;    // Home actual-vs-expected PPS - Away (finishing edge)
  clutchEdgeDiff?: number;    // Home close-game winPct edge - Away close-game winPct edge

  // NFL: Margin consistency, close-game performance
  marginStdDevDiff?: number;  // Home consistency - Away consistency (lower = more consistent)
  oneScoreWinPctDiff?: number;// Close-game win% differential

  // MLB: Run differential, Poisson lambda
  runDiffPerGameDiff?: number;// Per-game run diff differential
  homeRunRate?: number;       // Home team's runs/game (Poisson lambda proxy)
  awayRunRate?: number;       // Away team's runs/game

  // Hockey: Goal differential
  goalDiffPerGameDiff?: number;

  // Soccer: Not computed here (Poisson is matchup-specific, uses simulateSoccerMatch)
}

export interface ModelPrediction {
  homeTeam: string;
  awayTeam: string;
  sport: string;

  // Multi-factor model output
  model: {
    homeWinProb: number;
    awayWinProb: number;
    confidence: { lower: number; upper: number };
    method: string;
  };

  // Individual source probabilities
  sources: {
    elo: { homeWinProb: number; weight: number } | null;
    regression: { homeWinProb: number; weight: number } | null;
    market: { homeWinProb: number; weight: number } | null;
  };

  // Feature importance (what drove the prediction)
  keyFactors: string[];

  // Metadata
  features: FeatureVector | null;
  sampleSize: number;
}

// ============================================================
// Constants
// ============================================================

const SPORT_TYPE_MAP: Record<string, string> = {
  nba: 'basketball_nba', nfl: 'football_nfl', mlb: 'baseball',
  ncaab: 'basketball', cfb: 'football_college', nhl: 'hockey_nhl',
};

const ELO_HOME_ADVANTAGE: Record<string, number> = {
  nba: 65, nfl: 50, mlb: 30, ncaab: 65, cfb: 75, nhl: 40,
};

/**
 * Features the regression trains on — and therefore the ONLY features it may
 * predict with. Sport-specific metrics (shot quality, clutch, consistency)
 * feed the keyFactors narrative but are NOT appended to the model input: an
 * earlier version computed them at prediction time and then sliced/padded the
 * vector to fit the trained shape, silently discarding them. Widening this
 * list requires training with the same features (the walk-forward engine in
 * src/lib/backtest measures such variants before anything ships here).
 */
const TRAINING_FEATURE_NAMES = ['eloDiff', 'momentumDiff', 'marginDiff', 'pythLuckDiff'];

function normalizeTeamName(value: string): string {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function scoreTeamMatch(query: string, candidate: string, abbrev?: string): number {
  const normalizedQuery = normalizeTeamName(query);
  const normalizedCandidate = normalizeTeamName(candidate);
  const normalizedAbbrev = normalizeTeamName(abbrev || '');

  if (!normalizedQuery || !normalizedCandidate) return -1;
  if (normalizedQuery === normalizedCandidate) return 100;
  if (normalizedAbbrev && normalizedQuery === normalizedAbbrev) return 98;
  if (normalizedCandidate.includes(normalizedQuery) || normalizedQuery.includes(normalizedCandidate)) {
    return 95;
  }

  const queryTokens = normalizedQuery.split(' ').filter(Boolean);
  const candidateTokens = normalizedCandidate.split(' ').filter(Boolean);
  const lastQueryToken = queryTokens[queryTokens.length - 1];
  const lastCandidateToken = candidateTokens[candidateTokens.length - 1];

  if (
    lastQueryToken &&
    lastCandidateToken &&
    (lastQueryToken === lastCandidateToken ||
      lastCandidateToken.includes(lastQueryToken) ||
      lastQueryToken.includes(lastCandidateToken))
  ) {
    return 92;
  }

  let overlap = 0;
  for (const queryToken of queryTokens) {
    const matched = candidateTokens.some((candidateToken) =>
      queryToken === candidateToken ||
      queryToken.includes(candidateToken) ||
      candidateToken.includes(queryToken) ||
      (queryToken.length >= 3 &&
        candidateToken.length >= 3 &&
        queryToken.slice(0, 3) === candidateToken.slice(0, 3)),
    );
    if (matched) overlap++;
  }

  if (overlap === 0) return -1;
  return Math.round((overlap / Math.max(queryTokens.length, candidateTokens.length)) * 85);
}

type EloTeamRef = { name: string; abbrev?: string; elo: number; recentForm: number; teamId?: string | null };

export type EloTeamResolution =
  | { team: EloTeamRef }
  | { ambiguous: EloTeamRef[] }
  | { notFound: true };

/**
 * Resolve a team against the full Elo ranking. An ESPN team id, when the
 * caller has one, is authoritative: if it isn't rated (e.g. a non-Division-I
 * opponent with no games this season) the team is unrated — it is never
 * re-bound by name, which would score "UTPB Falcons" as Air Force. Names are
 * for callers without ids, and in college sports names are mascots shared by
 * dozens of schools ("Tigers", "Eagles"), so a tie at the best score is
 * reported as ambiguous rather than bound to whichever school is listed first.
 */
export function resolveEloTeam(
  teams: EloTeamRef[],
  query: string,
  teamId?: string | null,
  aliases?: Map<string, string[]>, // ESPN id -> school names (see team-directory.ts)
): EloTeamResolution {
  if (teamId) {
    const byId = teams.find(team => team.teamId != null && String(team.teamId) === String(teamId));
    return byId ? { team: byId } : { notFound: true };
  }
  let bestScore = -1;
  let best: EloTeamRef[] = [];
  for (const team of teams) {
    const schoolNames = (team.teamId != null && aliases?.get(String(team.teamId))) || [];
    const score = Math.max(
      scoreTeamMatch(query, team.name, team.abbrev),
      ...schoolNames.map(name => scoreTeamMatch(query, name)),
    );
    if (score > bestScore) { bestScore = score; best = [team]; }
    else if (score === bestScore) best.push(team);
  }
  if (bestScore < 70 || best.length === 0) return { notFound: true };
  return best.length === 1 ? { team: best[0] } : { ambiguous: best };
}

function findMatchingEloTeam(teams: EloTeamRef[], query: string, teamId?: string | null): EloTeamRef | null {
  const resolution = resolveEloTeam(teams, query, teamId);
  return 'team' in resolution ? resolution.team : null;
}

function teamNamesMatch(query: string, candidate: string): boolean {
  return scoreTeamMatch(query, candidate) >= 70;
}

// ============================================================
// Sport-specific feature extraction
// ============================================================

/**
 * Extract sport-specific advanced metrics for both teams.
 * Uses cached results to avoid repeated Supabase queries.
 */
async function buildSportFeatures(
  supabase: SupabaseClient,
  sport: string,
  homeTeam: string,
  awayTeam: string,
): Promise<SportFeatures | null> {
  const cacheKey = buildToolCacheKey('sport_features', { sport, home: homeTeam, away: awayTeam });
  const cached = toolResultCache.get(cacheKey);
  if (cached) return cached as SportFeatures;

  let features: SportFeatures | null = null;

  try {
    switch (sport) {
      case 'nba':
      case 'ncaab': {
        if (sport === 'nba') {
          const [homeStats, awayStats, homeShot, awayShot, homeClutch, awayClutch] = await Promise.all([
            getNBAAdvancedStats(supabase, homeTeam),
            getNBAAdvancedStats(supabase, awayTeam),
            getNBAShotValue(supabase, homeTeam).catch(() => ({ error: 'unavailable' })),
            getNBAShotValue(supabase, awayTeam).catch(() => ({ error: 'unavailable' })),
            getNBAClutchProfile(supabase, homeTeam).catch(() => ({ error: 'unavailable' })),
            getNBAClutchProfile(supabase, awayTeam).catch(() => ({ error: 'unavailable' })),
          ]);
          if (!('error' in homeStats) && !('error' in awayStats)) {
            features = {
              sport,
              netRatingDiff: homeStats.netRating - awayStats.netRating,
              paceDiff: homeStats.pace - awayStats.pace,
            };
            if (!('error' in homeShot) && !('error' in awayShot)) {
              features.shotQualityDiff = homeShot.shotQualityIndex - awayShot.shotQualityIndex;
              features.shotMakingDiff = homeShot.shotMakingIndex - awayShot.shotMakingIndex;
            }
            if (!('error' in homeClutch) && !('error' in awayClutch)) {
              features.clutchEdgeDiff = homeClutch.clutchEdge - awayClutch.clutchEdge;
            }
          }
        }
        break;
      }
      case 'nfl':
      case 'cfb': {
        if (sport === 'nfl') {
          const [homeStats, awayStats] = await Promise.all([
            getNFLAdvancedStats(supabase, homeTeam),
            getNFLAdvancedStats(supabase, awayTeam),
          ]);
          if (!('error' in homeStats) && !('error' in awayStats)) {
            features = {
              sport,
              marginStdDevDiff: (homeStats.scoringDistribution?.stdDev ?? 0) -
                                (awayStats.scoringDistribution?.stdDev ?? 0),
              oneScoreWinPctDiff: (homeStats.marginAnalysis?.oneScoreGames?.winPct ?? 50) -
                                 (awayStats.marginAnalysis?.oneScoreGames?.winPct ?? 50),
            };
          }
        }
        break;
      }
      case 'mlb': {
        const [homeStats, awayStats] = await Promise.all([
          getMLBAdvancedStats(supabase, homeTeam),
          getMLBAdvancedStats(supabase, awayTeam),
        ]);
        if (!('error' in homeStats) && !('error' in awayStats)) {
          features = {
            sport,
            runDiffPerGameDiff: homeStats.runDiffPerGame - awayStats.runDiffPerGame,
            homeRunRate: homeStats.runsPerGame,
            awayRunRate: awayStats.runsPerGame,
          };
        }
        break;
      }
      case 'nhl': {
        const [homeStats, awayStats] = await Promise.all([
          getNHLAdvancedStats(supabase, homeTeam),
          getNHLAdvancedStats(supabase, awayTeam),
        ]);
        if (!('error' in homeStats) && !('error' in awayStats)) {
          features = {
            sport,
            goalDiffPerGameDiff: homeStats.goalDiffPerGame - awayStats.goalDiffPerGame,
          };
        }
        break;
      }
    }
  } catch {
    // Sport-specific features are optional — degrade gracefully
  }

  if (features) {
    toolResultCache.set(cacheKey, features);
  }

  return features;
}

// ============================================================
// Feature extraction (core + sport-specific)
// ============================================================

async function extractFeatures(
  supabase: SupabaseClient,
  sport: string,
  homeTeam: string,
  awayTeam: string,
  neutralSite: boolean,
  eloData: { topTeams: { name: string; elo: number; recentForm: number }[]; allTeams?: EloTeamRef[] },
  teamIds?: { home?: string | null; away?: string | null },
): Promise<{ features: FeatureVector; homeElo: number; awayElo: number } | null> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const allTeams = (eloData.allTeams || eloData.topTeams || []) as any[];

  const homeEloTeam = findMatchingEloTeam(allTeams, homeTeam, teamIds?.home);
  const awayEloTeam = findMatchingEloTeam(allTeams, awayTeam, teamIds?.away);

  if (!homeEloTeam || !awayEloTeam) return null;

  const homeAdv = neutralSite ? 0 : (ELO_HOME_ADVANTAGE[sport] || 50);
  const resolvedHomeTeam = homeEloTeam.name;
  const resolvedAwayTeam = awayEloTeam.name;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const homeTeamId = (homeEloTeam as any).teamId ? String((homeEloTeam as any).teamId) : null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const awayTeamId = (awayEloTeam as any).teamId ? String((awayEloTeam as any).teamId) : null;

  // Team history by exact ESPN id when available — ilike name matching pulls
  // in other teams' games ("Sox", "Los Angeles") and misclassifies home/away
  function teamGamesQuery(teamId: string | null, teamName: string) {
    const query = supabase
      .from('espn_games_cache')
      .select('home_team_id, away_team_id, home_team_name, home_score, away_score, game_date')
      .eq('sport_type', SPORT_TYPE_MAP[sport])
      .eq('status', 'final')
      .gte('game_date', getSeasonWindow(sport).start);
    const filtered = teamId
      ? query.or(`home_team_id.eq.${teamId},away_team_id.eq.${teamId}`)
      : query.or(`home_team_name.ilike.%${teamName}%,away_team_name.ilike.%${teamName}%`);
    return filtered.order('game_date', { ascending: true });
  }

  // Parallel data fetch: game history + SOS + schedule + sport-specific
  const [
    { data: homeGames },
    { data: awayGames },
    homeSOS,
    awaySOS,
    homeSchedule,
    awaySchedule,
    sportFeatures,
  ] = await Promise.all([
    teamGamesQuery(homeTeamId, resolvedHomeTeam),
    teamGamesQuery(awayTeamId, resolvedAwayTeam),
    getStrengthOfSchedule(supabase, sport, resolvedHomeTeam).catch(() => null),
    getStrengthOfSchedule(supabase, sport, resolvedAwayTeam).catch(() => null),
    getScheduleFactors(supabase, sport, resolvedHomeTeam).catch(() => null),
    getScheduleFactors(supabase, sport, resolvedAwayTeam).catch(() => null),
    buildSportFeatures(supabase, sport, resolvedHomeTeam, resolvedAwayTeam),
  ]);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function getMarginAndPyth(games: any[], teamName: string, teamId: string | null): { avgMargin: number; luck: number } {
    if (!games?.length) return { avgMargin: 0, luck: 0 };
    let pf = 0, pa = 0, wins = 0;
    const margins: number[] = [];
    for (const g of games) {
      const isHome = teamId
        ? String(g.home_team_id) === teamId
        : teamNamesMatch(teamName, g.home_team_name || '');
      const ts = isHome ? (g.home_score ?? 0) : (g.away_score ?? 0);
      const os = isHome ? (g.away_score ?? 0) : (g.home_score ?? 0);
      margins.push(ts - os);
      pf += ts; pa += os;
      if (ts > os) wins++;
    }
    const pyth = pythagoreanExpectation(pf, pa, games.length, sport);
    return {
      avgMargin: mean(margins),
      luck: wins - pyth.expectedWins,
    };
  }

  const homeMetrics = getMarginAndPyth(homeGames, homeTeam, homeTeamId);
  const awayMetrics = getMarginAndPyth(awayGames, awayTeam, awayTeamId);

  // SOS differential (0 if either unavailable)
  let sosDiff = 0;
  if (homeSOS && !('error' in homeSOS) && awaySOS && !('error' in awaySOS)) {
    sosDiff = homeSOS.combinedSOS - awaySOS.combinedSOS;
  }

  // Rest differential from schedule factors
  let restDiff = 0;
  if (homeSchedule && !('error' in homeSchedule) && awaySchedule && !('error' in awaySchedule)) {
    const homeRest = homeSchedule.nextGame?.restDays ?? 0;
    const awayRest = awaySchedule.nextGame?.restDays ?? 0;
    restDiff = homeRest - awayRest;
  }

  return {
    features: {
      eloDiff: homeEloTeam.elo + homeAdv - awayEloTeam.elo,
      sosDiff,
      momentumDiff: (homeEloTeam.recentForm || 0) - (awayEloTeam.recentForm || 0),
      marginDiff: homeMetrics.avgMargin - awayMetrics.avgMargin,
      restDiff,
      pythLuckHome: homeMetrics.luck,
      pythLuckAway: awayMetrics.luck,
      sportSpecific: sportFeatures ?? undefined,
    },
    homeElo: homeEloTeam.elo,
    awayElo: awayEloTeam.elo,
  };
}

// ============================================================
// Model training (on completed games)
// ============================================================

// In-memory model cache (retrain periodically)
const modelCache = new Map<string, { model: LogisticRegressionModel; trainedAt: number; sampleSize: number }>();
const MODEL_TTL = 60 * 60 * 1000; // 1 hour

async function getOrTrainModel(
  supabase: SupabaseClient,
  sport: string,
  eloData: { topTeams: { name: string; elo: number; recentForm: number }[]; allTeams?: EloTeamRef[] },
): Promise<{ model: LogisticRegressionModel; sampleSize: number } | null> {
  const cached = modelCache.get(sport);
  if (cached && Date.now() - cached.trainedAt < MODEL_TTL) {
    return { model: cached.model, sampleSize: cached.sampleSize };
  }

  const sportType = SPORT_TYPE_MAP[sport];
  if (!sportType) return null;

  // Exact team identity: keyed by ESPN id (fallback: exact lowercase name).
  // The old first-word substring matching collided ("Los Angeles Lakers" vs
  // "Los Angeles Clippers"), silently training on wrong Elo values.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const allTeams = (eloData.allTeams || eloData.topTeams || []) as any[];
  const eloByTeamId = new Map(
    allTeams.filter(t => t.teamId).map(t => [String(t.teamId), t]));
  const eloByName = new Map(
    allTeams.map((t: { name: string }) => [t.name.toLowerCase(), t]));

  // Get recent completed games for training (this season only)
  const { data: games } = await supabase
    .from('espn_games_cache')
    .select('home_team_id, away_team_id, home_team_name, away_team_name, home_score, away_score')
    .eq('sport_type', sportType)
    .eq('status', 'final')
    .gte('game_date', getSeasonWindow(sport).start)
    .order('game_date', { ascending: false })
    .limit(500); // Last 500 games

  if (!games?.length || games.length < 50) return null;

  const homeAdv = ELO_HOME_ADVANTAGE[sport] || 50;

  // Build training data with enriched features
  const X: number[][] = [];
  const y: number[] = [];

  // Pre-compute margin and Pythagorean data for all teams in training set
  const teamMargins = new Map<string, { avgMargin: number; luck: number }>();
  const teamGames = new Map<string, { pf: number; pa: number; wins: number; count: number }>();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const g of games as any[]) {
    const homeName = (g.home_team_name || '').toLowerCase();
    const awayName = (g.away_team_name || '').toLowerCase();
    const hs = g.home_score ?? 0;
    const as_ = g.away_score ?? 0;

    for (const [name, isHome] of [[homeName, true], [awayName, false]] as [string, boolean][]) {
      if (!teamGames.has(name)) teamGames.set(name, { pf: 0, pa: 0, wins: 0, count: 0 });
      const tg = teamGames.get(name)!;
      tg.pf += isHome ? hs : as_;
      tg.pa += isHome ? as_ : hs;
      tg.wins += (isHome ? hs > as_ : as_ > hs) ? 1 : 0;
      tg.count++;
    }
  }

  for (const [name, data] of teamGames) {
    const pyth = pythagoreanExpectation(data.pf, data.pa, data.count, sport);
    teamMargins.set(name, {
      avgMargin: data.count > 0 ? (data.pf - data.pa) / data.count : 0,
      luck: data.wins - pyth.expectedWins,
    });
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const g of games as any[]) {
    const homeName = (g.home_team_name || '').toLowerCase();
    const awayName = (g.away_team_name || '').toLowerCase();

    // Exact lookup: ESPN id first, exact name fallback — never substrings
    const homeElo: { elo: number; recentForm: number } | undefined =
      eloByTeamId.get(String(g.home_team_id)) ?? eloByName.get(homeName);
    const awayElo: { elo: number; recentForm: number } | undefined =
      eloByTeamId.get(String(g.away_team_id)) ?? eloByName.get(awayName);

    if (!homeElo || !awayElo) continue;

    const eloDiff = homeElo.elo + homeAdv - awayElo.elo;
    const momentumDiff = (homeElo.recentForm || 0) - (awayElo.recentForm || 0);

    // Enriched features
    const homeMargin = teamMargins.get(homeName) || { avgMargin: 0, luck: 0 };
    const awayMargin = teamMargins.get(awayName) || { avgMargin: 0, luck: 0 };
    const marginDiff = homeMargin.avgMargin - awayMargin.avgMargin;
    const pythLuckDiff = homeMargin.luck - awayMargin.luck;

    X.push([eloDiff, momentumDiff, marginDiff, pythLuckDiff]);
    y.push((g.home_score ?? 0) > (g.away_score ?? 0) ? 1 : 0);
  }

  if (X.length < 30) return null;

  try {
    const model = fitLogistic(X, y, {
      featureNames: TRAINING_FEATURE_NAMES,
      maxIter: 25,
    });

    modelCache.set(sport, { model, trainedAt: Date.now(), sampleSize: X.length });
    return { model, sampleSize: X.length };
  } catch {
    return null;
  }
}

// ============================================================
// Main prediction function
// ============================================================

/**
 * Generate a multi-factor Moneyball prediction for a matchup
 *
 * Combines:
 * 1. Elo-based probability (always available)
 * 2. Logistic regression trained on enriched features (when enough data)
 * 3. Market odds (when available via odds engine)
 *
 * Enriched features vs. old model:
 * - Old: [eloDiff, momentumDiff] (2 features)
 * - New: [eloDiff, momentumDiff, marginDiff, pythLuckDiff] + sport-specific (4-6 features)
 * - Plus: SOS and rest days factored into key factors and Elo adjustment
 *
 * Returns: ensemble probability with confidence interval
 */
export async function predictGame(
  supabase: SupabaseClient,
  sport: string,
  homeTeam: string,
  awayTeam: string,
  marketHomeProb?: number,
  injuryAdjustments?: { home: number; away: number }, // Elo adjustments from player impact
  options?: { neutralSite?: boolean; homeTeamId?: string | null; awayTeamId?: string | null },
): Promise<ModelPrediction | { error: string }> {
  // Per-sport source weights, measured by the walk-forward backtest
  const weights = getSourceWeights(sport);
  const neutral = options?.neutralSite === true;

  // Get Elo data
  const eloData = await getEloRatings(supabase, sport);
  if (eloData.error) return { error: `Elo unavailable: ${eloData.error}` };

  // Resolve each team once — ESPN id when given, else name/abbreviation or
  // (college) school name — and refuse to guess between same-named teams.
  // Feature extraction then binds by the resolved id, so both stages agree.
  const ranking = eloTeamList(eloData) as EloTeamRef[];
  const aliases = await getTeamAliases(sport);
  const resolvedIds: { home?: string | null; away?: string | null } = {};
  for (const [label, query, id] of [
    ['home', homeTeam, options?.homeTeamId], ['away', awayTeam, options?.awayTeamId],
  ] as const) {
    const resolution = resolveEloTeam(ranking, query, id, aliases);
    if ('ambiguous' in resolution) {
      const candidates = resolution.ambiguous.slice(0, 40).map(team => {
        const school = team.teamId != null ? aliases.get(String(team.teamId))?.[0] : undefined;
        return `${school || team.name} (${team.abbrev || '?'})`;
      }).join(', ');
      return {
        error: `"${query}" (${label}) matches ${resolution.ambiguous.length} teams: ${candidates}. ` +
          'Retry with the school name or abbreviation.',
      };
    }
    if ('team' in resolution) resolvedIds[label] = resolution.team.teamId ?? null;
  }

  // Extract features (now includes SOS, rest, sport-specific)
  const featureResult = await extractFeatures(supabase, sport, homeTeam, awayTeam, neutral, eloData, resolvedIds);
  if (!featureResult) {
    return { error: `Could not find teams "${homeTeam}" and/or "${awayTeam}" in Elo rankings.` };
  }

  const { features, homeElo: rawHomeElo, awayElo: rawAwayElo } = featureResult;
  // Neutral sites get no home-court Elo bonus (matches the Elo updater)
  const homeAdv = neutral ? 0 : (ELO_HOME_ADVANTAGE[sport] || 50);

  // Apply injury adjustments if provided
  const homeElo = rawHomeElo + (injuryAdjustments?.home ?? 0);
  const awayElo = rawAwayElo + (injuryAdjustments?.away ?? 0);

  // Source 1: Elo probability (with injury adjustments)
  const eloProbHome = 1 / (1 + Math.pow(10, (awayElo - (homeElo + homeAdv)) / 400));
  const eloSource = { homeWinProb: Math.round(eloProbHome * 1000) / 10, weight: weights.elo };

  // Source 2: Logistic regression (enriched features).
  // Skipped where the backtest measured it as harmful (weight 0 — e.g. MLB,
  // where game-level features carry no pitcher information).
  let regressionSource: { homeWinProb: number; weight: number } | null = null;
  let regressionPrediction = null;
  const trained = weights.regression > 0 ? await getOrTrainModel(supabase, sport, eloData) : null;

  if (trained) {
    try {
      const pythLuckDiff = features.pythLuckHome - features.pythLuckAway;
      // Exactly the features the model was trained on, in training order.
      // Sport-specific metrics stay out of this vector (see
      // TRAINING_FEATURE_NAMES) — they inform keyFactors, not coefficients
      // the model never learned.
      const predictionFeatures = [
        features.eloDiff + (injuryAdjustments?.home ?? 0) - (injuryAdjustments?.away ?? 0),
        features.momentumDiff,
        features.marginDiff,
        pythLuckDiff,
      ];

      regressionPrediction = predictLogistic(trained.model, predictionFeatures);

      if (
        Number.isFinite(regressionPrediction.probability) &&
        Number.isFinite(regressionPrediction.confidence.lower) &&
        Number.isFinite(regressionPrediction.confidence.upper)
      ) {
        regressionSource = {
          homeWinProb: Math.round(regressionPrediction.probability * 1000) / 10,
          weight: weights.regression,
        };
      } else {
        regressionPrediction = null;
      }
    } catch {
      // Regression failed — use Elo only
    }
  }

  // Source 3: Market odds (if provided)
  let marketSource: { homeWinProb: number; weight: number } | null = null;
  if (marketHomeProb != null && marketHomeProb > 0 && marketHomeProb < 1) {
    marketSource = {
      homeWinProb: Math.round(marketHomeProb * 1000) / 10,
      weight: weights.market,
    };
  }

  // Ensemble: weighted average of available sources
  const sources = [eloSource, regressionSource, marketSource]
    .filter((source): source is { homeWinProb: number; weight: number } =>
      source != null && Number.isFinite(source.homeWinProb));

  // Normalize weights
  const totalWeight = sources.reduce((s, src) => s + src.weight, 0);
  const ensembleHomeProb = sources.reduce((s, src) =>
    s + (src.homeWinProb / 100) * (src.weight / totalWeight), 0);
  const safeEnsembleHomeProb = Number.isFinite(ensembleHomeProb)
    ? ensembleHomeProb
    : eloSource.homeWinProb / 100;

  // Confidence interval
  let ciLower: number, ciUpper: number;
  if (
    regressionPrediction &&
    Number.isFinite(regressionPrediction.confidence.lower) &&
    Number.isFinite(regressionPrediction.confidence.upper)
  ) {
    ciLower = regressionPrediction.confidence.lower;
    ciUpper = regressionPrediction.confidence.upper;
  } else {
    // Approximate CI from source disagreement
    const probs = sources.map(s => s.homeWinProb / 100);
    const sd = probs.length > 1 ? stdDev(probs) : 0.08;
    ciLower = Math.max(0.01, safeEnsembleHomeProb - 1.645 * sd);
    ciUpper = Math.min(0.99, safeEnsembleHomeProb + 1.645 * sd);
  }

  // Key factors (enriched with Moneyball insights)
  const keyFactors: string[] = [];

  // Elo factor
  if (features.eloDiff > 100) keyFactors.push(`Strong Elo advantage: ${homeTeam} (${rawHomeElo}) vs ${awayTeam} (${rawAwayElo})`);
  else if (features.eloDiff < -100) keyFactors.push(`${awayTeam} has Elo advantage despite being away`);
  else keyFactors.push('Elo ratings are close — competitive matchup');

  // Injury adjustments
  if (injuryAdjustments) {
    if (injuryAdjustments.home !== 0) {
      keyFactors.push(`${homeTeam} injury adjustment: ${injuryAdjustments.home > 0 ? '+' : ''}${injuryAdjustments.home} Elo`);
    }
    if (injuryAdjustments.away !== 0) {
      keyFactors.push(`${awayTeam} injury adjustment: ${injuryAdjustments.away > 0 ? '+' : ''}${injuryAdjustments.away} Elo`);
    }
  }

  // Momentum
  if (Math.abs(features.momentumDiff) > 30) {
    const hot = features.momentumDiff > 0 ? homeTeam : awayTeam;
    keyFactors.push(`${hot} has significantly better recent momentum`);
  }

  // Pythagorean regression (Moneyball signature)
  if (Math.abs(features.pythLuckHome) >= 3) {
    keyFactors.push(`${homeTeam} Pythagorean luck: ${features.pythLuckHome > 0 ? '+' : ''}${features.pythLuckHome.toFixed(1)} wins — ${features.pythLuckHome > 0 ? 'regression risk' : 'due for improvement'}`);
  }
  if (Math.abs(features.pythLuckAway) >= 3) {
    keyFactors.push(`${awayTeam} Pythagorean luck: ${features.pythLuckAway > 0 ? '+' : ''}${features.pythLuckAway.toFixed(1)} wins — ${features.pythLuckAway > 0 ? 'regression risk' : 'due for improvement'}`);
  }

  // SOS factor
  if (Math.abs(features.sosDiff) >= 0.03) {
    const stronger = features.sosDiff > 0 ? homeTeam : awayTeam;
    keyFactors.push(`${stronger} faced tougher schedule (SOS diff: ${(features.sosDiff * 100).toFixed(1)}%)`);
  }

  // Rest advantage
  if (Math.abs(features.restDiff) >= 2) {
    const rested = features.restDiff > 0 ? homeTeam : awayTeam;
    keyFactors.push(`${rested} has ${Math.abs(features.restDiff)}-day rest advantage`);
  }

  // Sport-specific factors
  if (features.sportSpecific) {
    const sf = features.sportSpecific;
    if (sf.netRatingDiff != null && Math.abs(sf.netRatingDiff) >= 3) {
      const better = sf.netRatingDiff > 0 ? homeTeam : awayTeam;
      keyFactors.push(`${better} has ${Math.abs(sf.netRatingDiff).toFixed(1)} better Net Rating per 100 possessions`);
    }
    if (sf.shotQualityDiff != null && Math.abs(sf.shotQualityDiff) >= 1.5) {
      const better = sf.shotQualityDiff > 0 ? homeTeam : awayTeam;
      keyFactors.push(`${better} generates better shots (xPPS edge: ${Math.abs(sf.shotQualityDiff).toFixed(1)})`);
    }
    if (sf.shotMakingDiff != null && Math.abs(sf.shotMakingDiff) >= 2) {
      const hotter = sf.shotMakingDiff > 0 ? homeTeam : awayTeam;
      keyFactors.push(`${hotter} is finishing above expected on the same shot mix — ${sf.shotMakingDiff > 0 ? 'hot, but watch for regression' : 'cold, due for positive regression'}`);
    }
    if (sf.clutchEdgeDiff != null && Math.abs(sf.clutchEdgeDiff) >= 10) {
      const sharper = sf.clutchEdgeDiff > 0 ? homeTeam : awayTeam;
      keyFactors.push(`${sharper} has a ${Math.abs(sf.clutchEdgeDiff).toFixed(0)}-pt close-game winPct edge — likely noise, but Moneyball flag`);
    }
    if (sf.marginStdDevDiff != null && Math.abs(sf.marginStdDevDiff) >= 3) {
      const consistent = sf.marginStdDevDiff < 0 ? homeTeam : awayTeam;
      keyFactors.push(`${consistent} is more consistent (lower scoring variance)`);
    }
    if (sf.goalDiffPerGameDiff != null && Math.abs(sf.goalDiffPerGameDiff) >= 0.5) {
      const better = sf.goalDiffPerGameDiff > 0 ? homeTeam : awayTeam;
      keyFactors.push(`${better} has ${Math.abs(sf.goalDiffPerGameDiff).toFixed(2)} better goal differential per game`);
    }
  }

  // Model-market disagreement (Moneyball core)
  if (marketSource && Math.abs(eloSource.homeWinProb - marketSource.homeWinProb) > 5) {
    keyFactors.push(`Model-market disagreement: Model says ${eloSource.homeWinProb}%, market says ${marketSource.homeWinProb}%`);
  }

  // Method description
  const methodParts = ['Elo'];
  const regressionFeatureCount = trained?.model?.featureNames?.length
    ? trained.model.featureNames.length - 1
    : Math.max(0, trained?.model?.coefficients.length ?? 5) - 1;
  if (regressionSource) methodParts.push(`Logistic Regression (${regressionFeatureCount || 4} features)`);
  if (marketSource) methodParts.push('Market Odds');
  if (injuryAdjustments && (injuryAdjustments.home !== 0 || injuryAdjustments.away !== 0)) {
    methodParts.push('Injury-Adjusted');
  }
  if (neutral) methodParts.push('Neutral Site');
  const method = `Ensemble (${methodParts.join(' + ')})`;

  return {
    homeTeam,
    awayTeam,
    sport,
    model: {
      homeWinProb: Math.round(safeEnsembleHomeProb * 1000) / 10,
      awayWinProb: Math.round((1 - safeEnsembleHomeProb) * 1000) / 10,
      confidence: {
        lower: Math.round(ciLower * 1000) / 10,
        upper: Math.round(ciUpper * 1000) / 10,
      },
      method,
    },
    sources: {
      elo: eloSource,
      regression: regressionSource,
      market: marketSource,
    },
    keyFactors,
    features,
    sampleSize: trained?.sampleSize || 0,
  };
}
