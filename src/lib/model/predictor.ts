// Multi-factor Prediction Model
// Combines Elo, advanced metrics, schedule factors, and market odds
// Outputs probability with confidence interval

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SupabaseClient = any;

import { getEloRatings } from '../analytics';
import { getStrengthOfSchedule, getScheduleFactors, pythagoreanExpectation } from '../metrics';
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
  eloDiff: number;            // Home Elo - Away Elo + home advantage
  sosDiff: number;            // Home SOS - Away SOS
  momentumDiff: number;       // Home recent form - Away recent form (Elo change last 5)
  marginDiff: number;         // Home avg margin - Away avg margin
  restDiff: number;           // Home rest days - Away rest days (0 if unknown)
  pythLuckHome: number;       // Home Pythagorean luck (positive = lucky → regression risk)
  pythLuckAway: number;       // Away Pythagorean luck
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
// Feature extraction
// ============================================================

const SPORT_TYPE_MAP: Record<string, string> = {
  nba: 'basketball_nba', nfl: 'football_nfl', mlb: 'baseball',
  ncaab: 'basketball', cfb: 'football_college', nhl: 'hockey_nhl',
};

const ELO_HOME_ADVANTAGE: Record<string, number> = {
  nba: 65, nfl: 50, mlb: 30, ncaab: 65, cfb: 75, nhl: 40,
};

async function extractFeatures(
  supabase: SupabaseClient,
  sport: string,
  homeTeam: string,
  awayTeam: string,
  eloData: { topTeams: { name: string; elo: number; recentForm: number }[] },
): Promise<{ features: FeatureVector; homeElo: number; awayElo: number } | null> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const allTeams = (eloData.topTeams || []) as any[];

  const homeEloTeam = allTeams.find((t: { name: string }) =>
    t.name.toLowerCase().includes(homeTeam.toLowerCase()));
  const awayEloTeam = allTeams.find((t: { name: string }) =>
    t.name.toLowerCase().includes(awayTeam.toLowerCase()));

  if (!homeEloTeam || !awayEloTeam) return null;

  const homeAdv = ELO_HOME_ADVANTAGE[sport] || 50;

  // Get game data for margin and Pythagorean analysis
  const sportType = SPORT_TYPE_MAP[sport];
  const { data: homeGames } = await supabase
    .from('espn_games_cache')
    .select('home_team_name, home_score, away_score, game_date')
    .eq('sport_type', sportType)
    .eq('status', 'final')
    .or(`home_team_name.ilike.%${homeTeam}%,away_team_name.ilike.%${homeTeam}%`)
    .order('game_date', { ascending: true });

  const { data: awayGames } = await supabase
    .from('espn_games_cache')
    .select('home_team_name, home_score, away_score, game_date')
    .eq('sport_type', sportType)
    .eq('status', 'final')
    .or(`home_team_name.ilike.%${awayTeam}%,away_team_name.ilike.%${awayTeam}%`)
    .order('game_date', { ascending: true });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function getMarginAndPyth(games: any[], teamName: string): { avgMargin: number; luck: number } {
    if (!games?.length) return { avgMargin: 0, luck: 0 };
    let pf = 0, pa = 0, wins = 0;
    const margins: number[] = [];
    for (const g of games) {
      const isHome = (g.home_team_name || '').toLowerCase().includes(teamName.toLowerCase());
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

  const homeMetrics = getMarginAndPyth(homeGames, homeTeam);
  const awayMetrics = getMarginAndPyth(awayGames, awayTeam);

  return {
    features: {
      eloDiff: homeEloTeam.elo + homeAdv - awayEloTeam.elo,
      sosDiff: 0, // Could compute from SOS module but expensive; use 0 for now
      momentumDiff: (homeEloTeam.recentForm || 0) - (awayEloTeam.recentForm || 0),
      marginDiff: homeMetrics.avgMargin - awayMetrics.avgMargin,
      restDiff: 0, // Would need schedule data; use 0
      pythLuckHome: homeMetrics.luck,
      pythLuckAway: awayMetrics.luck,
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
  eloData: { topTeams: { name: string; elo: number; recentForm: number }[] },
): Promise<{ model: LogisticRegressionModel; sampleSize: number } | null> {
  const cached = modelCache.get(sport);
  if (cached && Date.now() - cached.trainedAt < MODEL_TTL) {
    return { model: cached.model, sampleSize: cached.sampleSize };
  }

  const sportType = SPORT_TYPE_MAP[sport];
  if (!sportType) return null;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const allTeams = (eloData.topTeams || []) as any[];
  const eloMap = new Map(allTeams.map((t: { name: string; elo: number; recentForm: number }) =>
    [t.name.toLowerCase(), t]));

  // Get recent completed games for training
  const { data: games } = await supabase
    .from('espn_games_cache')
    .select('home_team_name, away_team_name, home_score, away_score')
    .eq('sport_type', sportType)
    .eq('status', 'final')
    .order('game_date', { ascending: false })
    .limit(500); // Last 500 games

  if (!games?.length || games.length < 50) return null;

  const homeAdv = ELO_HOME_ADVANTAGE[sport] || 50;

  // Build training data: features = [eloDiff, momentumDiff], outcome = homeWin (0 or 1)
  const X: number[][] = [];
  const y: number[] = [];

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const g of games as any[]) {
    const homeName = (g.home_team_name || '').toLowerCase();
    const awayName = (g.away_team_name || '').toLowerCase();

    // Find Elo by substring match
    let homeElo: { elo: number; recentForm: number } | undefined;
    let awayElo: { elo: number; recentForm: number } | undefined;

    for (const [key, val] of eloMap) {
      if (homeName.includes(key.split(' ')[0]) || key.includes(homeName.split(' ')[0])) {
        if (!homeElo) homeElo = val;
      }
      if (awayName.includes(key.split(' ')[0]) || key.includes(awayName.split(' ')[0])) {
        if (!awayElo) awayElo = val;
      }
    }

    if (!homeElo || !awayElo) continue;

    const eloDiff = homeElo.elo + homeAdv - awayElo.elo;
    const momentumDiff = (homeElo.recentForm || 0) - (awayElo.recentForm || 0);

    X.push([eloDiff, momentumDiff]);
    y.push((g.home_score ?? 0) > (g.away_score ?? 0) ? 1 : 0);
  }

  if (X.length < 30) return null;

  try {
    const model = fitLogistic(X, y, {
      featureNames: ['eloDiff', 'momentumDiff'],
      maxIter: 20,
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
 * Generate a multi-factor prediction for a matchup
 *
 * Combines:
 * 1. Elo-based probability (always available)
 * 2. Logistic regression trained on recent games (when enough data)
 * 3. Market odds (when available via odds engine)
 *
 * Returns: ensemble probability with confidence interval
 */
export async function predictGame(
  supabase: SupabaseClient,
  sport: string,
  homeTeam: string,
  awayTeam: string,
  marketHomeProb?: number, // Optional: pass in from odds engine
): Promise<ModelPrediction | { error: string }> {
  // Get Elo data
  const eloData = await getEloRatings(supabase, sport);
  if (eloData.error) return { error: `Elo unavailable: ${eloData.error}` };

  // Extract features
  const featureResult = await extractFeatures(supabase, sport, homeTeam, awayTeam, eloData);
  if (!featureResult) {
    return { error: `Could not find teams "${homeTeam}" and/or "${awayTeam}" in Elo rankings.` };
  }

  const { features, homeElo, awayElo } = featureResult;
  const homeAdv = ELO_HOME_ADVANTAGE[sport] || 50;

  // Source 1: Elo probability
  const eloProbHome = 1 / (1 + Math.pow(10, (awayElo - (homeElo + homeAdv)) / 400));
  const eloSource = { homeWinProb: Math.round(eloProbHome * 1000) / 10, weight: 0.4 };

  // Source 2: Logistic regression
  let regressionSource: { homeWinProb: number; weight: number } | null = null;
  let regressionPrediction = null;
  const trained = await getOrTrainModel(supabase, sport, eloData);

  if (trained) {
    try {
      regressionPrediction = predictLogistic(trained.model, [features.eloDiff, features.momentumDiff]);
      regressionSource = {
        homeWinProb: Math.round(regressionPrediction.probability * 1000) / 10,
        weight: 0.35,
      };
    } catch {
      // Regression failed — use Elo only
    }
  }

  // Source 3: Market odds (if provided)
  let marketSource: { homeWinProb: number; weight: number } | null = null;
  if (marketHomeProb != null && marketHomeProb > 0 && marketHomeProb < 1) {
    marketSource = {
      homeWinProb: Math.round(marketHomeProb * 1000) / 10,
      weight: 0.35,
    };
  }

  // Ensemble: weighted average of available sources
  const sources = [eloSource];
  if (regressionSource) sources.push(regressionSource);
  if (marketSource) sources.push(marketSource);

  // Normalize weights
  const totalWeight = sources.reduce((s, src) => s + src.weight, 0);
  const ensembleHomeProb = sources.reduce((s, src) =>
    s + (src.homeWinProb / 100) * (src.weight / totalWeight), 0);

  // Confidence interval
  let ciLower: number, ciUpper: number;
  if (regressionPrediction) {
    ciLower = regressionPrediction.confidence.lower;
    ciUpper = regressionPrediction.confidence.upper;
  } else {
    // Approximate CI from source disagreement
    const probs = sources.map(s => s.homeWinProb / 100);
    const sd = probs.length > 1 ? stdDev(probs) : 0.08; // Default uncertainty
    ciLower = Math.max(0.01, ensembleHomeProb - 1.645 * sd);
    ciUpper = Math.min(0.99, ensembleHomeProb + 1.645 * sd);
  }

  // Key factors
  const keyFactors: string[] = [];
  if (features.eloDiff > 100) keyFactors.push(`Strong Elo advantage: ${homeTeam} (${homeElo}) vs ${awayTeam} (${awayElo})`);
  else if (features.eloDiff < -100) keyFactors.push(`${awayTeam} has Elo advantage despite being away`);
  else keyFactors.push('Elo ratings are close — competitive matchup');

  if (Math.abs(features.momentumDiff) > 30) {
    const hot = features.momentumDiff > 0 ? homeTeam : awayTeam;
    keyFactors.push(`${hot} has significantly better recent momentum`);
  }

  if (Math.abs(features.pythLuckHome) >= 3) {
    keyFactors.push(`${homeTeam} Pythagorean luck: ${features.pythLuckHome > 0 ? '+' : ''}${features.pythLuckHome.toFixed(1)} wins — ${features.pythLuckHome > 0 ? 'regression risk' : 'due for improvement'}`);
  }
  if (Math.abs(features.pythLuckAway) >= 3) {
    keyFactors.push(`${awayTeam} Pythagorean luck: ${features.pythLuckAway > 0 ? '+' : ''}${features.pythLuckAway.toFixed(1)} wins — ${features.pythLuckAway > 0 ? 'regression risk' : 'due for improvement'}`);
  }

  if (marketSource && Math.abs(eloSource.homeWinProb - marketSource.homeWinProb) > 5) {
    keyFactors.push(`Model-market disagreement: Elo says ${eloSource.homeWinProb}%, market says ${marketSource.homeWinProb}%`);
  }

  // Method description
  const methodParts = ['Elo'];
  if (regressionSource) methodParts.push('Logistic Regression');
  if (marketSource) methodParts.push('Market Odds');
  const method = `Ensemble (${methodParts.join(' + ')})`;

  return {
    homeTeam,
    awayTeam,
    sport,
    model: {
      homeWinProb: Math.round(ensembleHomeProb * 1000) / 10,
      awayWinProb: Math.round((1 - ensembleHomeProb) * 1000) / 10,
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
