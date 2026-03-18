// Team Comparison + Season Simulation Engine
// Side-by-side team analysis and Monte Carlo season projections

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SupabaseClient = any;

import { getEloRatings, getSituationalSplits, detectTrends } from './analytics';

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
  record: string;
  elo: number;
  eloRank: number;
  recentForm: number;
  avgPointsFor: number;
  avgPointsAgainst: number;
  homeRecord: string;
  awayRecord: string;
  strengthLabel: string;
  trends: string[];
}

interface ComparisonResult {
  team1: TeamProfile;
  team2: TeamProfile;
  advantages: { category: string; winner: string; detail: string }[];
  headToHead: { matchups: number; team1Wins: number; team2Wins: number } | null;
  verdict: string;
}

async function buildTeamProfile(
  supabase: SupabaseClient,
  sport: string,
  teamName: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  eloData: any,
): Promise<TeamProfile | null> {
  const sportType = SPORT_TYPE_MAP[sport];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const allTeams = (eloData.topTeams || []) as any[];
  const team = allTeams.find((t: { name: string }) =>
    t.name.toLowerCase().includes(teamName.toLowerCase()));
  if (!team) return null;

  // Get game data for averages
  const { data: games } = await supabase
    .from('espn_games_cache')
    .select('home_team_name, home_score, away_score, status')
    .eq('sport_type', sportType)
    .eq('status', 'final')
    .or(`home_team_name.ilike.%${teamName}%,away_team_name.ilike.%${teamName}%`);

  let pf = 0, pa = 0, hw = 0, hl = 0, aw = 0, al = 0;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const g of (games || []) as any[]) {
    const isHome = g.home_team_name.toLowerCase().includes(teamName.toLowerCase());
    const ts = isHome ? (g.home_score ?? 0) : (g.away_score ?? 0);
    const os = isHome ? (g.away_score ?? 0) : (g.home_score ?? 0);
    pf += ts;
    pa += os;
    const won = ts > os;
    if (isHome) { if (won) hw++; else hl++; }
    else { if (won) aw++; else al++; }
  }

  const total = (games || []).length || 1;
  const elo = team.elo;
  const strengthLabel = elo >= 1600 ? 'Elite' : elo >= 1550 ? 'Strong' : elo >= 1500 ? 'Above Average' : elo >= 1450 ? 'Average' : 'Below Average';

  // Get trends
  let trendDescriptions: string[] = [];
  try {
    const trendData = await detectTrends(supabase, sport, teamName);
    if (trendData.trends) {
      trendDescriptions = trendData.trends.slice(0, 3).map((t: { description: string }) => t.description);
    }
  } catch { /* skip */ }

  return {
    name: team.name,
    record: team.record,
    elo,
    eloRank: team.rank,
    recentForm: team.recentForm,
    avgPointsFor: Math.round((pf / total) * 10) / 10,
    avgPointsAgainst: Math.round((pa / total) * 10) / 10,
    homeRecord: `${hw}-${hl}`,
    awayRecord: `${aw}-${al}`,
    strengthLabel,
    trends: trendDescriptions,
  };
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

  const [t1, t2] = await Promise.all([
    buildTeamProfile(supabase, sport, team1Name, eloData),
    buildTeamProfile(supabase, sport, team2Name, eloData),
  ]);

  if (!t1 || !t2) {
    return { error: `Could not find one or both teams: "${team1Name}", "${team2Name}"` };
  }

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

  return {
    team1: t1,
    team2: t2,
    advantages,
    headToHead,
    verdict,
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
