// Team Comparison + Season Simulation Engine
// Side-by-side team analysis and Monte Carlo season projections

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SupabaseClient = any;

import type { ChatVisualization } from '../types';
import { getEloRatings, detectTrends } from './analytics';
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

interface TeamProfile {
  name: string;
  abbrev: string | null;
  logo: string | null;
  record: string;
  elo: number;
  eloRank: number;
  recentForm: number;
  avgPointsFor: number;
  avgPointsAgainst: number;
  netMargin: number;
  homeRecord: string;
  awayRecord: string;
  homeWinPct: number | null;
  strengthLabel: string;
  trends: string[];
  profilePercentiles?: {
    rating: number | null;
    offense: number | null;
    defense: number | null;
    margin: number | null;
    homeEdge: number | null;
    form: number | null;
  };
}

interface ComparisonResult {
  team1: TeamProfile;
  team2: TeamProfile;
  advantages: { category: string; winner: string; detail: string }[];
  headToHead: { matchups: number; team1Wins: number; team2Wins: number } | null;
  verdict: string;
  visualizations: ChatVisualization[];
}

interface LeagueTeamSnapshot {
  name: string;
  abbrev: string | null;
  logo: string | null;
  games: number;
  pointsFor: number;
  pointsAgainst: number;
  homeWins: number;
  homeLosses: number;
  awayWins: number;
  awayLosses: number;
}

interface LeagueTeamMetrics {
  snapshots: Map<string, LeagueTeamSnapshot>;
  offenseValues: number[];
  defenseValues: number[];
  marginValues: number[];
  homeWinPctValues: number[];
}

function normalizeTeamKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function toPct(wins: number, losses: number): number | null {
  const total = wins + losses;
  if (total <= 0) return null;
  return round1((wins / total) * 100);
}

function percentileRank(value: number | null, values: number[], lowerIsBetter = false): number | null {
  if (value == null) return null;
  const numericValues = values.filter(item => Number.isFinite(item));
  if (!numericValues.length) return null;

  const adjustedValue = lowerIsBetter ? -value : value;
  const adjustedValues = numericValues.map(item => (lowerIsBetter ? -item : item));
  const lessCount = adjustedValues.filter(item => item < adjustedValue).length;
  const equalCount = adjustedValues.filter(item => item === adjustedValue).length;
  return round1(((lessCount + (equalCount * 0.5)) / adjustedValues.length) * 100);
}

function findSnapshot(
  snapshots: Map<string, LeagueTeamSnapshot>,
  teamName: string,
): LeagueTeamSnapshot | null {
  const normalized = normalizeTeamKey(teamName);
  const direct = snapshots.get(normalized);
  if (direct) return direct;

  for (const [key, snapshot] of snapshots.entries()) {
    if (key.includes(normalized) || normalized.includes(key)) return snapshot;
  }

  return null;
}

async function buildLeagueTeamMetrics(
  supabase: SupabaseClient,
  sport: string,
): Promise<LeagueTeamMetrics | null> {
  const sportType = SPORT_TYPE_MAP[sport];
  if (!sportType) return null;

  const seasonWindow = getSeasonWindow(sport);
  const { data: games, error } = await fetchAllRows(
    supabase,
    'espn_games_cache',
    'home_team_name, away_team_name, home_team_abbrev, away_team_abbrev, home_team_logo, away_team_logo, home_score, away_score',
    query => query
      .eq('sport_type', sportType)
      .eq('status', 'final')
      .gte('game_date', seasonWindow.start)
      .order('game_date', { ascending: true }),
  );

  if (error || !games?.length) return null;

  const snapshots = new Map<string, LeagueTeamSnapshot>();

  function getSnapshot(name: string, abbrev: string | null | undefined, logo: string | null | undefined): LeagueTeamSnapshot {
    const key = normalizeTeamKey(name);
    let snapshot = snapshots.get(key);
    if (!snapshot) {
      snapshot = {
        name,
        abbrev: abbrev || null,
        logo: logo || null,
        games: 0,
        pointsFor: 0,
        pointsAgainst: 0,
        homeWins: 0,
        homeLosses: 0,
        awayWins: 0,
        awayLosses: 0,
      };
      snapshots.set(key, snapshot);
    } else {
      if (!snapshot.abbrev && abbrev) snapshot.abbrev = abbrev;
      if (!snapshot.logo && logo) snapshot.logo = logo;
    }
    return snapshot;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const game of games as any[]) {
    const homeScore = typeof game.home_score === 'number' ? game.home_score : Number(game.home_score ?? 0);
    const awayScore = typeof game.away_score === 'number' ? game.away_score : Number(game.away_score ?? 0);
    if (!Number.isFinite(homeScore) || !Number.isFinite(awayScore)) continue;

    const home = getSnapshot(game.home_team_name, game.home_team_abbrev, game.home_team_logo);
    const away = getSnapshot(game.away_team_name, game.away_team_abbrev, game.away_team_logo);

    home.games += 1;
    away.games += 1;
    home.pointsFor += homeScore;
    home.pointsAgainst += awayScore;
    away.pointsFor += awayScore;
    away.pointsAgainst += homeScore;

    if (homeScore > awayScore) {
      home.homeWins += 1;
      away.awayLosses += 1;
    } else {
      home.homeLosses += 1;
      away.awayWins += 1;
    }
  }

  const computed = Array.from(snapshots.values())
    .filter(snapshot => snapshot.games > 0)
    .map(snapshot => {
      const avgPointsFor = snapshot.pointsFor / snapshot.games;
      const avgPointsAgainst = snapshot.pointsAgainst / snapshot.games;
      return {
        avgPointsFor,
        avgPointsAgainst,
        netMargin: avgPointsFor - avgPointsAgainst,
        homeWinPct: toPct(snapshot.homeWins, snapshot.homeLosses),
      };
    });

  return {
    snapshots,
    offenseValues: computed.map(item => item.avgPointsFor),
    defenseValues: computed.map(item => item.avgPointsAgainst),
    marginValues: computed.map(item => item.netMargin),
    homeWinPctValues: computed.map(item => item.homeWinPct).filter((value): value is number => value != null),
  };
}

async function buildTeamProfile(
  supabase: SupabaseClient,
  sport: string,
  requestedTeamName: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  eloData: any,
  leagueMetrics: LeagueTeamMetrics | null,
): Promise<TeamProfile | null> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const allTeams = (eloData.topTeams || []) as any[];
  const team = allTeams.find((t: { name: string }) =>
    t.name.toLowerCase().includes(requestedTeamName.toLowerCase()));
  if (!team) return null;

  const snapshot = leagueMetrics ? findSnapshot(leagueMetrics.snapshots, team.name) : null;
  const gamesPlayed = snapshot?.games || 0;
  const avgPointsFor = gamesPlayed > 0 ? round1(snapshot!.pointsFor / gamesPlayed) : 0;
  const avgPointsAgainst = gamesPlayed > 0 ? round1(snapshot!.pointsAgainst / gamesPlayed) : 0;
  const homeWins = snapshot?.homeWins ?? 0;
  const homeLosses = snapshot?.homeLosses ?? 0;
  const awayWins = snapshot?.awayWins ?? 0;
  const awayLosses = snapshot?.awayLosses ?? 0;

  const elo = team.elo;
  const strengthLabel = elo >= 1600 ? 'Elite' : elo >= 1550 ? 'Strong' : elo >= 1500 ? 'Above Average' : elo >= 1450 ? 'Average' : 'Below Average';

  // Get trends
  let trendDescriptions: string[] = [];
  try {
    const trendData = await detectTrends(supabase, sport, team.name);
    if (trendData.trends) {
      trendDescriptions = trendData.trends.slice(0, 3).map((t: { description: string }) => t.description);
    }
  } catch { /* skip */ }

  return {
    name: team.name,
    abbrev: snapshot?.abbrev || team.abbrev || null,
    logo: snapshot?.logo || null,
    record: team.record,
    elo,
    eloRank: team.rank,
    recentForm: team.recentForm,
    avgPointsFor,
    avgPointsAgainst,
    netMargin: round1(avgPointsFor - avgPointsAgainst),
    homeRecord: `${homeWins}-${homeLosses}`,
    awayRecord: `${awayWins}-${awayLosses}`,
    homeWinPct: toPct(homeWins, homeLosses),
    strengthLabel,
    trends: trendDescriptions,
  };
}

function buildTeamProfilePercentiles(
  team: TeamProfile,
  leagueMetrics: LeagueTeamMetrics | null,
  eloValues: number[],
  recentFormValues: number[],
): TeamProfile['profilePercentiles'] {
  return {
    rating: percentileRank(team.elo, eloValues),
    offense: percentileRank(team.avgPointsFor, leagueMetrics?.offenseValues || []),
    defense: percentileRank(team.avgPointsAgainst, leagueMetrics?.defenseValues || [], true),
    margin: percentileRank(team.netMargin, leagueMetrics?.marginValues || []),
    homeEdge: percentileRank(team.homeWinPct, leagueMetrics?.homeWinPctValues || []),
    form: percentileRank(team.recentForm, recentFormValues),
  };
}

function buildTeamVisualizations(
  sport: string,
  team1: TeamProfile,
  team2: TeamProfile,
): ChatVisualization[] {
  const axes = ['Rating', 'Offense', 'Defense', 'Net Margin', 'Home Edge', 'Form'];
  const firstValues = [
    team1.profilePercentiles?.rating ?? null,
    team1.profilePercentiles?.offense ?? null,
    team1.profilePercentiles?.defense ?? null,
    team1.profilePercentiles?.margin ?? null,
    team1.profilePercentiles?.homeEdge ?? null,
    team1.profilePercentiles?.form ?? null,
  ];
  const secondValues = [
    team2.profilePercentiles?.rating ?? null,
    team2.profilePercentiles?.offense ?? null,
    team2.profilePercentiles?.defense ?? null,
    team2.profilePercentiles?.margin ?? null,
    team2.profilePercentiles?.homeEdge ?? null,
    team2.profilePercentiles?.form ?? null,
  ];

  if (![...firstValues, ...secondValues].some(value => value != null)) {
    return [];
  }

  return [
    {
      id: `team-radar-${sport}-${normalizeTeamKey(team1.name)}-${normalizeTeamKey(team2.name)}`,
      kind: 'radar_compare',
      title: `${sport.toUpperCase()} Team Profile Radar`,
      subtitle: 'League-relative percentile profile from current Elo, season scoring, margin, and home/form signals',
      axes,
      series: [
        {
          name: team1.abbrev || team1.name,
          color: '#c4a35a',
          values: firstValues,
          fillOpacity: 0.18,
        },
        {
          name: team2.abbrev || team2.name,
          color: '#4a7bd0',
          values: secondValues,
          fillOpacity: 0.16,
        },
      ],
      maxValue: 100,
      valueFormat: 'percent_0',
      footer: 'Percentiles are computed against teams with completed games in the current season for this sport.',
    },
  ];
}

/**
 * Compare two teams side by side.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function compareTeams(supabase: SupabaseClient, sport: string, team1Name: string, team2Name: string): Promise<any> {
  const sportType = SPORT_TYPE_MAP[sport];
  if (!sportType) return { error: `Unknown sport: ${sport}` };

  const eloData = await getEloRatings(supabase, sport);
  if (eloData.error) return eloData;
  const leagueMetrics = await buildLeagueTeamMetrics(supabase, sport);
  const eloValues = Array.isArray(eloData.topTeams)
    ? eloData.topTeams.map((team: { elo?: number }) => Number(team.elo)).filter((value: number) => Number.isFinite(value))
    : [];
  const recentFormValues = Array.isArray(eloData.topTeams)
    ? eloData.topTeams.map((team: { recentForm?: number }) => Number(team.recentForm)).filter((value: number) => Number.isFinite(value))
    : [];

  const [t1, t2] = await Promise.all([
    buildTeamProfile(supabase, sport, team1Name, eloData, leagueMetrics),
    buildTeamProfile(supabase, sport, team2Name, eloData, leagueMetrics),
  ]);

  if (!t1 || !t2) {
    return { error: `Could not find one or both teams: "${team1Name}", "${team2Name}"` };
  }

  t1.profilePercentiles = buildTeamProfilePercentiles(t1, leagueMetrics, eloValues, recentFormValues);
  t2.profilePercentiles = buildTeamProfilePercentiles(t2, leagueMetrics, eloValues, recentFormValues);

  // Build advantages
  const advantages: { category: string; winner: string; detail: string }[] = [];

  // Elo
  if (Math.abs(t1.elo - t2.elo) > 20) {
    const better = t1.elo > t2.elo ? t1 : t2;
    advantages.push({ category: 'Overall Rating (Elo)', winner: better.name, detail: `${better.elo} vs ${better === t1 ? t2.elo : t1.elo}` });
  }

  // Offense
  if (Math.abs(t1.avgPointsFor - t2.avgPointsFor) > 2) {
    const better = t1.avgPointsFor > t2.avgPointsFor ? t1 : t2;
    advantages.push({ category: 'Offense', winner: better.name, detail: `${better.avgPointsFor} PPG vs ${better === t1 ? t2.avgPointsFor : t1.avgPointsFor}` });
  }

  // Defense
  if (Math.abs(t1.avgPointsAgainst - t2.avgPointsAgainst) > 2) {
    const better = t1.avgPointsAgainst < t2.avgPointsAgainst ? t1 : t2;
    advantages.push({ category: 'Defense', winner: better.name, detail: `${better.avgPointsAgainst} PPG allowed vs ${better === t1 ? t2.avgPointsAgainst : t1.avgPointsAgainst}` });
  }

  // Recent form
  if (Math.abs(t1.recentForm - t2.recentForm) > 10) {
    const better = t1.recentForm > t2.recentForm ? t1 : t2;
    advantages.push({ category: 'Recent Momentum', winner: better.name, detail: `Elo ${better.recentForm > 0 ? '+' : ''}${better.recentForm} over last 5 games` });
  }

  // Head-to-head
  let headToHead = null;
  try {
    const { data: h2h } = await supabase
      .from('espn_games_cache')
      .select('home_team_name, home_score, away_score')
      .eq('sport_type', sportType)
      .eq('status', 'final')
      .or(
        `and(home_team_name.ilike.%${team1Name}%,away_team_name.ilike.%${team2Name}%),` +
        `and(home_team_name.ilike.%${team2Name}%,away_team_name.ilike.%${team1Name}%)`
      )
      .gte('game_date', getSeasonWindow(sport).start)
      .order('game_date', { ascending: false })
      .limit(20);

    if (h2h?.length) {
      let t1w = 0, t2w = 0;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const g of h2h as any[]) {
        const homeWon = (g.home_score ?? 0) > (g.away_score ?? 0);
        const homeIsT1 = g.home_team_name.toLowerCase().includes(team1Name.toLowerCase());
        if ((homeIsT1 && homeWon) || (!homeIsT1 && !homeWon)) t1w++;
        else t2w++;
      }
      headToHead = { matchups: h2h.length, team1Wins: t1w, team2Wins: t2w };
      if (Math.abs(t1w - t2w) >= 2) {
        const better = t1w > t2w ? t1 : t2;
        advantages.push({ category: 'Head-to-Head', winner: better.name, detail: `${Math.max(t1w, t2w)}-${Math.min(t1w, t2w)} in recent matchups` });
      }
    }
  } catch { /* skip */ }

  // Verdict
  const t1Adv = advantages.filter(a => a.winner === t1.name).length;
  const t2Adv = advantages.filter(a => a.winner === t2.name).length;
  let verdict: string;
  if (t1Adv > t2Adv + 1) verdict = `${t1.name} has clear advantages in ${t1Adv} of ${advantages.length} categories.`;
  else if (t2Adv > t1Adv + 1) verdict = `${t2.name} has clear advantages in ${t2Adv} of ${advantages.length} categories.`;
  else verdict = `These teams are closely matched — ${t1Adv}-${t2Adv} in category advantages.`;

  const visualizations = buildTeamVisualizations(sport, t1, t2);

  return {
    team1: t1,
    team2: t2,
    advantages,
    headToHead,
    verdict,
    visualizations,
  } as ComparisonResult;
}

/**
 * Monte Carlo season simulation.
 * Simulates remaining games using Elo-based probabilities.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function simulateSeason(supabase: SupabaseClient, sport: string, simulations = 1000): Promise<any> {
  const sportType = SPORT_TYPE_MAP[sport];
  if (!sportType) return { error: `Unknown sport: ${sport}` };

  // Cap simulations for cost
  const sims = Math.min(simulations, 2000);

  // Get Elo ratings
  const eloData = await getEloRatings(supabase, sport);
  if (eloData.error) return eloData;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const eloMap = new Map<string, any>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const team of (eloData.topTeams || []) as any[]) {
    eloMap.set(team.name.toLowerCase(), team);
  }

  // Get remaining games
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const { data: remaining, error } = await supabase
    .from('espn_games_cache')
    .select('home_team_name, away_team_name, neutral_site')
    .eq('sport_type', sportType)
    .gte('game_date', today)
    .in('status', ['scheduled', 'pre'])
    .limit(500);

  if (error) return { error: error.message };
  if (!remaining?.length) return { message: `No remaining ${sport.toUpperCase()} games found to simulate.` };

  const homeAdv = ({ basketball_nba: 65, football_nfl: 50, baseball: 30, basketball: 65, football_college: 75, hockey_nhl: 40 })[sportType] || 50;

  // Run simulations
  const teamWins: Record<string, number[]> = {};

  for (let sim = 0; sim < sims; sim++) {
    const simWins: Record<string, number> = {};

    // Start with current records
    for (const [, team] of eloMap) {
      simWins[team.name] = team.wins;
    }

    // Simulate each remaining game
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const game of remaining as any[]) {
      const homeElo = eloMap.get(game.home_team_name.toLowerCase())?.elo || 1500;
      const awayElo = eloMap.get(game.away_team_name.toLowerCase())?.elo || 1500;
      const adv = game.neutral_site ? 0 : homeAdv;
      const homeProb = 1 / (1 + Math.pow(10, (awayElo - (homeElo + adv)) / 400));
      const homeWins = Math.random() < homeProb;

      const winner = homeWins ? game.home_team_name : game.away_team_name;
      simWins[winner] = (simWins[winner] || 0) + 1;
    }

    for (const [team, wins] of Object.entries(simWins)) {
      if (!teamWins[team]) teamWins[team] = [];
      teamWins[team].push(wins);
    }
  }

  // Aggregate results
  const projections = Object.entries(teamWins)
    .map(([team, winsArray]) => {
      winsArray.sort((a, b) => a - b);
      const avg = winsArray.reduce((s, w) => s + w, 0) / winsArray.length;
      const median = winsArray[Math.floor(winsArray.length / 2)];
      const p10 = winsArray[Math.floor(winsArray.length * 0.1)];
      const p90 = winsArray[Math.floor(winsArray.length * 0.9)];
      const current = eloMap.get(team.toLowerCase());
      return {
        team,
        currentRecord: current?.record || 'N/A',
        projectedWins: Math.round(avg * 10) / 10,
        medianWins: median,
        floor: p10,
        ceiling: p90,
        elo: current?.elo || 1500,
      };
    })
    .filter(p => p.elo > 0)
    .sort((a, b) => b.projectedWins - a.projectedWins);

  return {
    sport,
    simulations: sims,
    remainingGames: remaining.length,
    projections: projections.slice(0, 30),
    note: `Based on ${sims} Monte Carlo simulations using current Elo ratings.`,
  };
}
