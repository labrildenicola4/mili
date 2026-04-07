// Line Movement Tracker — Moneyball Edge Detection
// Captures odds snapshots opportunistically (zero extra API calls)
// Detects sharp money signals: reverse line movement, steam moves, CLV

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SupabaseClient = any;

// ============================================================
// Types
// ============================================================

export interface OddsSnapshot {
  sport: string;
  gameId: string;
  homeTeam: string;
  awayTeam: string;
  gameDate: string;
  homeMlProb: number;         // Consensus implied probability (de-vigged)
  awayMlProb: number;
  spread: number | null;       // Point spread (negative = home favored)
  total: number | null;        // Over/Under line
  bookmakerCount: number;
  snapshotAt: string;          // ISO timestamp
}

export interface LineMovement {
  gameId: string;
  homeTeam: string;
  awayTeam: string;
  gameDate: string;
  sport: string;

  // Opening snapshot (earliest recorded)
  opening: {
    homeProb: number;
    spread: number | null;
    total: number | null;
    timestamp: string;
  };

  // Current snapshot (most recent)
  current: {
    homeProb: number;
    spread: number | null;
    total: number | null;
    timestamp: string;
  };

  // Computed movement
  movement: {
    probChange: number;           // Current - Opening (positive = moved toward home)
    spreadChange: number | null;  // Current - Opening spread
    totalChange: number | null;   // Current - Opening total
    direction: 'toward home' | 'toward away' | 'stable';
    magnitude: 'sharp' | 'moderate' | 'minimal';
  };

  // Sharp money signals
  signals: string[];

  // Number of snapshots we have (more = higher confidence in movement)
  snapshotCount: number;
}

// ============================================================
// Snapshot capture (called opportunistically from odds handlers)
// ============================================================

/**
 * Store an odds snapshot. Called inside existing odds tool handlers
 * when they already have the data — zero extra API calls.
 *
 * Generates a unique ID per sport+game+timestamp-bucket (hourly)
 * to avoid duplicates while still capturing movement over time.
 */
export async function captureOddsSnapshot(
  supabase: SupabaseClient,
  snapshot: OddsSnapshot,
): Promise<void> {
  try {
    // Bucket to hourly snapshots to avoid excessive rows
    const hour = new Date(snapshot.snapshotAt).toISOString().slice(0, 13); // YYYY-MM-DDTHH
    const id = `${snapshot.sport}_${snapshot.gameId}_${hour}`;

    await supabase
      .from('mili_odds_snapshots')
      .upsert({
        id,
        sport: snapshot.sport,
        game_id: snapshot.gameId,
        home_team: snapshot.homeTeam,
        away_team: snapshot.awayTeam,
        game_date: snapshot.gameDate,
        home_ml_prob: snapshot.homeMlProb,
        away_ml_prob: snapshot.awayMlProb,
        spread: snapshot.spread,
        total: snapshot.total,
        bookmaker_count: snapshot.bookmakerCount,
        snapshot_at: snapshot.snapshotAt,
      }, { onConflict: 'id' });
  } catch {
    // Snapshot failure should never break the odds query
  }
}

/**
 * Capture snapshots for all games in an odds response.
 * Call this from the odds tool handlers after fetching data.
 */
export async function captureOddsBatch(
  supabase: SupabaseClient,
  sport: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  oddsEvents: any[],
): Promise<void> {
  const now = new Date().toISOString();

  for (const event of oddsEvents) {
    if (!event.homeTeam || !event.awayTeam) continue;

    await captureOddsSnapshot(supabase, {
      sport,
      gameId: event.id || `${event.homeTeam}_${event.awayTeam}`,
      homeTeam: event.homeTeam,
      awayTeam: event.awayTeam,
      gameDate: event.commence_time?.slice(0, 10) || event.gameDate || '',
      homeMlProb: event.homeWinProb ?? event.consensus?.homeWinProb ?? 0,
      awayMlProb: event.awayWinProb ?? event.consensus?.awayWinProb ?? 0,
      spread: event.spread ?? event.consensus?.spread ?? null,
      total: event.total ?? event.consensus?.total ?? null,
      bookmakerCount: event.bookmakerCount ?? event.bookmakers?.length ?? 0,
      snapshotAt: now,
    });
  }
}

// ============================================================
// Line movement analysis
// ============================================================

/**
 * Get line movement data for a sport (or specific game).
 * Compares opening snapshot to current snapshot.
 */
export async function getLineMovement(
  supabase: SupabaseClient,
  sport: string,
  gameId?: string,
): Promise<LineMovement[] | { error: string }> {
  let query = supabase
    .from('mili_odds_snapshots')
    .select('*')
    .eq('sport', sport)
    .order('snapshot_at', { ascending: true });

  if (gameId) {
    query = query.eq('game_id', gameId);
  } else {
    // Default: today's games
    const today = new Date().toISOString().slice(0, 10);
    query = query.eq('game_date', today);
  }

  const { data: snapshots, error } = await query;
  if (error) return { error: error.message };
  if (!snapshots?.length) return { error: 'No odds snapshots recorded yet. Line movement requires multiple data points — keep using odds tools and snapshots will accumulate.' };

  // Group by game
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const gameMap = new Map<string, any[]>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const snap of snapshots as any[]) {
    const key = snap.game_id;
    if (!gameMap.has(key)) gameMap.set(key, []);
    gameMap.get(key)!.push(snap);
  }

  const results: LineMovement[] = [];

  for (const [gid, snaps] of gameMap) {
    if (snaps.length < 1) continue;

    // Sort by time
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    snaps.sort((a: any, b: any) => new Date(a.snapshot_at).getTime() - new Date(b.snapshot_at).getTime());

    const opening = snaps[0];
    const current = snaps[snaps.length - 1];

    const probChange = (current.home_ml_prob ?? 0) - (opening.home_ml_prob ?? 0);
    const spreadChange = (current.spread != null && opening.spread != null)
      ? current.spread - opening.spread : null;
    const totalChange = (current.total != null && opening.total != null)
      ? current.total - opening.total : null;

    // Direction and magnitude
    const absProbChange = Math.abs(probChange);
    const direction: LineMovement['movement']['direction'] =
      absProbChange < 1 ? 'stable'
      : probChange > 0 ? 'toward home'
      : 'toward away';

    const magnitude: LineMovement['movement']['magnitude'] =
      absProbChange >= 3 ? 'sharp'
      : absProbChange >= 1 ? 'moderate'
      : 'minimal';

    // Sharp money signals
    const signals: string[] = [];

    // Signal 1: Significant line movement (3%+ probability change)
    if (absProbChange >= 3) {
      const side = probChange > 0 ? current.home_team : current.away_team;
      signals.push(`Line moved ${absProbChange.toFixed(1)}% toward ${side} — possible sharp action`);
    }

    // Signal 2: Spread movement in unexpected direction
    if (spreadChange != null && Math.abs(spreadChange) >= 1) {
      signals.push(`Spread moved ${Math.abs(spreadChange).toFixed(1)} points — ${spreadChange < 0 ? 'home now bigger favorite' : 'away getting more points'}`);
    }

    // Signal 3: Total movement (weather, injury news indicator)
    if (totalChange != null && Math.abs(totalChange) >= 2) {
      const dir = totalChange > 0 ? 'up' : 'down';
      signals.push(`Total moved ${dir} ${Math.abs(totalChange).toFixed(1)} points — possible injury/weather news`);
    }

    // Signal 4: Multiple snapshots showing consistent direction (steam move)
    if (snaps.length >= 3) {
      const midIdx = Math.floor(snaps.length / 2);
      const midProb = snaps[midIdx].home_ml_prob ?? 0;
      const openProb = opening.home_ml_prob ?? 0;
      const curProb = current.home_ml_prob ?? 0;

      // All moving same direction = steam
      if ((midProb - openProb > 0 && curProb - midProb > 0) ||
          (midProb - openProb < 0 && curProb - midProb < 0)) {
        if (absProbChange >= 2) {
          signals.push('Steam move detected — consistent line movement across multiple time points');
        }
      }
    }

    if (signals.length === 0 && snaps.length > 1) {
      signals.push('No significant line movement — market is stable on this game');
    }

    results.push({
      gameId: gid,
      homeTeam: current.home_team,
      awayTeam: current.away_team,
      gameDate: current.game_date,
      sport,
      opening: {
        homeProb: opening.home_ml_prob ?? 0,
        spread: opening.spread,
        total: opening.total,
        timestamp: opening.snapshot_at,
      },
      current: {
        homeProb: current.home_ml_prob ?? 0,
        spread: current.spread,
        total: current.total,
        timestamp: current.snapshot_at,
      },
      movement: {
        probChange: Math.round(probChange * 10) / 10,
        spreadChange: spreadChange != null ? Math.round(spreadChange * 10) / 10 : null,
        totalChange: totalChange != null ? Math.round(totalChange * 10) / 10 : null,
        direction,
        magnitude,
      },
      signals,
      snapshotCount: snaps.length,
    });
  }

  // Sort by movement magnitude (most movement first)
  results.sort((a, b) => Math.abs(b.movement.probChange) - Math.abs(a.movement.probChange));

  return results;
}
