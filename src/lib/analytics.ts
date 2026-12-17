// Mili Analytics Engine
// Situational splits, Elo ratings, trend detection
// All computed from espn_games_cache — no external API calls

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SupabaseClient = any;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
interface GameRecord { [key: string]: any }

import { fetchAllRows } from './supabase-utils';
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

// ============================================================
// Situational Splits
// ============================================================

interface SplitResult {
  situation: string;
  record: string;
  wins: number;
  losses: number;
  totalGames: number;
  winPct: number;
  avgMargin: number;
}

function computeSplit(
  games: GameRecord[],
  teamName: string,
  label: string,
  filterFn: (game: GameRecord, isHome: boolean, teamScore: number, oppScore: number) => boolean,
): SplitResult {
  let wins = 0, losses = 0, totalMargin = 0;

  for (const game of games) {
    const isHome = (game.home_team_name || '').toLowerCase().includes(teamName.toLowerCase());
    const teamScore = isHome ? (game.home_score ?? 0) : (game.away_score ?? 0);
    const oppScore = isHome ? (game.away_score ?? 0) : (game.home_score ?? 0);

    if (!filterFn(game, isHome, teamScore, oppScore)) continue;

    const margin = teamScore - oppScore;
    totalMargin += margin;
    if (margin > 0) wins++;
    else losses++;
  }

  const total = wins + losses;
  return {
    situation: label,
    record: `${wins}-${losses}`,
    wins,
    losses,
    totalGames: total,
    winPct: total > 0 ? Math.round((wins / total) * 1000) / 10 : 0,
    avgMargin: total > 0 ? Math.round((totalMargin / total) * 10) / 10 : 0,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function getSituationalSplits(supabase: SupabaseClient, sport: string, teamName: string): Promise<any> {
  const sportType = SPORT_TYPE_MAP[sport];
  if (!sportType) return { error: `Unknown sport: ${sport}` };

  const { data: games, error } = await supabase
    .from('espn_games_cache')
    .select('*')
    .eq('sport_type', sportType)
    .eq('status', 'final')
    .gte('game_date', getSeasonWindow(sport).start)
    .or(`home_team_name.ilike.%${teamName}%,away_team_name.ilike.%${teamName}%`)
    .order('game_date', { ascending: true });

  if (error) return { error: error.message };
  if (!games?.length) return { error: 'No game data found.' };

  const isBaseball = sport === 'mlb';
  const isFootball = sport === 'nfl' || sport === 'cfb';

  const splits: SplitResult[] = [
    // Home vs Away
    computeSplit(games, teamName, 'Home games', (_g, isHome) => isHome),
    computeSplit(games, teamName, 'Away games', (_g, isHome) => !isHome),

    // As favorite vs underdog (based on team records — rough proxy)
    computeSplit(games, teamName, 'As higher-ranked/seeded team', (game, isHome) => {
      const teamRank = isHome ? game.home_team_rank : game.away_team_rank;
      const oppRank = isHome ? game.away_team_rank : game.home_team_rank;
      return teamRank != null && (oppRank == null || teamRank < oppRank);
    }),
    computeSplit(games, teamName, 'As lower-ranked/seeded team', (game, isHome) => {
      const teamRank = isHome ? game.home_team_rank : game.away_team_rank;
      const oppRank = isHome ? game.away_team_rank : game.home_team_rank;
      return oppRank != null && (teamRank == null || teamRank > oppRank);
    }),

    // Close games
    computeSplit(games, teamName,
      `Games decided by ${isBaseball ? '2' : '5'} or fewer`,
      (_g, _h, ts, os) => Math.abs(ts - os) <= (isBaseball ? 2 : 5),
    ),

    // Blowouts
    computeSplit(games, teamName,
      `Games decided by ${isBaseball ? '5' : isFootball ? '14' : '15'}+`,
      (_g, _h, ts, os) => Math.abs(ts - os) >= (isBaseball ? 5 : isFootball ? 14 : 15),
    ),

    // Conference/division games (if conference_game flag is set)
    computeSplit(games, teamName, 'Conference games', (game) => game.conference_game === true),
    computeSplit(games, teamName, 'Non-conference games', (game) => game.conference_game === false),
  ];

  // Scoring-based splits
  if (sportType.includes('basketball')) {
    splits.push(
      computeSplit(games, teamName, 'When scoring 110+', (_g, _h, ts) => ts >= 110),
      computeSplit(games, teamName, 'When allowing 100 or fewer', (_g, _h, _ts, os) => os <= 100),
      computeSplit(games, teamName, 'When scoring under 100', (_g, _h, ts) => ts < 100),
    );
  } else if (isFootball) {
    splits.push(
      computeSplit(games, teamName, 'When scoring 24+', (_g, _h, ts) => ts >= 24),
      computeSplit(games, teamName, 'When allowing 17 or fewer', (_g, _h, _ts, os) => os <= 17),
      computeSplit(games, teamName, 'When scoring under 17', (_g, _h, ts) => ts < 17),
    );
  } else if (isBaseball) {
    splits.push(
      computeSplit(games, teamName, 'When scoring 5+ runs', (_g, _h, ts) => ts >= 5),
      computeSplit(games, teamName, 'When allowing 3 or fewer', (_g, _h, _ts, os) => os <= 3),
    );
  }

  // Last N games performance
  const last5 = games.slice(-5);
  const last10 = games.slice(-10);
  splits.push(
    computeSplit(last5, teamName, 'Last 5 games', () => true),
    computeSplit(last10, teamName, 'Last 10 games', () => true),
  );

  // Filter out splits with zero games
  return {
    team: teamName,
    sport,
    gamesAnalyzed: games.length,
    splits: splits.filter(s => s.totalGames > 0),
  };
}

// ============================================================
// Elo Ratings
// ============================================================

const ELO_K_FACTORS: Record<string, number> = {
  basketball_nba: 20,
  football_nfl: 25,
  baseball: 8,
  basketball: 20,
  football_college: 30,
  hockey_nhl: 15,
};

const ELO_HOME_ADVANTAGE: Record<string, number> = {
  basketball_nba: 65,
  football_nfl: 50,
  baseball: 30,
  basketball: 65,
  football_college: 75,
  hockey_nhl: 40,
};

interface EloTeam {
  name: string;
  abbrev: string;
  teamId: string | null; // ESPN team id — exact identity for downstream consumers
  elo: number;
  peakElo: number;
  record: string;
  wins: number;
  losses: number;
  lastUpdated: string;
  recentForm: number; // Elo change over last 5 games
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
/**
 * Every rated team from a getEloRatings result. Use this for lookups and
 * league-wide distributions; `topTeams` is only the display top 100, which in
 * college sports (~360 teams) misses most of the league.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function eloTeamList(eloData: any): any[] {
  return (eloData?.allTeams || eloData?.topTeams || []) as any[];
}

export async function getEloRatings(supabase: SupabaseClient, sport: string): Promise<any> {
  const sportType = SPORT_TYPE_MAP[sport];
  if (!sportType) return { error: `Unknown sport: ${sport}` };

  const K = ELO_K_FACTORS[sportType] || 20;
  const homeAdv = ELO_HOME_ADVANTAGE[sportType] || 50;

  // All finished games for the current season, ordered chronologically.
  // Paginated: NCAAB/MLB exceed PostgREST's 1000-row cap, which previously
  // froze these ratings at early-season state.
  const { data: games, error } = await fetchAllRows<GameRecord>(
    supabase, 'espn_games_cache',
    'home_team_name, home_team_abbrev, home_team_id, away_team_name, away_team_abbrev, away_team_id, home_score, away_score, game_date, neutral_site',
    q => q
      .eq('sport_type', sportType)
      .eq('status', 'final')
      .gte('game_date', getSeasonWindow(sport).start)
      .order('game_date', { ascending: true })
      .order('kickoff', { ascending: true })
      .order('espn_game_id', { ascending: true }),
  );

  if (error) return { error: error.message };
  if (!games?.length) return { error: 'No completed games found.' };

  const teams = new Map<string, EloTeam>();
  const BASE_ELO = 1500;

  // Keyed by ESPN team id when present so same-nickname teams can never merge
  function getTeam(name: string, abbrev: string, teamId?: string | null): EloTeam {
    const key = (teamId && String(teamId)) || `name:${name}`;
    let team = teams.get(key);
    if (!team) {
      team = {
        name,
        abbrev: abbrev || name.substring(0, 3).toUpperCase(),
        teamId: teamId ? String(teamId) : null,
        elo: BASE_ELO,
        peakElo: BASE_ELO,
        record: '0-0',
        wins: 0,
        losses: 0,
        lastUpdated: '',
        recentForm: 0,
      };
      teams.set(key, team);
    }
    return team;
  }

  // Recent form tracking: store elo at 5 games ago (keyed by team object —
  // names are not unique across e.g. college programs)
  const eloHistory = new Map<EloTeam, number[]>();

  for (const game of games as GameRecord[]) {
    const home = getTeam(game.home_team_name, game.home_team_abbrev, game.home_team_id);
    const away = getTeam(game.away_team_name, game.away_team_abbrev, game.away_team_id);
    const homeScore = game.home_score ?? 0;
    const awayScore = game.away_score ?? 0;

    if (homeScore === 0 && awayScore === 0) continue; // Skip games with no score data

    const advantage = game.neutral_site ? 0 : homeAdv;

    // Expected scores
    const expectedHome = 1 / (1 + Math.pow(10, (away.elo - (home.elo + advantage)) / 400));
    const expectedAway = 1 - expectedHome;

    // Actual results
    const homeWon = homeScore > awayScore;
    const actualHome = homeWon ? 1 : 0;
    const actualAway = homeWon ? 0 : 1;

    // Margin of victory multiplier (diminishing returns)
    const margin = Math.abs(homeScore - awayScore);
    const movMultiplier = Math.log(Math.max(margin, 1) + 1) * 0.7 + 0.6;

    // Update Elo
    const homeChange = Math.round(K * movMultiplier * (actualHome - expectedHome));
    home.elo += homeChange;
    away.elo -= homeChange;

    // Track peaks
    if (home.elo > home.peakElo) home.peakElo = home.elo;
    if (away.elo > away.peakElo) away.peakElo = away.elo;

    // Update records
    if (homeWon) { home.wins++; away.losses++; }
    else { away.wins++; home.losses++; }
    home.record = `${home.wins}-${home.losses}`;
    away.record = `${away.wins}-${away.losses}`;
    home.lastUpdated = game.game_date;
    away.lastUpdated = game.game_date;

    // Track history for recent form
    const homeHist = eloHistory.get(home) || [];
    homeHist.push(home.elo);
    eloHistory.set(home, homeHist);

    const awayHist = eloHistory.get(away) || [];
    awayHist.push(away.elo);
    eloHistory.set(away, awayHist);
  }

  // Calculate recent form (Elo change over last 5 games)
  for (const team of teams.values()) {
    const hist = eloHistory.get(team) || [];
    if (hist.length >= 5) {
      team.recentForm = team.elo - hist[hist.length - 5];
    }
  }

  // Sort by Elo descending
  const ranked = Array.from(teams.values())
    .filter(t => t.wins + t.losses >= 3) // Min 3 games
    .sort((a, b) => b.elo - a.elo)
    .map((team, idx) => ({
      rank: idx + 1,
      ...team,
      elo: Math.round(team.elo),
      peakElo: Math.round(team.peakElo),
      recentForm: Math.round(team.recentForm),
    }));

  return {
    sport,
    algorithm: 'Elo with margin-of-victory adjustment and home advantage',
    teamsRanked: ranked.length,
    gamesProcessed: games.length,
    topTeams: ranked.slice(0, 100),
    // Every rated team — for identity lookups (predictor, odds, profiles).
    // topTeams is a display slice: college sports have ~360 teams, and
    // resolving a matchup against only the top 100 failed for most games and
    // could bind a shared mascot ("Tigers") to the wrong school.
    allTeams: ranked,
    hottestTeams: [...ranked].sort((a, b) => b.recentForm - a.recentForm).slice(0, 10),
    coldestTeams: [...ranked].sort((a, b) => a.recentForm - b.recentForm).slice(0, 10),
  };
}

/**
 * Predict a matchup using Elo ratings.
 * Returns win probability for each team.
 */
export async function predictMatchup(
  supabase: SupabaseClient,
  sport: string,
  team1: string,
  team2: string,
  neutralSite = false,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<any> {
  const eloData = await getEloRatings(supabase, sport);
  if (eloData.error) return eloData;

  const sportType = SPORT_TYPE_MAP[sport];
  const homeAdv = neutralSite ? 0 : (ELO_HOME_ADVANTAGE[sportType || ''] || 50);

  // Find teams in Elo rankings
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const allTeams = eloTeamList(eloData);
  const t1 = allTeams.find((t: { name: string }) =>
    t.name.toLowerCase().includes(team1.toLowerCase()),
  );
  const t2 = allTeams.find((t: { name: string }) =>
    t.name.toLowerCase().includes(team2.toLowerCase()),
  );

  if (!t1 || !t2) {
    return { error: `Could not find one or both teams in Elo rankings: "${team1}", "${team2}"` };
  }

  // team1 is assumed home unless neutral
  const expectedT1 = 1 / (1 + Math.pow(10, (t2.elo - (t1.elo + homeAdv)) / 400));
  const expectedT2 = 1 - expectedT1;

  return {
    team1: { name: t1.name, elo: t1.elo, record: t1.record, rank: t1.rank, recentForm: t1.recentForm },
    team2: { name: t2.name, elo: t2.elo, record: t2.record, rank: t2.rank, recentForm: t2.recentForm },
    neutralSite,
    homeAdvantage: homeAdv,
    eloDiff: t1.elo + homeAdv - t2.elo,
    prediction: {
      [t1.name]: `${Math.round(expectedT1 * 1000) / 10}%`,
      [t2.name]: `${Math.round(expectedT2 * 1000) / 10}%`,
    },
    insight: expectedT1 > 0.65
      ? `${t1.name} is a strong favorite here — ${Math.round(expectedT1 * 100)}% win probability based on Elo.`
      : expectedT1 > 0.55
      ? `${t1.name} is favored but it's competitive — a ${Math.round(expectedT2 * 100)}% underdog chance isn't nothing.`
      : expectedT1 > 0.45
      ? `This is essentially a toss-up by the numbers.`
      : `${t2.name} is actually favored despite ${t1.name} being home — Elo has them at ${Math.round(expectedT2 * 100)}%.`,
  };
}

// ============================================================
// Trend Detection
// ============================================================

interface Trend {
  type: 'streak' | 'scoring' | 'margin' | 'over_under' | 'ats';
  description: string;
  gamesSpan: number;
  strength: 'notable' | 'strong' | 'extreme';
}

interface GameDataPoint {
  date: string;
  isHome: boolean;
  teamScore: number;
  oppScore: number;
  margin: number;
  won: boolean;
  total: number;
  opponent: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function detectTrends(supabase: SupabaseClient, sport: string, teamName: string): Promise<any> {
  const sportType = SPORT_TYPE_MAP[sport];
  if (!sportType) return { error: `Unknown sport: ${sport}` };

  const { data: games, error } = await supabase
    .from('espn_games_cache')
    .select('*')
    .eq('sport_type', sportType)
    .eq('status', 'final')
    .gte('game_date', getSeasonWindow(sport).start)
    .or(`home_team_name.ilike.%${teamName}%,away_team_name.ilike.%${teamName}%`)
    .order('game_date', { ascending: true });

  if (error) return { error: error.message };
  if (!games?.length) return { error: 'No game data found.' };

  const trends: Trend[] = [];
  const isBaseball = sport === 'mlb';

  // Build game-by-game data
  const gameData: GameDataPoint[] = games.map((g: GameRecord) => {
    const isHome = (g.home_team_name || '').toLowerCase().includes(teamName.toLowerCase());
    const teamScore = isHome ? (g.home_score ?? 0) : (g.away_score ?? 0);
    const oppScore = isHome ? (g.away_score ?? 0) : (g.home_score ?? 0);
    return {
      date: g.game_date,
      isHome,
      teamScore,
      oppScore,
      margin: teamScore - oppScore,
      won: teamScore > oppScore,
      total: teamScore + oppScore,
      opponent: isHome ? g.away_team_name : g.home_team_name,
    };
  });

  // --- Win/Loss Streaks ---
  let currentStreak = 0;
  let streakType: 'W' | 'L' = gameData[gameData.length - 1]?.won ? 'W' : 'L';
  for (let i = gameData.length - 1; i >= 0; i--) {
    if ((gameData[i].won && streakType === 'W') || (!gameData[i].won && streakType === 'L')) {
      currentStreak++;
    } else break;
  }
  if (currentStreak >= 4) {
    const strength = currentStreak >= 8 ? 'extreme' : currentStreak >= 6 ? 'strong' : 'notable';
    trends.push({
      type: 'streak',
      description: `On a ${currentStreak}-game ${streakType === 'W' ? 'winning' : 'losing'} streak`,
      gamesSpan: currentStreak,
      strength,
    });
  }

  // --- Scoring Trends (last N games) ---
  const windows = [5, 10];
  for (const n of windows) {
    if (gameData.length < n) continue;
    const recent = gameData.slice(-n);

    const avgScored = recent.reduce((s, g) => s + g.teamScore, 0) / n;
    const avgAllowed = recent.reduce((s, g) => s + g.oppScore, 0) / n;
    const seasonAvgScored = gameData.reduce((s, g) => s + g.teamScore, 0) / gameData.length;
    const seasonAvgAllowed = gameData.reduce((s, g) => s + g.oppScore, 0) / gameData.length;

    // Offense hot/cold
    const offDiff = avgScored - seasonAvgScored;
    const threshold = isBaseball ? 1.5 : sportType.includes('basketball') ? 8 : 5;
    if (Math.abs(offDiff) >= threshold) {
      trends.push({
        type: 'scoring',
        description: offDiff > 0
          ? `Offense is hot — averaging ${avgScored.toFixed(1)} over the last ${n} (season avg: ${seasonAvgScored.toFixed(1)})`
          : `Offense is cold — averaging ${avgScored.toFixed(1)} over the last ${n} (season avg: ${seasonAvgScored.toFixed(1)})`,
        gamesSpan: n,
        strength: Math.abs(offDiff) >= threshold * 2 ? 'extreme' : Math.abs(offDiff) >= threshold * 1.3 ? 'strong' : 'notable',
      });
    }

    // Defense hot/cold
    const defDiff = avgAllowed - seasonAvgAllowed;
    if (Math.abs(defDiff) >= threshold) {
      trends.push({
        type: 'scoring',
        description: defDiff < 0
          ? `Defense is locked in — allowing ${avgAllowed.toFixed(1)} over the last ${n} (season avg: ${seasonAvgAllowed.toFixed(1)})`
          : `Defense is struggling — allowing ${avgAllowed.toFixed(1)} over the last ${n} (season avg: ${seasonAvgAllowed.toFixed(1)})`,
        gamesSpan: n,
        strength: Math.abs(defDiff) >= threshold * 2 ? 'extreme' : Math.abs(defDiff) >= threshold * 1.3 ? 'strong' : 'notable',
      });
    }

    // Over/Under trend
    const overHits = recent.filter(g => {
      const avgTotal = (seasonAvgScored + seasonAvgAllowed);
      return g.total > avgTotal;
    }).length;

    if (overHits >= Math.ceil(n * 0.75)) {
      trends.push({
        type: 'over_under',
        description: `The over (relative to season average) has hit in ${overHits} of the last ${n} games`,
        gamesSpan: n,
        strength: overHits >= Math.ceil(n * 0.9) ? 'extreme' : 'strong',
      });
    }
    const underHits = n - overHits;
    if (underHits >= Math.ceil(n * 0.75)) {
      trends.push({
        type: 'over_under',
        description: `The under (relative to season average) has hit in ${underHits} of the last ${n} games`,
        gamesSpan: n,
        strength: underHits >= Math.ceil(n * 0.9) ? 'extreme' : 'strong',
      });
    }
  }

  // --- Margin trends ---
  const last10 = gameData.slice(-10);
  if (last10.length >= 5) {
    const blowouts = last10.filter(g => g.won && g.margin >= (isBaseball ? 4 : sportType.includes('basketball') ? 12 : 10)).length;
    if (blowouts >= 4) {
      trends.push({
        type: 'margin',
        description: `Dominant recently — ${blowouts} blowout wins in the last ${last10.length} games`,
        gamesSpan: last10.length,
        strength: blowouts >= 6 ? 'extreme' : 'strong',
      });
    }

    const nailbiters = last10.filter(g => Math.abs(g.margin) <= (isBaseball ? 1 : 3)).length;
    if (nailbiters >= 4) {
      trends.push({
        type: 'margin',
        description: `Living dangerously — ${nailbiters} games decided by ${isBaseball ? '1 run' : '3 or fewer'} in the last ${last10.length}`,
        gamesSpan: last10.length,
        strength: nailbiters >= 6 ? 'extreme' : 'strong',
      });
    }
  }

  // Sort: extreme first, then strong, then notable
  const strengthOrder = { extreme: 0, strong: 1, notable: 2 };
  trends.sort((a, b) => strengthOrder[a.strength] - strengthOrder[b.strength]);

  return {
    team: teamName,
    sport,
    gamesAnalyzed: games.length,
    trends,
    summary: trends.length === 0
      ? `No strong trends detected for ${teamName} — they've been relatively average across the board.`
      : `${trends.filter(t => t.strength === 'extreme').length} extreme, ${trends.filter(t => t.strength === 'strong').length} strong, ${trends.filter(t => t.strength === 'notable').length} notable trends detected.`,
  };
}
