// NBA Clutch / Close-Game Profile
//
// Concept: close games (final margin ≤ 5) regress to ~50% winPct regardless of
// true team strength (FiveThirtyEight / Pelton research). A team winning 70%
// of close games is not "clutch" — they are lucky. Teams losing most of their
// close games are not "chokers" — they are unlucky. This is a Moneyball
// regression signal the public rarely prices correctly.
//
// Derived from espn_games_cache only — no external API calls.

/* eslint-disable @typescript-eslint/no-explicit-any */
type SupabaseClient = any;
type GameRecord = any;

const CLOSE_MARGIN = 5;     // NBA standard for "close" game
const BLOWOUT_MARGIN = 15;
const MIN_CLOSE_GAMES = 6;  // Below this, clutch signal is too noisy

export interface NBAClutchProfile {
  team: string;
  season: string;
  gamesPlayed: number;

  // Overall
  overallWinPct: number;

  // Close games (≤5 point margin at final)
  closeGames: {
    played: number;
    wins: number;
    losses: number;
    winPct: number;
    avgMargin: number;
  };

  // Blowouts (15+ margin) — "real" strength signal
  blowoutGames: {
    played: number;
    wins: number;
    losses: number;
    winPct: number;
  };

  // Core Moneyball signals
  clutchEdge: number;           // closeGameWinPct - overallWinPct (in pct points)
  clutchLuckWins: number;       // Wins above / below expected in close games (vs coinflip baseline)
  regressionCandidate: boolean; // closeGames.winPct outside [40, 60] with sufficient sample
  regressionDirection: 'regress_down' | 'regress_up' | 'stable';
  verdict: string;
}

const SPORT_TYPE = 'basketball_nba';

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

function formatSeason(seasonStart: number): string {
  return `${seasonStart}-${String(seasonStart + 1).slice(-2)}`;
}

export async function getNBAClutchProfile(
  supabase: SupabaseClient,
  teamName: string,
  options?: { season?: number },
): Promise<NBAClutchProfile | { error: string }> {
  const seasonYear = options?.season ?? getCurrentNBASeason();
  const { start, end } = getNBASeasonDateRange(seasonYear);

  const { data: games, error } = await supabase
    .from('espn_games_cache')
    .select('home_team_name, away_team_name, home_score, away_score, game_date')
    .eq('sport_type', SPORT_TYPE)
    .eq('status', 'final')
    .gte('game_date', start)
    .lte('game_date', end)
    .or(`home_team_name.ilike.%${teamName}%,away_team_name.ilike.%${teamName}%`)
    .order('game_date', { ascending: true });

  if (error) return { error: error.message };
  if (!games?.length) return { error: `No NBA games found for "${teamName}".` };

  let wins = 0;
  let losses = 0;
  let closeWins = 0;
  let closeLosses = 0;
  let closeMarginSum = 0;
  let blowoutWins = 0;
  let blowoutLosses = 0;

  for (const g of games as GameRecord[]) {
    const isHome = (g.home_team_name || '').toLowerCase().includes(teamName.toLowerCase());
    const ts = isHome ? (g.home_score ?? 0) : (g.away_score ?? 0);
    const os = isHome ? (g.away_score ?? 0) : (g.home_score ?? 0);
    if (ts === 0 && os === 0) continue;

    const margin = ts - os;
    const absMargin = Math.abs(margin);
    const won = margin > 0;

    if (won) wins++; else losses++;

    if (absMargin <= CLOSE_MARGIN) {
      closeMarginSum += margin;
      if (won) closeWins++; else closeLosses++;
    } else if (absMargin >= BLOWOUT_MARGIN) {
      if (won) blowoutWins++; else blowoutLosses++;
    }
  }

  const gamesPlayed = wins + losses;
  if (gamesPlayed === 0) return { error: `No scored NBA games for "${teamName}".` };

  const overallWinPct = Math.round((wins / gamesPlayed) * 1000) / 10;
  const closePlayed = closeWins + closeLosses;
  const closeWinPct = closePlayed > 0 ? Math.round((closeWins / closePlayed) * 1000) / 10 : 0;
  const closeAvgMargin = closePlayed > 0 ? Math.round((closeMarginSum / closePlayed) * 10) / 10 : 0;
  const blowoutPlayed = blowoutWins + blowoutLosses;
  const blowoutWinPct = blowoutPlayed > 0 ? Math.round((blowoutWins / blowoutPlayed) * 1000) / 10 : 0;

  const clutchEdge = Math.round((closeWinPct - overallWinPct) * 10) / 10;
  const clutchLuckWins = closePlayed > 0
    ? Math.round((closeWins - closePlayed * 0.5) * 10) / 10
    : 0;

  // Regression call: per Pelton/538, close-game winPct regresses to ~50%.
  // Flag outliers with sufficient sample.
  let regressionCandidate = false;
  let regressionDirection: NBAClutchProfile['regressionDirection'] = 'stable';
  if (closePlayed >= MIN_CLOSE_GAMES) {
    if (closeWinPct >= 62) {
      regressionCandidate = true;
      regressionDirection = 'regress_down';
    } else if (closeWinPct <= 38) {
      regressionCandidate = true;
      regressionDirection = 'regress_up';
    }
  }

  // Build verdict
  let verdict: string;
  if (closePlayed < MIN_CLOSE_GAMES) {
    verdict = `Only ${closePlayed} close games — not enough sample to call their clutch profile real yet.`;
  } else if (regressionDirection === 'regress_down') {
    verdict = `${closeWins}-${closeLosses} in close games (${closeWinPct}%) with an overall ${overallWinPct}% record. Close-game winPct regresses to 50% long-term — this team is running hot and due for correction.`;
  } else if (regressionDirection === 'regress_up') {
    verdict = `${closeWins}-${closeLosses} in close games (${closeWinPct}%). They're losing tight games at an unsustainable rate — expect positive regression going forward.`;
  } else if (Math.abs(clutchEdge) >= 10) {
    verdict = `${closeWinPct}% in close games vs ${overallWinPct}% overall — meaningful split but not extreme. Close-game outcomes largely noise-driven.`;
  } else {
    verdict = `${closeWins}-${closeLosses} in close games (${closeWinPct}%) — tracking their overall ${overallWinPct}%. No notable clutch edge either way.`;
  }

  return {
    team: teamName,
    season: formatSeason(seasonYear),
    gamesPlayed,
    overallWinPct,
    closeGames: {
      played: closePlayed,
      wins: closeWins,
      losses: closeLosses,
      winPct: closeWinPct,
      avgMargin: closeAvgMargin,
    },
    blowoutGames: {
      played: blowoutPlayed,
      wins: blowoutWins,
      losses: blowoutLosses,
      winPct: blowoutWinPct,
    },
    clutchEdge,
    clutchLuckWins,
    regressionCandidate,
    regressionDirection,
    verdict,
  };
}
