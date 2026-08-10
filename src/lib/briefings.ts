// Pre-Game Briefings Engine
// Auto-generates broadcast-style briefings for upcoming games
// Designed to run as a cron or on-demand per game/sport

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SupabaseClient = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type GameRecord = any;

import { getEloRatings, detectTrends } from './analytics';
import { getSeasonWindow } from './season';

const SPORT_TYPE_MAP: Record<string, string> = {
  nba: 'basketball_nba',
  nfl: 'football_nfl',
  mlb: 'baseball',
  ncaab: 'basketball',
  cfb: 'football_college',
  nhl: 'hockey_nhl',
};

function todayET(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
}

interface BriefingGame {
  gameId: string;
  sport: string;
  homeTeam: string;
  awayTeam: string;
  homeRecord: string | null;
  awayRecord: string | null;
  kickoff: string;
  venue: string | null;
  broadcast: string | null;
}

interface GameBriefing {
  game: BriefingGame;
  homeElo: number | null;
  awayElo: number | null;
  eloWinProb: { home: number; away: number } | null;
  headToHead: { total: number; homeWins: number; awayWins: number } | null;
  homeTrends: string[];
  awayTrends: string[];
  homeStreak: string | null;
  awayStreak: string | null;
  keyFactors: string[];
  interestLevel: 'marquee' | 'compelling' | 'standard';
}

/**
 * Generate a pre-game briefing for a single matchup.
 */
async function generateGameBriefing(
  supabase: SupabaseClient,
  game: GameRecord,
  sport: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  eloMap: Map<string, any>,
): Promise<GameBriefing> {
  const sportType = SPORT_TYPE_MAP[sport];
  const homeTeam = game.home_team_name;
  const awayTeam = game.away_team_name;

  // Elo data
  const homeEloData = eloMap.get(homeTeam.toLowerCase());
  const awayEloData = eloMap.get(awayTeam.toLowerCase());
  const homeElo = homeEloData?.elo ?? null;
  const awayElo = awayEloData?.elo ?? null;

  let eloWinProb = null;
  if (homeElo && awayElo) {
    const homeAdv = game.neutral_site ? 0 : 50;
    const expected = 1 / (1 + Math.pow(10, (awayElo - (homeElo + homeAdv)) / 400));
    eloWinProb = {
      home: Math.round(expected * 100),
      away: Math.round((1 - expected) * 100),
    };
  }

  // Head-to-head (recent games)
  let headToHead = null;
  try {
    const { data: h2h } = await supabase
      .from('espn_games_cache')
      .select('home_team_name, home_score, away_score')
      .eq('sport_type', sportType)
      .eq('status', 'final')
      .gte('game_date', getSeasonWindow(sportType).start) // "season series" means this season
      .or(
        `and(home_team_name.ilike.%${homeTeam}%,away_team_name.ilike.%${awayTeam}%),` +
        `and(home_team_name.ilike.%${awayTeam}%,away_team_name.ilike.%${homeTeam}%)`
      )
      .order('game_date', { ascending: false })
      .limit(10);

    if (h2h?.length) {
      let homeWins = 0, awayWins = 0;
      for (const g of h2h) {
        const hw = (g.home_score ?? 0) > (g.away_score ?? 0);
        const homeIsHome = g.home_team_name.toLowerCase().includes(homeTeam.toLowerCase());
        if ((homeIsHome && hw) || (!homeIsHome && !hw)) homeWins++;
        else awayWins++;
      }
      headToHead = { total: h2h.length, homeWins, awayWins };
    }
  } catch { /* skip h2h on error */ }

  // Trends (grab top 2 per team)
  const homeTrends: string[] = [];
  const awayTrends: string[] = [];
  let homeStreak: string | null = null;
  let awayStreak: string | null = null;

  try {
    const [ht, at] = await Promise.all([
      detectTrends(supabase, sport, homeTeam),
      detectTrends(supabase, sport, awayTeam),
    ]);
    if (ht.trends) {
      for (const t of ht.trends.slice(0, 3)) {
        if (t.type === 'streak') homeStreak = t.description;
        else homeTrends.push(t.description);
      }
    }
    if (at.trends) {
      for (const t of at.trends.slice(0, 3)) {
        if (t.type === 'streak') awayStreak = t.description;
        else awayTrends.push(t.description);
      }
    }
  } catch { /* skip trends on error */ }

  // Key factors
  const keyFactors: string[] = [];
  if (eloWinProb) {
    const fav = eloWinProb.home > eloWinProb.away ? homeTeam : awayTeam;
    const favPct = Math.max(eloWinProb.home, eloWinProb.away);
    if (favPct >= 70) keyFactors.push(`${fav} is a heavy favorite (${favPct}% Elo)`);
    else if (favPct <= 55) keyFactors.push('Toss-up game by the numbers');
  }
  if (headToHead && headToHead.total >= 3) {
    const dominant = headToHead.homeWins > headToHead.awayWins ? homeTeam : awayTeam;
    const record = headToHead.homeWins > headToHead.awayWins
      ? `${headToHead.homeWins}-${headToHead.awayWins}`
      : `${headToHead.awayWins}-${headToHead.homeWins}`;
    keyFactors.push(`${dominant} leads the season series ${record}`);
  }
  if (homeEloData?.recentForm > 30) keyFactors.push(`${homeTeam} is surging — Elo up ${homeEloData.recentForm} over last 5`);
  if (awayEloData?.recentForm > 30) keyFactors.push(`${awayTeam} is surging — Elo up ${awayEloData.recentForm} over last 5`);
  if (homeEloData?.recentForm < -30) keyFactors.push(`${homeTeam} is slumping — Elo down ${Math.abs(homeEloData.recentForm)} over last 5`);
  if (awayEloData?.recentForm < -30) keyFactors.push(`${awayTeam} is slumping — Elo down ${Math.abs(awayEloData.recentForm)} over last 5`);

  // Interest level
  let interestLevel: 'marquee' | 'compelling' | 'standard' = 'standard';
  if (eloWinProb && eloWinProb.home >= 45 && eloWinProb.home <= 55) interestLevel = 'compelling';
  if (homeElo && awayElo && homeElo > 1580 && awayElo > 1580) interestLevel = 'marquee';
  if (headToHead && headToHead.total >= 5) interestLevel = 'compelling';
  if (game.home_team_rank && game.away_team_rank) interestLevel = 'marquee';

  return {
    game: {
      gameId: game.espn_game_id,
      sport,
      homeTeam,
      awayTeam,
      homeRecord: game.home_team_record,
      awayRecord: game.away_team_record,
      kickoff: game.kickoff,
      venue: game.venue,
      broadcast: game.broadcast,
    },
    homeElo,
    awayElo,
    eloWinProb,
    headToHead,
    homeTrends,
    awayTrends,
    homeStreak,
    awayStreak,
    keyFactors,
    interestLevel,
  };
}

/**
 * Generate briefings for all games in a sport on a given date.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function generateDayBriefings(supabase: SupabaseClient, sport: string, date?: string): Promise<any> {
  const sportType = SPORT_TYPE_MAP[sport];
  if (!sportType) return { error: `Unknown sport: ${sport}` };

  const gameDate = date || todayET();

  // Get today's games
  const { data: games, error } = await supabase
    .from('espn_games_cache')
    .select('*')
    .eq('sport_type', sportType)
    .eq('game_date', gameDate)
    .order('kickoff', { ascending: true });

  if (error) return { error: error.message };
  if (!games?.length) return { message: `No ${sport.toUpperCase()} games scheduled for ${gameDate}.` };

  // Get Elo ratings once (shared across all games)
  const eloData = await getEloRatings(supabase, sport);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const eloMap = new Map<string, any>();
  if (eloData.topTeams) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const team of eloData.topTeams as any[]) {
      eloMap.set(team.name.toLowerCase(), team);
    }
  }

  // Generate briefings in parallel (max 8 to limit DB load)
  const gamesToBrief = games.slice(0, 12);
  const briefings = await Promise.all(
    gamesToBrief.map((game: GameRecord) => generateGameBriefing(supabase, game, sport, eloMap)),
  );

  // Sort: marquee first, then compelling, then standard
  const order: Record<string, number> = { marquee: 0, compelling: 1, standard: 2 };
  briefings.sort((a, b) => (order[a.interestLevel] ?? 2) - (order[b.interestLevel] ?? 2));

  return {
    sport,
    date: gameDate,
    totalGames: games.length,
    briefings,
    marqueeGames: briefings.filter(b => b.interestLevel === 'marquee').length,
    compellingGames: briefings.filter(b => b.interestLevel === 'compelling').length,
  };
}

/**
 * Generate a single game briefing by game ID.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function generateSingleBriefing(supabase: SupabaseClient, sport: string, gameId: string): Promise<any> {
  const sportType = SPORT_TYPE_MAP[sport];
  if (!sportType) return { error: `Unknown sport: ${sport}` };

  const { data: game, error } = await supabase
    .from('espn_games_cache')
    .select('*')
    .eq('sport_type', sportType)
    .eq('espn_game_id', gameId)
    .single();

  if (error || !game) return { error: 'Game not found' };

  const eloData = await getEloRatings(supabase, sport);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const eloMap = new Map<string, any>();
  if (eloData.topTeams) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const team of eloData.topTeams as any[]) {
      eloMap.set(team.name.toLowerCase(), team);
    }
  }

  return generateGameBriefing(supabase, game, sport, eloMap);
}
