// Value Detection Engine
// Scans today's slate for model-vs-market discrepancies
// All output is analytical — never betting advice

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SupabaseClient = any;

import { predictGame } from '../model';
import { getMarketOdds, scanForValue, type ModelVsMarket } from '../odds-engine';
import { expectedValue, kellyCriterion, americanToDecimal, type EVResult } from '../math';

// ============================================================
// Value Logging (for historical tracking)
// ============================================================

export interface ValueEdge {
  sport: string;
  gameId: string;
  homeTeam: string;
  awayTeam: string;
  gameDate: string;
  valueSide: 'home' | 'away';
  modelProb: number;
  marketProb: number;
  edge: number;
  ev: number;
  bestOdds: number;
  kellyFraction: number;
  timestamp: string;
  // After game
  result?: 'win' | 'loss' | null;
  gradedAt?: string;
}

/**
 * Log a detected value edge to Supabase for historical tracking
 */
export async function logValueEdge(
  supabase: SupabaseClient,
  edge: ValueEdge,
): Promise<void> {
  try {
    await supabase
      .from('mili_value_log')
      .upsert({
        id: `${edge.sport}_${edge.gameId}_${edge.valueSide}`,
        sport: edge.sport,
        game_id: edge.gameId,
        home_team: edge.homeTeam,
        away_team: edge.awayTeam,
        game_date: edge.gameDate,
        value_side: edge.valueSide,
        model_prob: edge.modelProb,
        market_prob: edge.marketProb,
        edge: edge.edge,
        ev: edge.ev,
        best_odds: edge.bestOdds,
        kelly_fraction: edge.kellyFraction,
        detected_at: edge.timestamp,
        result: edge.result || null,
        graded_at: edge.gradedAt || null,
      }, { onConflict: 'id' });
  } catch {
    // Logging failure shouldn't break the scan
  }
}

/**
 * Grade past value edges against actual results
 */
export async function gradeValueEdges(
  supabase: SupabaseClient,
  sport: string,
  date: string,
): Promise<{ graded: number; wins: number; losses: number } | { error: string }> {
  const sportTypeMap: Record<string, string> = {
    nba: 'basketball_nba', nfl: 'football_nfl', mlb: 'baseball',
    ncaab: 'basketball', cfb: 'football_college', nhl: 'hockey_nhl',
  };
  const sportType = sportTypeMap[sport];

  // Get ungraded edges for this date
  const { data: edges, error: edgeError } = await supabase
    .from('mili_value_log')
    .select('*')
    .eq('sport', sport)
    .eq('game_date', date)
    .is('result', null);

  if (edgeError || !edges?.length) return { graded: 0, wins: 0, losses: 0 };

  // Get completed games
  const { data: games, error: gameError } = await supabase
    .from('espn_games_cache')
    .select('home_team_name, away_team_name, home_score, away_score')
    .eq('sport_type', sportType)
    .eq('status', 'final')
    .eq('game_date', date);

  if (gameError || !games?.length) return { graded: 0, wins: 0, losses: 0 };

  let graded = 0, wins = 0, losses = 0;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const edge of edges as any[]) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const game = games.find((g: any) =>
      g.home_team_name?.toLowerCase().includes(edge.home_team.toLowerCase()) &&
      g.away_team_name?.toLowerCase().includes(edge.away_team.toLowerCase()));

    if (!game) continue;

    const homeWon = (game.home_score ?? 0) > (game.away_score ?? 0);
    const edgeWon = (edge.value_side === 'home' && homeWon) ||
                    (edge.value_side === 'away' && !homeWon);

    const result = edgeWon ? 'win' : 'loss';

    await supabase
      .from('mili_value_log')
      .update({ result, graded_at: new Date().toISOString() })
      .eq('id', edge.id);

    graded++;
    if (edgeWon) wins++; else losses++;
  }

  return { graded, wins, losses };
}

/**
 * Get Mili's value tracking record
 */
export async function getValueRecord(
  supabase: SupabaseClient,
  sport?: string,
): Promise<{
  total: number;
  wins: number;
  losses: number;
  pending: number;
  hitRate: number;
  avgEdge: number;
  avgEV: number;
  bySport: { sport: string; wins: number; losses: number; hitRate: number }[];
} | { error: string }> {
  let query = supabase.from('mili_value_log').select('*');
  if (sport) query = query.eq('sport', sport);

  const { data: edges, error } = await query;
  if (error) return { error: error.message };
  if (!edges?.length) return { error: 'No value edges logged yet.' };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const graded = edges.filter((e: any) => e.result != null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const wins = graded.filter((e: any) => e.result === 'win').length;
  const losses = graded.length - wins;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pending = edges.filter((e: any) => e.result == null).length;

  // By sport
  const sportMap = new Map<string, { wins: number; losses: number }>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const e of graded as any[]) {
    if (!sportMap.has(e.sport)) sportMap.set(e.sport, { wins: 0, losses: 0 });
    const s = sportMap.get(e.sport)!;
    if (e.result === 'win') s.wins++; else s.losses++;
  }

  return {
    total: edges.length,
    wins,
    losses,
    pending,
    hitRate: graded.length > 0 ? Math.round(wins / graded.length * 1000) / 10 : 0,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    avgEdge: Math.round(edges.reduce((s: number, e: any) => s + (e.edge || 0), 0) / edges.length * 1000) / 10,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    avgEV: Math.round(edges.reduce((s: number, e: any) => s + (e.ev || 0), 0) / edges.length * 1000) / 10,
    bySport: Array.from(sportMap.entries()).map(([sp, data]) => ({
      sport: sp,
      wins: data.wins,
      losses: data.losses,
      hitRate: Math.round(data.wins / (data.wins + data.losses) * 1000) / 10,
    })),
  };
}
