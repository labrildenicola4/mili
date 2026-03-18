// Convince Me Mode
// "Convince me [team] will/won't win" — builds a structured argument
// Uses Elo, trends, splits, H2H, and key factors to make the case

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

interface Argument {
  point: string;
  strength: 'strong' | 'moderate' | 'weak';
  source: string;
}

interface ConvinceMeResult {
  team: string;
  sport: string;
  position: 'will win' | 'will not win';
  arguments: Argument[];
  counterArguments: Argument[];
  overallStrength: 'compelling' | 'reasonable' | 'shaky';
  summary: string;
}

/**
 * Build a structured argument for or against a team winning.
 */
export async function convinceMe(
  supabase: SupabaseClient,
  sport: string,
  teamName: string,
  willWin: boolean,
  opponent?: string,
): Promise<ConvinceMeResult | { error: string }> {
  const sportType = SPORT_TYPE_MAP[sport];
  if (!sportType) return { error: `Unknown sport: ${sport}` };

  const position = willWin ? 'will win' : 'will not win';
  const args: Argument[] = [];
  const counterArgs: Argument[] = [];

  // Gather all data in parallel
  const [eloData, splitsData, trendsData] = await Promise.all([
    getEloRatings(supabase, sport),
    getSituationalSplits(supabase, sport, teamName),
    detectTrends(supabase, sport, teamName),
  ]);

  // --- Elo-based arguments ---
  if (eloData.topTeams) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const allTeams = eloData.topTeams as any[];
    const team = allTeams.find((t: { name: string }) =>
      t.name.toLowerCase().includes(teamName.toLowerCase()));

    if (team) {
      const isElite = team.elo >= 1580;
      const isStrong = team.elo >= 1530;
      const isWeak = team.elo < 1470;
      const isHot = team.recentForm > 25;
      const isCold = team.recentForm < -25;

      if (willWin) {
        if (isElite) args.push({ point: `Elo rating of ${team.elo} ranks them #${team.rank} — they're one of the best teams in the league`, strength: 'strong', source: 'Elo Model' });
        else if (isStrong) args.push({ point: `Solid Elo rating of ${team.elo} (rank #${team.rank}) — they're above average`, strength: 'moderate', source: 'Elo Model' });
        if (isHot) args.push({ point: `On fire recently — Elo up ${team.recentForm} over the last 5 games`, strength: 'strong', source: 'Elo Model' });
        if (isWeak) counterArgs.push({ point: `Low Elo rating of ${team.elo} suggests they're one of the weaker teams`, strength: 'strong', source: 'Elo Model' });
        if (isCold) counterArgs.push({ point: `Cold stretch — Elo has dropped ${Math.abs(team.recentForm)} over the last 5`, strength: 'moderate', source: 'Elo Model' });
      } else {
        if (isWeak) args.push({ point: `Elo rating of ${team.elo} (rank #${team.rank}) puts them in the bottom tier`, strength: 'strong', source: 'Elo Model' });
        if (isCold) args.push({ point: `Slumping badly — Elo down ${Math.abs(team.recentForm)} over the last 5`, strength: 'strong', source: 'Elo Model' });
        if (isElite) counterArgs.push({ point: `But their ${team.elo} Elo rating (#${team.rank}) says they're elite — hard to bet against`, strength: 'strong', source: 'Elo Model' });
        if (isHot) counterArgs.push({ point: `Actually trending up — Elo gained ${team.recentForm} over last 5`, strength: 'moderate', source: 'Elo Model' });
      }

      // Compare with opponent if provided
      if (opponent) {
        const opp = allTeams.find((t: { name: string }) =>
          t.name.toLowerCase().includes(opponent.toLowerCase()));
        if (opp) {
          const eloDiff = team.elo - opp.elo;
          if (willWin && eloDiff > 50) {
            args.push({ point: `${Math.abs(eloDiff)}-point Elo advantage over ${opp.name} — substantial edge`, strength: 'strong', source: 'Elo Matchup' });
          } else if (willWin && eloDiff < -50) {
            counterArgs.push({ point: `${opp.name} actually has a ${Math.abs(eloDiff)}-point Elo advantage`, strength: 'strong', source: 'Elo Matchup' });
          } else if (!willWin && eloDiff < -50) {
            args.push({ point: `${opp.name} has a ${Math.abs(eloDiff)}-point Elo edge — tough matchup`, strength: 'strong', source: 'Elo Matchup' });
          } else if (!willWin && eloDiff > 50) {
            counterArgs.push({ point: `Actually has a ${eloDiff}-point Elo advantage over ${opp.name}`, strength: 'strong', source: 'Elo Matchup' });
          }
        }
      }
    }
  }

  // --- Splits-based arguments ---
  if (splitsData.splits) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const split of splitsData.splits as any[]) {
      const pct = split.winPct;
      if (split.situation === 'Last 5 games') {
        if (willWin && pct >= 70) args.push({ point: `${split.record} in the last 5 games — rolling right now`, strength: 'moderate', source: 'Recent Splits' });
        if (willWin && pct <= 30) counterArgs.push({ point: `Only ${split.record} in the last 5 — not great form`, strength: 'moderate', source: 'Recent Splits' });
        if (!willWin && pct <= 30) args.push({ point: `${split.record} in the last 5 — they can't buy a win`, strength: 'moderate', source: 'Recent Splits' });
        if (!willWin && pct >= 70) counterArgs.push({ point: `${split.record} in the last 5 suggests they're in good form`, strength: 'moderate', source: 'Recent Splits' });
      }
      if (split.situation.includes('Close') || split.situation.includes('decided by')) {
        if (willWin && pct >= 65) args.push({ point: `${split.record} in close games — clutch factor`, strength: 'moderate', source: 'Clutch Splits' });
        if (!willWin && pct >= 65) counterArgs.push({ point: `They're actually clutch: ${split.record} in close games`, strength: 'moderate', source: 'Clutch Splits' });
        if (willWin && pct <= 35) counterArgs.push({ point: `${split.record} in close games — they fold under pressure`, strength: 'moderate', source: 'Clutch Splits' });
        if (!willWin && pct <= 35) args.push({ point: `${split.record} in close games — can't close out tight ones`, strength: 'moderate', source: 'Clutch Splits' });
      }
    }
  }

  // --- Trend-based arguments ---
  if (trendsData.trends) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const trend of trendsData.trends.slice(0, 4) as any[]) {
      const isPositive = trend.description.includes('hot') || trend.description.includes('winning') ||
        trend.description.includes('locked in') || trend.description.includes('Dominant');
      const isNegative = trend.description.includes('cold') || trend.description.includes('losing') ||
        trend.description.includes('struggling') || trend.description.includes('dangerously');

      const strength = trend.strength === 'extreme' ? 'strong' : trend.strength === 'strong' ? 'moderate' : 'weak';

      if (willWin && isPositive) args.push({ point: trend.description, strength, source: 'Trend Analysis' });
      if (willWin && isNegative) counterArgs.push({ point: trend.description, strength, source: 'Trend Analysis' });
      if (!willWin && isNegative) args.push({ point: trend.description, strength, source: 'Trend Analysis' });
      if (!willWin && isPositive) counterArgs.push({ point: trend.description, strength, source: 'Trend Analysis' });
    }
  }

  // --- Overall strength ---
  const strongArgs = args.filter(a => a.strength === 'strong').length;
  const strongCounter = counterArgs.filter(a => a.strength === 'strong').length;
  const overallStrength: 'compelling' | 'reasonable' | 'shaky' =
    strongArgs >= 3 && strongCounter <= 1 ? 'compelling' :
    strongArgs >= 1 && strongArgs > strongCounter ? 'reasonable' : 'shaky';

  // --- Summary ---
  const summary = overallStrength === 'compelling'
    ? `The case that ${teamName} ${position} is strong — ${args.length} supporting arguments with only ${counterArgs.length} counterpoints.`
    : overallStrength === 'reasonable'
    ? `There's a reasonable case that ${teamName} ${position}, but ${counterArgs.length} counterargument${counterArgs.length !== 1 ? 's' : ''} weaken${counterArgs.length === 1 ? 's' : ''} it.`
    : `Honestly, the case that ${teamName} ${position} is thin — the counterarguments are just as strong.`;

  return {
    team: teamName,
    sport,
    position,
    arguments: args,
    counterArguments: counterArgs,
    overallStrength,
    summary,
  };
}
