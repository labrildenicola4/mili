// March Madness Engine
// Tournament bracket state, upset tracking, Cinderella detection, round-by-round analysis
// All computed from espn_games_cache where sport_type = 'basketball'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SupabaseClient = any;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
interface GameRecord { [key: string]: any }

// ============================================================
// Tournament date ranges — updated each year
// 2026 NCAA Tournament dates (approximate)
// ============================================================
const TOURNAMENT_CONFIG = {
  year: 2026,
  selectionSunday: '2026-03-15',
  firstFour: { start: '2026-03-17', end: '2026-03-18' },
  round64: { start: '2026-03-19', end: '2026-03-20' },
  round32: { start: '2026-03-21', end: '2026-03-22' },
  sweet16: { start: '2026-03-26', end: '2026-03-27' },
  elite8: { start: '2026-03-28', end: '2026-03-29' },
  finalFour: { start: '2026-04-04', end: '2026-04-04' },
  championship: { start: '2026-04-06', end: '2026-04-06' },
};

// Round order for sorting
const ROUND_ORDER: Record<string, number> = {
  'First Four': 0,
  'Round of 64': 1,
  'Round of 32': 2,
  'Sweet 16': 3,
  'Elite 8': 4,
  'Final Four': 5,
  'Championship': 6,
};

// ESPN region names (these come from the notes/bracket data)
const REGIONS = ['East', 'West', 'South', 'Midwest'];

function todayET(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
}

/**
 * Infer the tournament round from a game date.
 */
function inferRound(gameDate: string): string | null {
  const d = gameDate;
  const cfg = TOURNAMENT_CONFIG;

  if (d >= cfg.firstFour.start && d <= cfg.firstFour.end) return 'First Four';
  if (d >= cfg.round64.start && d <= cfg.round64.end) return 'Round of 64';
  if (d >= cfg.round32.start && d <= cfg.round32.end) return 'Round of 32';
  if (d >= cfg.sweet16.start && d <= cfg.sweet16.end) return 'Sweet 16';
  if (d >= cfg.elite8.start && d <= cfg.elite8.end) return 'Elite 8';
  if (d >= cfg.finalFour.start && d <= cfg.finalFour.end) return 'Final Four';
  if (d >= cfg.championship.start && d <= cfg.championship.end) return 'Championship';
  return null;
}

/**
 * Determine if a game is likely a tournament game.
 * Heuristics: during tournament dates + neutral site (or postseason type).
 */
function isTournamentGame(game: GameRecord): boolean {
  const round = inferRound(game.game_date);
  if (!round) return false;

  // ESPN may flag season_type = 3 for postseason, or notes may mention "NCAA Tournament"
  if (game.season_type === 3) return true;
  if (game.neutral_site === true) return true;
  if (game.notes && typeof game.notes === 'string' && game.notes.toLowerCase().includes('ncaa')) return true;

  // During tournament dates, college basketball games at neutral sites are almost certainly tournament games
  // Even without explicit flags, if it's during tournament dates we include it
  return true;
}

/**
 * Extract seed from team rank. During March Madness, ESPN typically uses the tournament seed as the rank.
 */
function getSeed(game: GameRecord, isHome: boolean): number | null {
  const rank = isHome ? game.home_team_rank : game.away_team_rank;
  if (rank != null && rank >= 1 && rank <= 16) return rank;
  return null;
}

/**
 * Determine if a completed game was an upset (higher seed beat lower seed).
 * In March Madness, lower seed number = better team.
 */
function isUpset(game: GameRecord): boolean {
  if (game.status !== 'final') return false;

  const homeScore = game.home_score ?? 0;
  const awayScore = game.away_score ?? 0;
  if (homeScore === awayScore) return false;

  const homeSeed = getSeed(game, true);
  const awaySeed = getSeed(game, false);
  if (homeSeed == null || awaySeed == null) return false;

  const homeWon = homeScore > awayScore;
  // Upset = higher-numbered seed (worse team) wins
  if (homeWon && homeSeed > awaySeed) return true;
  if (!homeWon && awaySeed > homeSeed) return true;
  return false;
}

/**
 * Calculate upset magnitude — the bigger the seed difference, the bigger the upset.
 */
function upsetMagnitude(game: GameRecord): number {
  const homeSeed = getSeed(game, true) ?? 0;
  const awaySeed = getSeed(game, false) ?? 0;
  return Math.abs(homeSeed - awaySeed);
}

/**
 * Get a human-readable matchup string with seeds.
 */
function matchupString(game: GameRecord): string {
  const homeSeed = getSeed(game, true);
  const awaySeed = getSeed(game, false);
  const home = homeSeed ? `(${homeSeed}) ${game.home_team_name}` : game.home_team_name;
  const away = awaySeed ? `(${awaySeed}) ${game.away_team_name}` : game.away_team_name;
  return `${away} vs ${home}`;
}

/**
 * Get winner info from a completed game.
 */
function getWinner(game: GameRecord): { name: string; seed: number | null; score: number } | null {
  if (game.status !== 'final') return null;
  const homeScore = game.home_score ?? 0;
  const awayScore = game.away_score ?? 0;
  if (homeScore > awayScore) {
    return { name: game.home_team_name, seed: getSeed(game, true), score: homeScore };
  }
  return { name: game.away_team_name, seed: getSeed(game, false), score: awayScore };
}

function getLoser(game: GameRecord): { name: string; seed: number | null; score: number } | null {
  if (game.status !== 'final') return null;
  const homeScore = game.home_score ?? 0;
  const awayScore = game.away_score ?? 0;
  if (homeScore > awayScore) {
    return { name: game.away_team_name, seed: getSeed(game, false), score: awayScore };
  }
  return { name: game.home_team_name, seed: getSeed(game, true), score: homeScore };
}

// ============================================================
// Core Tournament Queries
// ============================================================

async function getTournamentGames(supabase: SupabaseClient): Promise<GameRecord[]> {
  const { data, error } = await supabase
    .from('espn_games_cache')
    .select('*')
    .eq('sport_type', 'basketball')
    .gte('game_date', TOURNAMENT_CONFIG.firstFour.start)
    .lte('game_date', TOURNAMENT_CONFIG.championship.end)
    .order('game_date', { ascending: true })
    .order('kickoff', { ascending: true });

  if (error || !data) return [];
  return (data as GameRecord[]).filter(isTournamentGame);
}

// ============================================================
// Bracket State
// ============================================================

interface BracketGame {
  gameId: string;
  round: string;
  date: string;
  matchup: string;
  homeSeed: number | null;
  awaySeed: number | null;
  homeTeam: string;
  awayTeam: string;
  homeAbbrev: string | null;
  awayAbbrev: string | null;
  homeLogo: string | null;
  awayLogo: string | null;
  homeScore: number | null;
  awayScore: number | null;
  status: string;
  winner: string | null;
  winnerSeed: number | null;
  upset: boolean;
  region: string | null;
  kickoff: string | null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function getMarchMadnessBracket(supabase: SupabaseClient): Promise<any> {
  const games = await getTournamentGames(supabase);
  if (!games.length) return { error: 'No March Madness games found. The tournament may not have started yet, or game data has not been synced.' };

  const bracketGames: BracketGame[] = games.map(g => {
    const round = inferRound(g.game_date) || 'Unknown';
    const winner = getWinner(g);
    return {
      gameId: g.espn_game_id,
      round,
      date: g.game_date,
      matchup: matchupString(g),
      homeSeed: getSeed(g, true),
      awaySeed: getSeed(g, false),
      homeTeam: g.home_team_name,
      awayTeam: g.away_team_name,
      homeAbbrev: g.home_team_abbrev || null,
      awayAbbrev: g.away_team_abbrev || null,
      homeLogo: g.home_team_logo || null,
      awayLogo: g.away_team_logo || null,
      homeScore: g.status === 'final' || g.status === 'in_progress' ? g.home_score : null,
      awayScore: g.status === 'final' || g.status === 'in_progress' ? g.away_score : null,
      status: g.status,
      winner: winner?.name || null,
      winnerSeed: winner?.seed || null,
      upset: isUpset(g),
      region: g.bracket_region || g.notes || null,
      kickoff: g.kickoff || null,
    };
  });

  // Group by round
  const byRound: Record<string, BracketGame[]> = {};
  for (const game of bracketGames) {
    if (!byRound[game.round]) byRound[game.round] = [];
    byRound[game.round].push(game);
  }

  // Sort rounds in tournament order
  const rounds = Object.keys(byRound).sort((a, b) => (ROUND_ORDER[a] ?? 99) - (ROUND_ORDER[b] ?? 99));

  // Current round = latest round with games
  const today = todayET();
  let currentRound = rounds[0];
  for (const round of rounds) {
    const roundGames = byRound[round];
    if (roundGames.some(g => g.status === 'scheduled' || g.status === 'in_progress')) {
      currentRound = round;
      break;
    }
    if (roundGames.every(g => g.status === 'final')) {
      currentRound = round;
    }
  }

  // Stats
  const completed = bracketGames.filter(g => g.status === 'final');
  const upsets = completed.filter(g => g.upset);
  const inProgress = bracketGames.filter(g => g.status === 'in_progress');
  const upcoming = bracketGames.filter(g => g.status === 'scheduled');

  return {
    tournament: 'NCAA March Madness 2026',
    currentRound,
    totalGames: bracketGames.length,
    completed: completed.length,
    inProgress: inProgress.length,
    upcoming: upcoming.length,
    upsetCount: upsets.length,
    rounds: Object.fromEntries(
      rounds.map(r => [r, byRound[r]])
    ),
    todaysGames: bracketGames.filter(g => g.date === today),
    liveGames: inProgress,
  };
}

// ============================================================
// Upset Tracker
// ============================================================

interface UpsetDetail {
  round: string;
  date: string;
  winner: string;
  winnerSeed: number;
  loser: string;
  loserSeed: number;
  score: string;
  seedDiff: number;
  magnitude: string; // 'mild', 'significant', 'massive', 'historic'
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function getMarchMadnessUpsets(supabase: SupabaseClient): Promise<any> {
  const games = await getTournamentGames(supabase);
  const completed = games.filter(g => g.status === 'final');

  const upsets: UpsetDetail[] = completed
    .filter(isUpset)
    .map(g => {
      const winner = getWinner(g)!;
      const loser = getLoser(g)!;
      const seedDiff = upsetMagnitude(g);
      let magnitude = 'mild';
      if (seedDiff >= 10) magnitude = 'historic';
      else if (seedDiff >= 7) magnitude = 'massive';
      else if (seedDiff >= 4) magnitude = 'significant';

      return {
        round: inferRound(g.game_date) || 'Unknown',
        date: g.game_date,
        winner: winner.name,
        winnerSeed: winner.seed!,
        loser: loser.name,
        loserSeed: loser.seed!,
        score: `${g.home_score}-${g.away_score}`,
        seedDiff,
        magnitude,
      };
    })
    .sort((a, b) => b.seedDiff - a.seedDiff);

  // Seed performance tracking
  const seedWins: Record<number, number> = {};
  const seedLosses: Record<number, number> = {};
  for (const g of completed) {
    const winner = getWinner(g);
    const loser = getLoser(g);
    if (winner?.seed) seedWins[winner.seed] = (seedWins[winner.seed] || 0) + 1;
    if (loser?.seed) seedLosses[loser.seed] = (seedLosses[loser.seed] || 0) + 1;
  }

  // Historical upset rates by seed matchup for context
  const HISTORICAL_UPSET_RATES: Record<string, number> = {
    '1v16': 1.2, '2v15': 6.3, '3v14': 15.0, '4v13': 21.5,
    '5v12': 35.4, '6v11': 37.2, '7v10': 39.2, '8v9': 48.7,
  };

  return {
    tournament: 'NCAA March Madness 2026',
    totalUpsets: upsets.length,
    gamesCompleted: completed.length,
    upsetRate: completed.length > 0 ? `${Math.round((upsets.length / completed.length) * 100)}%` : '0%',
    upsets,
    seedPerformance: Object.keys(seedWins).sort((a, b) => Number(a) - Number(b)).map(seed => ({
      seed: Number(seed),
      wins: seedWins[Number(seed)] || 0,
      losses: seedLosses[Number(seed)] || 0,
    })),
    historicalUpsetRates: HISTORICAL_UPSET_RATES,
    biggestUpset: upsets[0] || null,
  };
}

// ============================================================
// Cinderella Tracker
// ============================================================

interface CinderellaTeam {
  team: string;
  seed: number;
  wins: number;
  currentRound: string;
  path: string[]; // opponents beaten
  stillAlive: boolean;
  impressiveness: string; // 'glass slipper', 'legit run', 'all-timer'
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function getCinderellaTracker(supabase: SupabaseClient): Promise<any> {
  const games = await getTournamentGames(supabase);
  const completed = games.filter(g => g.status === 'final');

  // Track wins by team (only care about seeds 7+)
  const teamWins = new Map<string, { seed: number; wins: number; opponents: string[]; lastRound: string }>();
  const eliminated = new Set<string>();

  for (const g of completed) {
    const winner = getWinner(g);
    const loser = getLoser(g);
    const round = inferRound(g.game_date) || 'Unknown';

    if (loser) eliminated.add(loser.name);

    if (winner && winner.seed && winner.seed >= 7) {
      const existing = teamWins.get(winner.name) || { seed: winner.seed, wins: 0, opponents: [], lastRound: '' };
      existing.wins++;
      if (loser) existing.opponents.push(`${loser.seed ? `(${loser.seed}) ` : ''}${loser.name}`);
      existing.lastRound = round;
      teamWins.set(winner.name, existing);
    }
  }

  const cinderellas: CinderellaTeam[] = [];
  for (const [team, data] of teamWins) {
    if (data.wins === 0) continue;

    let impressiveness = 'glass slipper';
    if (data.seed >= 12 && data.wins >= 2) impressiveness = 'all-timer';
    else if (data.seed >= 10 && data.wins >= 2) impressiveness = 'legit run';
    else if (data.wins >= 3) impressiveness = 'legit run';

    cinderellas.push({
      team,
      seed: data.seed,
      wins: data.wins,
      currentRound: data.lastRound,
      path: data.opponents,
      stillAlive: !eliminated.has(team),
      impressiveness,
    });
  }

  cinderellas.sort((a, b) => {
    // Sort by: still alive first, then by seed (higher = more impressive), then by wins
    if (a.stillAlive !== b.stillAlive) return a.stillAlive ? -1 : 1;
    if (a.seed !== b.seed) return b.seed - a.seed;
    return b.wins - a.wins;
  });

  return {
    tournament: 'NCAA March Madness 2026',
    cinderellas: cinderellas.filter(c => c.stillAlive),
    eliminated: cinderellas.filter(c => !c.stillAlive),
    totalLowerSeedWins: cinderellas.reduce((s, c) => s + c.wins, 0),
    note: cinderellas.length === 0
      ? 'No Cinderellas yet — chalk is holding.'
      : `${cinderellas.filter(c => c.stillAlive).length} Cinderella${cinderellas.filter(c => c.stillAlive).length !== 1 ? 's' : ''} still dancing.`,
  };
}

// ============================================================
// Tournament Daily Recap
// ============================================================

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function getMarchMadnessRecap(supabase: SupabaseClient, date?: string): Promise<any> {
  const targetDate = date || todayET();
  const games = await getTournamentGames(supabase);
  const dayGames = games.filter(g => g.game_date === targetDate);

  if (!dayGames.length) return { error: `No March Madness games on ${targetDate}.` };

  const completed = dayGames.filter(g => g.status === 'final');
  const inProgress = dayGames.filter(g => g.status === 'in_progress');
  const upcoming = dayGames.filter(g => g.status === 'scheduled');
  const round = inferRound(targetDate) || 'Tournament';

  const results = completed.map(g => {
    const winner = getWinner(g)!;
    const loser = getLoser(g)!;
    const margin = Math.abs((g.home_score ?? 0) - (g.away_score ?? 0));
    return {
      matchup: matchupString(g),
      winner: winner.seed ? `(${winner.seed}) ${winner.name}` : winner.name,
      loser: loser.seed ? `(${loser.seed}) ${loser.name}` : loser.name,
      score: `${Math.max(g.home_score ?? 0, g.away_score ?? 0)}-${Math.min(g.home_score ?? 0, g.away_score ?? 0)}`,
      margin,
      upset: isUpset(g),
      upsetMagnitude: isUpset(g) ? upsetMagnitude(g) : 0,
      gameId: g.espn_game_id,
    };
  });

  const upsets = results.filter(r => r.upset).sort((a, b) => b.upsetMagnitude - a.upsetMagnitude);
  const closestGame = results.length > 0 ? results.reduce((a, b) => a.margin < b.margin ? a : b) : null;
  const biggestBlowout = results.length > 0 ? results.reduce((a, b) => a.margin > b.margin ? a : b) : null;

  return {
    date: targetDate,
    round,
    totalGames: dayGames.length,
    completed: completed.length,
    inProgress: inProgress.length,
    upcoming: upcoming.length,
    results,
    upsets: upsets.length > 0 ? upsets : null,
    closestGame,
    biggestBlowout,
    liveGames: inProgress.map(g => ({
      matchup: matchupString(g),
      score: `${g.home_team_name} ${g.home_score ?? 0} - ${g.away_team_name} ${g.away_score ?? 0}`,
      period: g.period,
      clock: g.clock,
      gameId: g.espn_game_id,
    })),
    upcomingGames: upcoming.map(g => ({
      matchup: matchupString(g),
      kickoff: g.kickoff,
      gameId: g.espn_game_id,
    })),
  };
}

// ============================================================
// Tournament Predictions — TRS-adjusted Log5, neutral site
// ============================================================

import { getEloRatings, eloTeamList } from './analytics';
import { buildTournamentProfiles, trsAdjustedProbability, log5Probability } from './tournament-profile';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function getMarchMadnessPredictions(supabase: SupabaseClient, date?: string): Promise<any> {
  const targetDate = date || todayET();
  const games = await getTournamentGames(supabase);
  const dayGames = games.filter(g => g.game_date === targetDate && g.status === 'scheduled');

  if (!dayGames.length) return { error: `No upcoming March Madness games on ${targetDate}.` };

  // Build full tournament profiles (TRS, UVI, archetype)
  const profileData = await buildTournamentProfiles(supabase);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const profileMap = new Map<string, any>();
  if (!profileData.error) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const p of (profileData.topProfiles || []) as any[]) {
      profileMap.set(p.team, p);
    }
    // Also index upset vulnerable teams
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const p of (profileData.upsetVulnerable || []) as any[]) {
      if (!profileMap.has(p.team)) profileMap.set(p.team, p);
    }
  }

  // Fallback: also get Elo ratings for teams not in profiles
  const eloData = await getEloRatings(supabase, 'ncaab');
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const eloTeams: any[] = eloTeamList(eloData);

  const round = inferRound(targetDate) || 'Tournament';

  const predictions = dayGames.map(g => {
    const homeSeed = getSeed(g, true);
    const awaySeed = getSeed(g, false);

    // Find profiles
    const homeProfile = profileMap.get(g.home_team_name);
    const awayProfile = profileMap.get(g.away_team_name);

    // Find Elo (fallback)
    const homeElo = eloTeams.find((t: { name: string }) =>
      t.name.toLowerCase().includes(g.home_team_name.toLowerCase()) ||
      g.home_team_name.toLowerCase().includes(t.name.toLowerCase())
    );
    const awayElo = eloTeams.find((t: { name: string }) =>
      t.name.toLowerCase().includes(g.away_team_name.toLowerCase()) ||
      g.away_team_name.toLowerCase().includes(t.name.toLowerCase())
    );

    let homeWinProb = 50;
    let awayWinProb = 50;
    let method = 'seed-based';

    if (homeProfile && awayProfile) {
      // Full TRS-adjusted Log5 prediction
      homeWinProb = Math.round(
        trsAdjustedProbability(
          homeProfile.trs, awayProfile.trs,
          homeProfile.metrics.actualWinPct, awayProfile.metrics.actualWinPct,
        ) * 1000
      ) / 10;
      awayWinProb = Math.round((100 - homeWinProb) * 10) / 10;
      method = 'trs-log5';
    } else if (homeElo && awayElo) {
      // Elo-based neutral site
      const expected = 1 / (1 + Math.pow(10, (awayElo.elo - homeElo.elo) / 400));
      homeWinProb = Math.round(expected * 1000) / 10;
      awayWinProb = Math.round((1 - expected) * 1000) / 10;
      method = 'elo-neutral';
    } else if (homeSeed && awaySeed) {
      // Seed-based fallback
      const betterSeed = Math.min(homeSeed, awaySeed);
      const worseSeed = Math.max(homeSeed, awaySeed);
      const diff = worseSeed - betterSeed;
      let betterSeedWinProb = 50 + diff * 3.5;
      if (betterSeedWinProb > 97) betterSeedWinProb = 97;

      if (homeSeed <= awaySeed) {
        homeWinProb = Math.round(betterSeedWinProb * 10) / 10;
        awayWinProb = Math.round((100 - betterSeedWinProb) * 10) / 10;
      } else {
        awayWinProb = Math.round(betterSeedWinProb * 10) / 10;
        homeWinProb = Math.round((100 - betterSeedWinProb) * 10) / 10;
      }
      method = 'seed-historical';
    }

    // Identify favorite/underdog
    const favorite = homeWinProb >= awayWinProb
      ? { name: g.home_team_name, seed: homeSeed, prob: homeWinProb }
      : { name: g.away_team_name, seed: awaySeed, prob: awayWinProb };
    const underdog = homeWinProb < awayWinProb
      ? { name: g.home_team_name, seed: homeSeed, prob: homeWinProb }
      : { name: g.away_team_name, seed: awaySeed, prob: awayWinProb };

    // Upset potential
    let upsetPotential = 'low';
    if (underdog.prob >= 40) upsetPotential = 'high';
    else if (underdog.prob >= 30) upsetPotential = 'moderate';
    else if (underdog.prob >= 20) upsetPotential = 'sneaky';

    // Archetype matchup insight
    let archetypeInsight: string | null = null;
    if (homeProfile && awayProfile) {
      const ha = homeProfile.archetype;
      const aa = awayProfile.archetype;
      if (ha === 'Fortress' && aa === 'Chaos Agent') {
        archetypeInsight = 'Fortress vs Chaos Agent — defense suffocates variance. Chalk likely holds.';
      } else if (ha === 'Chaos Agent' && aa === 'Fortress') {
        archetypeInsight = 'Chaos Agent vs Fortress — high-variance team needs a heater to break through.';
      } else if (ha === 'Fraudulent Favorite' || aa === 'Fraudulent Favorite') {
        const fraud = ha === 'Fraudulent Favorite' ? g.home_team_name : g.away_team_name;
        archetypeInsight = `${fraud} profiles as a Fraudulent Favorite — regression risk is real.`;
      } else if (ha === 'Buzzsaw' || aa === 'Buzzsaw') {
        const buzz = ha === 'Buzzsaw' ? g.home_team_name : g.away_team_name;
        archetypeInsight = `${buzz} is a Buzzsaw — elite on both ends. Tough to beat regardless of matchup.`;
      }
    }

    return {
      gameId: g.espn_game_id,
      matchup: matchupString(g),
      round,
      kickoff: g.kickoff,
      home: {
        name: g.home_team_name,
        seed: homeSeed,
        elo: homeElo?.elo || homeProfile?.elo || null,
        trs: homeProfile?.trs || null,
        uvi: homeProfile?.uvi || null,
        archetype: homeProfile?.archetype || null,
        winProb: homeWinProb,
      },
      away: {
        name: g.away_team_name,
        seed: awaySeed,
        elo: awayElo?.elo || awayProfile?.elo || null,
        trs: awayProfile?.trs || null,
        uvi: awayProfile?.uvi || null,
        archetype: awayProfile?.archetype || null,
        winProb: awayWinProb,
      },
      favorite: `${favorite.seed ? `(${favorite.seed}) ` : ''}${favorite.name} — ${favorite.prob}%`,
      underdog: `${underdog.seed ? `(${underdog.seed}) ` : ''}${underdog.name} — ${underdog.prob}%`,
      upsetPotential,
      archetypeInsight,
      method,
      neutralSite: true,
    };
  });

  // Sort by upset potential (most volatile first)
  const volatileGames = [...predictions].sort((a, b) => {
    const aMin = Math.min(a.home.winProb, a.away.winProb);
    const bMin = Math.min(b.home.winProb, b.away.winProb);
    return bMin - aMin;
  });

  return {
    date: targetDate,
    round,
    model: 'TRS-adjusted Log5 (60% Log5 win%, 40% Tournament Readiness Score)',
    totalGames: predictions.length,
    predictions,
    mostVolatile: volatileGames.slice(0, 5),
    chalk: predictions.filter(p => p.upsetPotential === 'low'),
    upsetAlerts: predictions.filter(p => p.upsetPotential === 'high' || p.upsetPotential === 'moderate'),
    sneakyUpsets: predictions.filter(p => p.upsetPotential === 'sneaky'),
  };
}

// ============================================================
// Tournament Stats / Overview
// ============================================================

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function getMarchMadnessStats(supabase: SupabaseClient): Promise<any> {
  const games = await getTournamentGames(supabase);
  if (!games.length) return { error: 'No March Madness data available yet.' };

  const completed = games.filter(g => g.status === 'final');
  const today = todayET();

  // Average margin by round
  const marginByRound: Record<string, { total: number; count: number }> = {};
  for (const g of completed) {
    const round = inferRound(g.game_date);
    if (!round) continue;
    const margin = Math.abs((g.home_score ?? 0) - (g.away_score ?? 0));
    if (!marginByRound[round]) marginByRound[round] = { total: 0, count: 0 };
    marginByRound[round].total += margin;
    marginByRound[round].count++;
  }

  // Highest scoring games
  const highestScoring = [...completed]
    .map(g => ({
      matchup: matchupString(g),
      total: (g.home_score ?? 0) + (g.away_score ?? 0),
      score: `${g.home_score}-${g.away_score}`,
      round: inferRound(g.game_date),
    }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 5);

  // Closest games
  const closestGames = [...completed]
    .map(g => ({
      matchup: matchupString(g),
      margin: Math.abs((g.home_score ?? 0) - (g.away_score ?? 0)),
      score: `${g.home_score}-${g.away_score}`,
      round: inferRound(g.game_date),
    }))
    .sort((a, b) => a.margin - b.margin)
    .slice(0, 5);

  // Teams still alive (won their last game and not yet lost)
  const eliminated = new Set<string>();
  for (const g of completed) {
    const loser = getLoser(g);
    if (loser) eliminated.add(loser.name);
  }
  const allTeams = new Set<string>();
  for (const g of games) {
    allTeams.add(g.home_team_name);
    allTeams.add(g.away_team_name);
  }
  const stillAlive = [...allTeams].filter(t => !eliminated.has(t));

  return {
    tournament: 'NCAA March Madness 2026',
    gamesPlayed: completed.length,
    gamesRemaining: games.length - completed.length,
    teamsRemaining: stillAlive.length,
    teamsEliminated: eliminated.size,
    averageMarginByRound: Object.fromEntries(
      Object.entries(marginByRound).map(([round, data]) => [
        round,
        Math.round((data.total / data.count) * 10) / 10,
      ])
    ),
    highestScoringGames: highestScoring,
    closestGames,
    stillAlive,
  };
}
