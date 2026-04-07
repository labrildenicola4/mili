// Prediction Tracking System
// Logs Mili's predictions, tracks accuracy over time
// Stored in Supabase for persistence across sessions

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SupabaseClient = any;

import { calibrationReport } from './math';

export interface Prediction {
  sport: string;
  gameId: string;
  homeTeam: string;
  awayTeam: string;
  gameDate: string;
  predictedWinner: string;
  confidence: number; // 0-100
  method: string; // 'elo', 'polymarket', 'combined'
  predictedAt: string;
}

export interface PredictionResult {
  prediction: Prediction;
  actualWinner: string;
  correct: boolean;
}

const SPORT_TYPE_MAP: Record<string, string> = {
  nba: 'basketball_nba',
  nfl: 'football_nfl',
  mlb: 'baseball',
  ncaab: 'basketball',
  cfb: 'football_college',
  nhl: 'hockey_nhl',
};

/**
 * Log a prediction to the database.
 */
export async function logPrediction(
  supabase: SupabaseClient,
  prediction: Prediction,
): Promise<{ success: boolean; error?: string }> {
  const { error } = await supabase
    .from('mili_predictions')
    .upsert({
      id: `${prediction.sport}_${prediction.gameId}`,
      sport: prediction.sport,
      game_id: prediction.gameId,
      home_team: prediction.homeTeam,
      away_team: prediction.awayTeam,
      game_date: prediction.gameDate,
      predicted_winner: prediction.predictedWinner,
      confidence: prediction.confidence,
      method: prediction.method,
      predicted_at: prediction.predictedAt,
    }, { onConflict: 'id' });

  if (error) {
    // Table might not exist yet — degrade gracefully
    if (error.code === '42P01') return { success: false, error: 'Predictions table not set up yet.' };
    return { success: false, error: error.message };
  }
  return { success: true };
}

/**
 * Grade predictions against actual results.
 * Call this after games complete (e.g., in a cron or on-demand).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function gradePredictions(supabase: SupabaseClient, sport: string, date?: string): Promise<any> {
  const sportType = SPORT_TYPE_MAP[sport];
  if (!sportType) return { error: `Unknown sport: ${sport}` };

  // Get ungraded predictions
  let q = supabase
    .from('mili_predictions')
    .select('*')
    .eq('sport', sport)
    .is('actual_winner', null);
  if (date) q = q.eq('game_date', date);
  const { data: predictions, error } = await q.limit(50);

  if (error) return { error: error.message };
  if (!predictions?.length) return { message: 'No ungraded predictions found.' };

  let graded = 0;
  let correct = 0;

  for (const pred of predictions) {
    // Look up the actual game result
    const { data: game } = await supabase
      .from('espn_games_cache')
      .select('home_team_name, away_team_name, home_score, away_score, status')
      .eq('sport_type', sportType)
      .eq('espn_game_id', pred.game_id)
      .eq('status', 'final')
      .single();

    if (!game) continue; // Game not finished yet

    const homeWon = (game.home_score ?? 0) > (game.away_score ?? 0);
    const actualWinner = homeWon ? game.home_team_name : game.away_team_name;
    const isCorrect = actualWinner.toLowerCase().includes(pred.predicted_winner.toLowerCase())
      || pred.predicted_winner.toLowerCase().includes(actualWinner.toLowerCase());

    // Update the prediction with the result
    await supabase
      .from('mili_predictions')
      .update({
        actual_winner: actualWinner,
        correct: isCorrect,
        graded_at: new Date().toISOString(),
      })
      .eq('id', pred.id);

    graded++;
    if (isCorrect) correct++;
  }

  return { graded, correct, accuracy: graded > 0 ? Math.round((correct / graded) * 1000) / 10 : 0 };
}

/**
 * Get Mili's prediction record with proper calibration metrics.
 * Includes Brier score, calibration curve, and win-rate breakdowns.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function getPredictionRecord(supabase: SupabaseClient, sport?: string): Promise<any> {
  let q = supabase
    .from('mili_predictions')
    .select('sport, correct, confidence, method, game_date')
    .not('correct', 'is', null); // Only graded predictions
  if (sport) q = q.eq('sport', sport);
  const { data, error } = await q;

  if (error) {
    if (error.code === '42P01') return { error: 'Predictions table not set up yet. Run the migration first.' };
    return { error: error.message };
  }
  if (!data?.length) return { message: 'No graded predictions yet.' };

  // Build forecast/outcome arrays for proper calibration math
  const forecasts: number[] = [];
  const outcomes: number[] = [];
  for (const p of data) {
    forecasts.push(p.confidence / 100); // Convert 0-100 to 0-1
    outcomes.push(p.correct ? 1 : 0);
  }

  // Proper calibration metrics via the math library
  const calibration = calibrationReport(forecasts, outcomes);

  // Overall stats
  const total = data.length;
  const correctCount = data.filter((p: { correct: boolean }) => p.correct).length;
  const overallPct = Math.round((correctCount / total) * 1000) / 10;

  // By sport
  const bySport: Record<string, { total: number; correct: number; pct: number }> = {};
  for (const p of data) {
    if (!bySport[p.sport]) bySport[p.sport] = { total: 0, correct: 0, pct: 0 };
    bySport[p.sport].total++;
    if (p.correct) bySport[p.sport].correct++;
  }
  for (const s of Object.values(bySport)) {
    s.pct = Math.round((s.correct / s.total) * 1000) / 10;
  }

  // By confidence bucket
  const byConfidence: Record<string, { total: number; correct: number; pct: number }> = {};
  for (const p of data) {
    const conf = p.confidence;
    const bucket = conf >= 80 ? '80%+' : conf >= 70 ? '70-79%' : conf >= 60 ? '60-69%' : '50-59%';
    if (!byConfidence[bucket]) byConfidence[bucket] = { total: 0, correct: 0, pct: 0 };
    byConfidence[bucket].total++;
    if (p.correct) byConfidence[bucket].correct++;
  }
  for (const b of Object.values(byConfidence)) {
    b.pct = Math.round((b.correct / b.total) * 1000) / 10;
  }

  // By method
  const byMethod: Record<string, { total: number; correct: number; pct: number }> = {};
  for (const p of data) {
    if (!byMethod[p.method]) byMethod[p.method] = { total: 0, correct: 0, pct: 0 };
    byMethod[p.method].total++;
    if (p.correct) byMethod[p.method].correct++;
  }
  for (const m of Object.values(byMethod)) {
    m.pct = Math.round((m.correct / m.total) * 1000) / 10;
  }

  // Recent form (last 20)
  const sorted = [...data].sort((a: { game_date: string }, b: { game_date: string }) =>
    b.game_date.localeCompare(a.game_date));
  const last20 = sorted.slice(0, 20);
  const last20Correct = last20.filter((p: { correct: boolean }) => p.correct).length;

  return {
    overall: { total, correct: correctCount, accuracy: overallPct },
    calibration: {
      brierScore: Math.round(calibration.brierScore * 10000) / 10000,
      brierSkillScore: Math.round(calibration.brierSkillScore * 10000) / 10000,
      rating: calibration.rating,
      sharpness: Math.round(calibration.sharpness * 10000) / 10000,
      calibrationCurve: calibration.calibrationCurve,
      baseRate: Math.round(calibration.baseRate * 1000) / 10,
    },
    bySport,
    byConfidence,
    byMethod,
    recentForm: {
      last20: `${last20Correct}-${20 - last20Correct} (${Math.round((last20Correct / Math.min(last20.length, 20)) * 100)}%)`,
    },
    totalPredictions: total,
  };
}
