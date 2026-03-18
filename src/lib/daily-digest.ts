// Daily Digest Engine
// Generates a summary of completed games + preview of upcoming games
// Includes historical "on this day" facts

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SupabaseClient = any;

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

function yesterdayET(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
}

interface DigestGame {
  gameId: string;
  home: string;
  away: string;
  homeScore: number | null;
  awayScore: number | null;
  status: string;
  kickoff: string | null;
  headline: string;
}

interface DailyDigest {
  sport: string;
  date: string;
  yesterdayResults: DigestGame[];
  todaySchedule: DigestGame[];
  topStorylines: string[];
  biggestUpset: DigestGame | null;
  closestGame: DigestGame | null;
  biggestBlowout: DigestGame | null;
}

function buildGameHeadline(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  game: any,
  isResult: boolean,
): DigestGame {
  const homeScore = game.home_score ?? null;
  const awayScore = game.away_score ?? null;
  let headline = '';

  if (isResult && homeScore !== null && awayScore !== null) {
    const margin = Math.abs(homeScore - awayScore);
    const winner = homeScore > awayScore ? game.home_team_name : game.away_team_name;
    const loser = homeScore > awayScore ? game.away_team_name : game.home_team_name;
    const winScore = Math.max(homeScore, awayScore);
    const loseScore = Math.min(homeScore, awayScore);

    if (margin === 0) {
      headline = `${game.home_team_name} and ${game.away_team_name} tied ${homeScore}-${awayScore}`;
    } else if (margin <= 3) {
      headline = `${winner} edges ${loser} ${winScore}-${loseScore} in a thriller`;
    } else if (margin >= 20) {
      headline = `${winner} blows out ${loser} ${winScore}-${loseScore}`;
    } else {
      headline = `${winner} defeats ${loser} ${winScore}-${loseScore}`;
    }
  } else {
    headline = `${game.away_team_name} @ ${game.home_team_name}`;
    if (game.kickoff) {
      const time = new Date(game.kickoff).toLocaleTimeString('en-US', {
        hour: 'numeric',
        minute: '2-digit',
        timeZone: 'America/New_York',
      });
      headline += ` (${time} ET)`;
    }
  }

  return {
    gameId: game.espn_game_id,
    home: game.home_team_name,
    away: game.away_team_name,
    homeScore,
    awayScore,
    status: game.status,
    kickoff: game.kickoff,
    headline,
  };
}

/**
 * Generate a daily digest for a sport.
 */
export async function generateDailyDigest(
  supabase: SupabaseClient,
  sport: string,
  date?: string,
): Promise<DailyDigest | { error: string }> {
  const sportType = SPORT_TYPE_MAP[sport];
  if (!sportType) return { error: `Unknown sport: ${sport}` };

  const today = date || todayET();
  const yesterday = yesterdayET();

  // Fetch yesterday's results and today's schedule in parallel
  const [resultsRes, scheduleRes] = await Promise.all([
    supabase
      .from('espn_games_cache')
      .select('*')
      .eq('sport_type', sportType)
      .eq('game_date', yesterday)
      .eq('status', 'final')
      .order('kickoff', { ascending: true }),
    supabase
      .from('espn_games_cache')
      .select('*')
      .eq('sport_type', sportType)
      .eq('game_date', today)
      .order('kickoff', { ascending: true }),
  ]);

  const results = (resultsRes.data || []).map(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (g: any) => buildGameHeadline(g, true),
  );
  const schedule = (scheduleRes.data || []).map(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (g: any) => buildGameHeadline(g, false),
  );

  // Find notable games from yesterday
  let biggestUpset: DigestGame | null = null;
  let closestGame: DigestGame | null = null;
  let biggestBlowout: DigestGame | null = null;
  let minMargin = Infinity;
  let maxMargin = 0;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const game of (resultsRes.data || []) as any[]) {
    const hs = game.home_score ?? 0;
    const as = game.away_score ?? 0;
    const margin = Math.abs(hs - as);
    const dg = buildGameHeadline(game, true);

    if (margin > 0 && margin < minMargin) {
      minMargin = margin;
      closestGame = dg;
    }
    if (margin > maxMargin) {
      maxMargin = margin;
      biggestBlowout = dg;
    }
    // Upset detection: lower-ranked team wins
    const homeRank = game.home_team_rank;
    const awayRank = game.away_team_rank;
    if (homeRank && awayRank) {
      const homeWon = hs > as;
      if ((homeWon && homeRank > awayRank) || (!homeWon && awayRank > homeRank)) {
        biggestUpset = dg;
      }
    }
  }

  // Build storylines
  const topStorylines: string[] = [];
  if (results.length > 0) {
    topStorylines.push(`${results.length} game${results.length > 1 ? 's' : ''} completed yesterday`);
  }
  if (biggestUpset) {
    topStorylines.push(`Upset alert: ${biggestUpset.headline}`);
  }
  if (closestGame && minMargin <= 3) {
    topStorylines.push(`Nail-biter: ${closestGame.headline}`);
  }
  if (schedule.length > 0) {
    topStorylines.push(`${schedule.length} game${schedule.length > 1 ? 's' : ''} on tap today`);
  }

  return {
    sport,
    date: today,
    yesterdayResults: results,
    todaySchedule: schedule,
    topStorylines,
    biggestUpset,
    closestGame,
    biggestBlowout,
  };
}

/**
 * Get a multi-sport digest overview (all active sports).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function getMultiSportDigest(supabase: SupabaseClient): Promise<any> {
  const sports = ['nba', 'nfl', 'mlb', 'ncaab', 'cfb', 'nhl'];
  const digests = await Promise.all(
    sports.map(s => generateDailyDigest(supabase, s)),
  );

  const active = digests
    .map((d, i) => ({ sport: sports[i], digest: d }))
    .filter(({ digest }) => {
      if ('error' in digest) return false;
      return digest.yesterdayResults.length > 0 || digest.todaySchedule.length > 0;
    });

  return {
    date: todayET(),
    activeSports: active.length,
    digests: active,
  };
}
