import type { ChatVisualization } from '../types';
import { fetchLeagueXG, resolveLeague, resolveLeagueByApiFootballId } from './understat';
import { resolveSoccerTeamFixtureIdentity, scoreSoccerTeamNameMatch } from './soccer-support';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SupabaseClient = any;

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function clamp(value: number, min = 0, max = 100): number {
  return Math.max(min, Math.min(max, value));
}

function formatSigned(value: number, digits = 1): string {
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(digits)}`;
}

function normalizeScale(value: number | null | undefined, cap: number): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  return round1(clamp((value / cap) * 100));
}

function normalizeInverse(value: number | null | undefined, cap: number): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  return round1(clamp(100 - ((value / cap) * 100)));
}

function normalizeCentered(value: number | null | undefined, neutral: number, spread: number): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  return round1(clamp(50 + (((value - neutral) / spread) * 50)));
}

function normalizeRank(rank: number | null | undefined, total: number | null | undefined): number | null {
  if (rank == null || total == null || !Number.isFinite(rank) || !Number.isFinite(total) || total <= 0) return null;
  if (total === 1) return 100;
  return round1(clamp(100 - (((rank - 1) / (total - 1)) * 100)));
}

function ordinal(value: number): string {
  const mod100 = value % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${value}th`;
  switch (value % 10) {
    case 1: return `${value}st`;
    case 2: return `${value}nd`;
    case 3: return `${value}rd`;
    default: return `${value}th`;
  }
}

function soccerSeasonFromDate(dateInput?: string | null): string {
  if (!dateInput) {
    const now = new Date();
    const month = now.getUTCMonth() + 1;
    const year = now.getUTCFullYear();
    return String(month >= 8 ? year : year - 1);
  }

  const parsed = new Date(dateInput);
  if (Number.isNaN(parsed.getTime())) return soccerSeasonFromDate(null);
  const month = parsed.getUTCMonth() + 1;
  const year = parsed.getUTCFullYear();
  return String(month >= 8 ? year : year - 1);
}

function formatSeasonLabel(season: string): string {
  const start = Number(season);
  if (!Number.isFinite(start)) return season;
  return `${start}-${String(start + 1).slice(-2)}`;
}

function buildProcessStrengths(input: {
  xgDiffPerMatch: number;
  ptsDiff: number;
  ppda: number;
  deepCompletionsPerMatch: number;
  finishingDeltaPerMatch: number;
  defensiveDeltaPerMatch: number;
}): string[] {
  const strengths: string[] = [];

  if (input.xgDiffPerMatch >= 0.6) strengths.push('drives strong chance differential');
  else if (input.xgDiffPerMatch <= -0.3) strengths.push('gets out-created on expected goals');

  if (input.ppda <= 10) strengths.push('presses at an elite rate');
  else if (input.ppda >= 15) strengths.push('defends in a more passive block');

  if (input.deepCompletionsPerMatch >= 8) strengths.push('sustains heavy territorial pressure');
  else if (input.deepCompletionsPerMatch <= 4) strengths.push('creates limited deep-territory access');

  if (input.finishingDeltaPerMatch >= 0.15) strengths.push('finishes above expected levels');
  else if (input.finishingDeltaPerMatch <= -0.15) strengths.push('finishing has lagged xG');

  if (input.defensiveDeltaPerMatch >= 0.1) strengths.push('suppresses goals better than xGA');
  else if (input.defensiveDeltaPerMatch <= -0.1) strengths.push('concedes more than xGA suggests');

  if (input.ptsDiff >= 4) strengths.push('results are running hot versus xPTS');
  else if (input.ptsDiff <= -4) strengths.push('results lag well behind underlying process');

  return strengths;
}

export interface SoccerTeamProcessProfile {
  requested: {
    team: string;
    teamId: number | string | null;
    competitionId: number | null;
    league: string | null;
    season: number;
  };
  team: {
    id: number | string | null;
    name: string;
    league: string;
    seasonLabel: string;
    matches: number;
    xptsRank: number;
    tableRank: number;
    totalTeams: number;
  };
  perMatch: {
    goals: number;
    xg: number;
    goalsAllowed: number;
    xga: number;
    points: number;
    xpts: number;
    xgDiff: number;
  };
  process: {
    ptsDiff: number;
    finishingDelta: number;
    defensiveDelta: number;
    ppda: number;
    deepCompletions: number;
    deepAllowed: number;
    luckAnalysis: string;
  };
  strengths: string[];
  summary: string;
  visualizations: ChatVisualization[];
  warnings: string[];
}

export async function getSoccerTeamProcessProfile(
  supabase: SupabaseClient,
  args: { team: string; league?: string; season?: number; competition_id?: number; team_id?: number },
): Promise<SoccerTeamProcessProfile | { error: string }> {
  const resolved = await resolveSoccerTeamFixtureIdentity(
    supabase,
    args.team,
    args.competition_id != null ? Number(args.competition_id) : undefined,
    args.team_id != null ? Number(args.team_id) : undefined,
  );

  const explicitLeague = args.league ? resolveLeague(args.league) : null;
  const competitionLeague = args.competition_id != null ? resolveLeagueByApiFootballId(args.competition_id) : null;
  const resolvedLeague = resolved?.league ? resolveLeague(resolved.league) : null;
  const resolvedCodeLeague = resolved?.leagueCode ? resolveLeague(resolved.leagueCode) : null;
  const understatLeague = explicitLeague || competitionLeague || resolvedLeague || resolvedCodeLeague;

  if (!understatLeague) {
    return {
      error: 'Could not resolve this team to an Understat-covered league. Try providing league="EPL", "La_Liga", "Bundesliga", "Serie_A", or "Ligue_1".',
    };
  }

  const season = args.season != null
    ? String(Math.trunc(Number(args.season)))
    : soccerSeasonFromDate(resolved?.latestDate || null);

  const leagueTable = await fetchLeagueXG(understatLeague.key, season);
  if ('error' in leagueTable) return leagueTable;

  const teams = Array.isArray(leagueTable.teams) ? leagueTable.teams as Array<Record<string, unknown>> : [];
  if (teams.length === 0) return { error: `No Understat team process data was available for ${understatLeague.name} ${season}.` };

  const teamHints = [resolved?.teamName, args.team].filter((value): value is string => !!value);
  const matched = teams
    .map(entry => ({
      entry,
      score: Math.max(...teamHints.map(hint => scoreSoccerTeamNameMatch(hint, String(entry.team || '')))),
    }))
    .sort((a, b) => b.score - a.score)[0];

  if (!matched || matched.score < 60) {
    return { error: `Could not match "${args.team}" to the ${understatLeague.name} team table for ${season}.` };
  }

  const team = matched.entry;
  const teamsByXpts = [...teams].sort((a, b) => Number(b.xPTS || 0) - Number(a.xPTS || 0));
  const teamsByPoints = [...teams].sort((a, b) => {
    const pointsDiff = Number(b.pts || 0) - Number(a.pts || 0);
    if (pointsDiff !== 0) return pointsDiff;
    const goalDiffA = Number(a.goals || 0) - Number(a.goalsAgainst || 0);
    const goalDiffB = Number(b.goals || 0) - Number(b.goalsAgainst || 0);
    return goalDiffB - goalDiffA;
  });

  const matches = Math.max(Number(team.matches || 0), 1);
  const goals = Number(team.goals || 0);
  const goalsAgainst = Number(team.goalsAgainst || 0);
  const xg = Number(team.xG || 0);
  const xga = Number(team.xGA || 0);
  const points = Number(team.pts || 0);
  const xpts = Number(team.xPTS || 0);
  const ptsDiff = round1(points - xpts);
  const xgDiffPerMatch = round2((xg - xga) / matches);
  const finishingDeltaPerMatch = round2((goals - xg) / matches);
  const defensiveDeltaPerMatch = round2((xga - goalsAgainst) / matches);
  const ppda = round2(Number(team.ppda || 0));
  const deepCompletionsPerMatch = round2(Number(team.deepCompletions || 0) / matches);
  const deepAllowedPerMatch = round2(Number(team.deepAllowed || 0) / matches);
  const xptsRank = Math.max(1, teamsByXpts.findIndex(entry => entry === team) + 1);
  const tableRank = Math.max(1, teamsByPoints.findIndex(entry => entry === team) + 1);
  const strengths = buildProcessStrengths({
    xgDiffPerMatch,
    ptsDiff,
    ppda,
    deepCompletionsPerMatch,
    finishingDeltaPerMatch,
    defensiveDeltaPerMatch,
  });
  const teamName = String(team.team || resolved?.teamName || args.team);
  const seasonLabel = formatSeasonLabel(String(leagueTable.season || season));

  const visualizations: ChatVisualization[] = [
    {
      id: `soccer-process-profile-${teamName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      kind: 'radial_profile',
      title: 'Soccer Process Profile',
      subtitle: `${understatLeague.name} ${seasonLabel} expected-goal and regression context`,
      entity: {
        name: teamName,
        subtitle: `${ordinal(xptsRank)} xPTS rank, ${ordinal(tableRank)} table rank`,
        meta: [`${formatSigned(xgDiffPerMatch, 2)} xG diff/match`, `${formatSigned(ptsDiff, 1)} pts vs xPTS`],
        badgeText: teamName.slice(0, 3).toUpperCase(),
      },
      metrics: [
        { label: 'xG For', value: normalizeScale(round2(xg / matches), 2.5), color: '#c4a35a' },
        { label: 'xGA', value: normalizeInverse(round2(xga / matches), 2.5), color: '#4a7bd0' },
        { label: 'xG Diff', value: normalizeCentered(xgDiffPerMatch, 0, 1.5), color: '#2f8f63' },
        { label: 'Results Fit', value: normalizeInverse(Math.abs(ptsDiff), 8), color: '#cb6d51' },
        { label: 'Pressing', value: normalizeInverse(ppda, 18), color: '#8d6fd1' },
        { label: 'Territory', value: normalizeScale(deepCompletionsPerMatch, 20), color: '#4f9c9c' },
        { label: 'xPTS Rank', value: normalizeRank(xptsRank, teams.length), color: '#b97b30' },
      ],
      maxValue: 100,
      valueFormat: 'percent_0',
      footer: 'Higher is better throughout. xGA, PPDA, results fit, and xPTS rank are inverted or normalized for readability.',
    },
    {
      id: `soccer-process-bars-${teamName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      kind: 'bar',
      title: 'Process vs Results',
      subtitle: 'Per-match actual output versus expected process; lower defense values are better',
      categories: ['Attack', 'Defense', 'Points'],
      series: [
        {
          name: 'Actual',
          color: '#c4a35a',
          values: [
            round2(goals / matches),
            round2(goalsAgainst / matches),
            round2(points / matches),
          ],
        },
        {
          name: 'Expected',
          color: '#4a7bd0',
          values: [
            round2(xg / matches),
            round2(xga / matches),
            round2(xpts / matches),
          ],
        },
      ],
      valueFormat: 'decimal_2',
    },
  ];

  const summary = `${teamName} rank ${ordinal(xptsRank)} in ${understatLeague.name} by xPTS and ${ordinal(tableRank)} by actual points. They produce ${round2(xg / matches)} xG and allow ${round2(xga / matches)} xGA per match for a ${formatSigned(xgDiffPerMatch, 2)} xG differential, while results sit ${formatSigned(ptsDiff, 1)} points versus xPTS.`;

  return {
    requested: {
      team: args.team,
      teamId: resolved?.teamId ?? args.team_id ?? null,
      competitionId: args.competition_id ?? null,
      league: understatLeague.name,
      season: Number(season),
    },
    team: {
      id: resolved?.teamId ?? args.team_id ?? null,
      name: teamName,
      league: understatLeague.name,
      seasonLabel,
      matches,
      xptsRank,
      tableRank,
      totalTeams: teams.length,
    },
    perMatch: {
      goals: round2(goals / matches),
      xg: round2(xg / matches),
      goalsAllowed: round2(goalsAgainst / matches),
      xga: round2(xga / matches),
      points: round2(points / matches),
      xpts: round2(xpts / matches),
      xgDiff: xgDiffPerMatch,
    },
    process: {
      ptsDiff,
      finishingDelta: finishingDeltaPerMatch,
      defensiveDelta: defensiveDeltaPerMatch,
      ppda,
      deepCompletions: deepCompletionsPerMatch,
      deepAllowed: deepAllowedPerMatch,
      luckAnalysis: String(team.luckAnalysis || ''),
    },
    strengths,
    summary,
    visualizations,
    warnings: [
      'This process profile comes from Understat league data, so it currently covers only EPL, La Liga, Bundesliga, Serie A, and Ligue 1.',
      'xPTS and xG context are league-process signals, not bookmaker probabilities or tracking-based possession models.',
    ],
  };
}
