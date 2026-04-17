import type { ChatVisualization } from '../types';
import { getMLBAdvancedStats } from './metrics/mlb';
import { getNBALeagueAdvancedStats } from './metrics/nba';
import { analyzeSoccerTeamStyle, type SoccerTeamStyleReport } from './soccer-intelligence';
import { fetchLeagueXG, resolveLeague, resolveLeagueByApiFootballId } from './understat';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SupabaseClient = any;

export interface TeamDashboardResult {
  sport: 'nba' | 'mlb' | 'soccer';
  team: string;
  summary: string;
  keySignals: string[];
  visualizations: ChatVisualization[];
  limitations?: string[];
  context: Record<string, unknown>;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function clamp(value: number, min = 0, max = 100): number {
  return Math.max(min, Math.min(max, value));
}

function formatNullableNumber(value: number | null | undefined, digits = 1, suffix = ''): string {
  if (value == null || !Number.isFinite(value)) return 'not available';
  return `${value.toFixed(digits)}${suffix}`;
}

function formatSignedNumber(value: number | null | undefined, digits = 1, suffix = ''): string {
  if (value == null || !Number.isFinite(value)) return 'not available';
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(digits)}${suffix}`;
}

function hasFiniteNumber(value: number | null | undefined): value is number {
  return value != null && Number.isFinite(value);
}

function hasAnyFiniteValue(values: Array<number | null | undefined>): boolean {
  return values.some(value => hasFiniteNumber(value));
}

function normalizeText(value: string | null | undefined): string {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function scoreTeamNameMatch(query: string, candidate: string): number {
  const q = normalizeText(query);
  const c = normalizeText(candidate);
  if (!q || !c) return -1;
  if (q === c) return 100;
  if (c.startsWith(q) || q.startsWith(c)) return 94;
  if (c.includes(q) || q.includes(c)) return 88;

  const qTokens = new Set(q.split(' ').filter(Boolean));
  const cTokens = new Set(c.split(' ').filter(Boolean));
  const overlap = Array.from(qTokens).filter(token => cTokens.has(token)).length;
  if (overlap === 0) return 0;
  return Math.round((overlap / Math.max(qTokens.size, cTokens.size)) * 80);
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
    const today = new Date();
    const year = today.getUTCFullYear();
    const month = today.getUTCMonth() + 1;
    return String(month >= 8 ? year : year - 1);
  }

  const parsed = new Date(dateInput);
  if (Number.isNaN(parsed.getTime())) return soccerSeasonFromDate(null);

  const month = parsed.getUTCMonth() + 1;
  const year = parsed.getUTCFullYear();
  return String(month >= 8 ? year : year - 1);
}

function formatSoccerSeasonLabel(season: string): string {
  const startYear = Number(season);
  if (!Number.isFinite(startYear)) return season;
  return `${startYear}-${String(startYear + 1).slice(-2)}`;
}

function soccerMatchLabel(count: number): string {
  return `${count} completed ${count === 1 ? 'match' : 'matches'}`;
}

interface SoccerLeagueProcessContext {
  league: string;
  season: string;
  team: string;
  xptsRank: number;
  tableRank: number;
  totalTeams: number;
  matches: number;
  goalsPerMatch: number;
  xgPerMatch: number;
  goalsAllowedPerMatch: number;
  xgaPerMatch: number;
  ptsPerMatch: number;
  xptsPerMatch: number;
  xgDiffPerMatch: number;
  ptsDiff: number;
  finishingDeltaPerMatch: number;
  defensiveDeltaPerMatch: number;
  ppda: number;
  deepCompletionsPerMatch: number;
  deepAllowedPerMatch: number;
  luckAnalysis: string;
}

function soccerCompetitionCode(competitionId?: number): string | null {
  if (competitionId == null) return null;
  const map: Record<number, string> = {
    39: 'PL',
    140: 'PD',
    135: 'SA',
    78: 'BL1',
    61: 'FL1',
    2: 'CL',
    3: 'EL',
    40: 'ELC',
  };
  return map[competitionId] || null;
}

function resolveUnderstatLeagueKey(competitionId?: number, leagueName?: string | null): string | null {
  const fromCompetition = competitionId != null ? resolveLeagueByApiFootballId(competitionId) : null;
  if (fromCompetition) return fromCompetition.key;

  if (leagueName) {
    const fromName = resolveLeague(leagueName);
    if (fromName) return fromName.key;
  }

  return null;
}

async function buildSoccerLeagueProcessContext(
  teamName: string,
  competitionId?: number,
  leagueName?: string | null,
  latestFixtureDate?: string | null,
): Promise<{ data: SoccerLeagueProcessContext | null; limitation?: string }> {
  const understatLeagueKey = resolveUnderstatLeagueKey(competitionId, leagueName);
  if (!understatLeagueKey) {
    return {
      data: null,
      limitation: 'League-relative xG/xPTS context is currently available only for the five major Understat leagues.',
    };
  }

  try {
    const season = soccerSeasonFromDate(latestFixtureDate);
    const leagueTable = await fetchLeagueXG(understatLeagueKey, season);
    if ('error' in leagueTable) {
      return {
        data: null,
        limitation: `League-relative xG/xPTS context was unavailable for this request: ${leagueTable.error}`,
      };
    }

    const teams = Array.isArray(leagueTable.teams) ? leagueTable.teams as Array<Record<string, unknown>> : [];
    if (teams.length === 0) {
      return {
        data: null,
        limitation: 'League-relative xG/xPTS context was unavailable because the Understat league table was empty.',
      };
    }

    const matched = teams
      .map(entry => ({ entry, score: scoreTeamNameMatch(teamName, String(entry.team || '')) }))
      .sort((a, b) => b.score - a.score)[0];

    if (!matched || matched.score < 60) {
      return {
        data: null,
        limitation: `League-relative xG/xPTS context was unavailable because "${teamName}" could not be matched to the Understat league table.`,
      };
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
    const pts = Number(team.pts || 0);
    const xpts = Number(team.xPTS || 0);
    const deepCompletions = Number(team.deepCompletions || 0);
    const deepAllowed = Number(team.deepAllowed || 0);

    return {
      data: {
        league: String(leagueTable.league || leagueName || understatLeagueKey),
        season: String(leagueTable.season || season),
        team: String(team.team || teamName),
        xptsRank: Math.max(1, teamsByXpts.findIndex(entry => entry === team) + 1),
        tableRank: Math.max(1, teamsByPoints.findIndex(entry => entry === team) + 1),
        totalTeams: teams.length,
        matches,
        goalsPerMatch: round2(goals / matches),
        xgPerMatch: round2(xg / matches),
        goalsAllowedPerMatch: round2(goalsAgainst / matches),
        xgaPerMatch: round2(xga / matches),
        ptsPerMatch: round2(pts / matches),
        xptsPerMatch: round2(xpts / matches),
        xgDiffPerMatch: round2((xg - xga) / matches),
        ptsDiff: round1(pts - xpts),
        finishingDeltaPerMatch: round2((goals - xg) / matches),
        defensiveDeltaPerMatch: round2((xga - goalsAgainst) / matches),
        ppda: round2(Number(team.ppda || 0)),
        deepCompletionsPerMatch: round2(deepCompletions / matches),
        deepAllowedPerMatch: round2(deepAllowed / matches),
        luckAnalysis: String(team.luckAnalysis || ''),
      },
    };
  } catch {
    return {
      data: null,
      limitation: 'League-relative xG/xPTS context was unavailable because the Understat request failed.',
    };
  }
}

async function fetchEspnTeamIdentity(
  supabase: SupabaseClient,
  sportType: string,
  teamName: string,
): Promise<{ name: string; abbrev: string | null; logo: string | null; record: string | null }> {
  const { data } = await supabase
    .from('espn_games_cache')
    .select('home_team_name, home_team_abbrev, home_team_logo, home_team_record, away_team_name, away_team_abbrev, away_team_logo, away_team_record, game_date')
    .eq('sport_type', sportType)
    .or(`home_team_name.ilike.%${teamName}%,away_team_name.ilike.%${teamName}%`)
    .order('game_date', { ascending: false })
    .limit(25);

  if (!Array.isArray(data) || data.length === 0) {
    return { name: teamName, abbrev: null, logo: null, record: null };
  }

  const entries = data.flatMap(game => ([
    {
      name: String(game.home_team_name || ''),
      abbrev: game.home_team_abbrev ? String(game.home_team_abbrev) : null,
      logo: game.home_team_logo ? String(game.home_team_logo) : null,
      record: game.home_team_record ? String(game.home_team_record) : null,
    },
    {
      name: String(game.away_team_name || ''),
      abbrev: game.away_team_abbrev ? String(game.away_team_abbrev) : null,
      logo: game.away_team_logo ? String(game.away_team_logo) : null,
      record: game.away_team_record ? String(game.away_team_record) : null,
    },
  ]));

  const match = entries
    .map(entry => ({ entry, score: scoreTeamNameMatch(teamName, entry.name) }))
    .sort((a, b) => b.score - a.score)[0];

  return match && match.score >= 60
    ? match.entry
    : { name: teamName, abbrev: null, logo: null, record: null };
}

async function buildNBATeamDashboard(
  supabase: SupabaseClient,
  teamName: string,
): Promise<TeamDashboardResult | { error: string }> {
  const league = await getNBALeagueAdvancedStats(supabase);
  if ('error' in league) return league;

  const team = league.teams
    .map(entry => ({ entry, score: scoreTeamNameMatch(teamName, entry.team) }))
    .filter(entry => entry.score >= 60)
    .sort((a, b) => b.score - a.score)[0]?.entry;

  if (!team) return { error: `No NBA team dashboard data found for "${teamName}".` };

  const identity = await fetchEspnTeamIdentity(supabase, 'basketball_nba', team.team);
  const pythFitScore = normalizeInverse(Math.abs(team.pythagorean.luck), 5) ?? 50;
  const marginScore = normalizeCentered(team.marginPerGame, 0, 12) ?? 50;
  const visualizations: ChatVisualization[] = [
    {
      id: `nba-team-dashboard-${normalizeText(team.team).replace(/\s+/g, '-')}`,
      kind: 'radial_profile',
      title: 'NBA Team Dashboard',
      subtitle: 'Current-season profile from ratings, pace, margin, and record-quality signals',
      entity: {
        name: team.team,
        subtitle: identity.record || `${team.gamesPlayed} games`,
        meta: [`Net Rating ${team.netRating > 0 ? '+' : ''}${team.netRating}`, `${team.paceRank} pace`],
        badgeText: identity.abbrev || team.team.slice(0, 3).toUpperCase(),
        imageUrl: identity.logo || undefined,
      },
      metrics: [
        { label: 'Offense', value: team.rankings?.offensiveRating ?? null, color: '#c4a35a' },
        { label: 'Defense', value: team.rankings?.defensiveRating ?? null, color: '#4a7bd0' },
        { label: 'Net', value: team.rankings?.netRating ?? null, color: '#2f8f63' },
        { label: 'Pace', value: team.rankings?.pace ?? null, color: '#cb6d51' },
        { label: 'Margin', value: marginScore, color: '#8d6fd1' },
        { label: 'Pyth Fit', value: pythFitScore, color: '#4f9c9c' },
      ],
      maxValue: 100,
      valueFormat: 'percent_0',
      footer: 'Percentile wedges are league-relative; Margin and Pyth Fit are normalized dashboard scores.',
    },
    {
      id: `nba-team-scoring-${normalizeText(team.team).replace(/\s+/g, '-')}`,
      kind: 'bar',
      title: 'NBA Score Environment',
      subtitle: 'Per-game scoring and prevention profile',
      categories: ['PPG', 'Opp PPG', 'Pace'],
      series: [
        {
          name: identity.abbrev || team.team,
          color: '#c4a35a',
          values: [team.ppg, team.oppPpg, team.pace],
        },
      ],
      valueFormat: 'decimal_1',
    },
  ];

  if (team.fourFactors.available) {
    visualizations.push({
      id: `nba-team-four-factors-${normalizeText(team.team).replace(/\s+/g, '-')}`,
      kind: 'bar',
      title: 'NBA Four Factors Snapshot',
      subtitle: 'Current-season team profile from available box-score factors',
      categories: ['eFG%', 'TOV%', 'ORB%', 'FT Rate'],
      series: [
        {
          name: identity.abbrev || team.team,
          color: '#4a7bd0',
          values: [
            team.fourFactors.eFGPct,
            team.fourFactors.turnoverRate,
            team.fourFactors.orbPct,
            team.fourFactors.ftRate,
          ],
        },
      ],
      valueFormat: 'percent_0',
    });
  }

  return {
    sport: 'nba',
    team: team.team,
    summary: `${team.team} profile as a ${team.paceRank}-tempo team with a ${team.netRating > 0 ? 'positive' : 'negative'} ${round1(team.netRating)} net rating and ${team.pythagorean.luck > 0 ? 'some overperformance' : team.pythagorean.luck < 0 ? 'some underperformance' : 'little record distortion'} versus Pythagorean expectation.`,
    keySignals: [
      `Offensive rating ${team.offensiveRating}, defensive rating ${team.defensiveRating}, net rating ${team.netRating}.`,
      `They score ${team.ppg} and allow ${team.oppPpg} per game for a ${team.marginPerGame > 0 ? '+' : ''}${team.marginPerGame} margin.`,
      `Pythagorean expected wins ${team.pythagorean.expectedWins} versus ${team.pythagorean.actualWins} actual means luck is ${team.pythagorean.luck > 0 ? '+' : ''}${team.pythagorean.luck}.`,
    ],
    visualizations,
    limitations: team.fourFactors.available ? [] : ['Four Factors were unavailable from the current player cache, so the dashboard falls back to rating and scoring structure only.'],
    context: {
      gamesPlayed: team.gamesPlayed,
      offensiveRating: team.offensiveRating,
      defensiveRating: team.defensiveRating,
      netRating: team.netRating,
      pace: team.pace,
      pythagorean: team.pythagorean,
      fourFactors: team.fourFactors,
      rankings: team.rankings,
    },
  };
}

async function buildMLBTeamDashboard(
  supabase: SupabaseClient,
  teamName: string,
): Promise<TeamDashboardResult | { error: string }> {
  const stats = await getMLBAdvancedStats(supabase, teamName);
  if ('error' in stats) return stats;

  const identity = await fetchEspnTeamIdentity(supabase, 'baseball', stats.team);
  const visualizations: ChatVisualization[] = [
    {
      id: `mlb-team-dashboard-${normalizeText(stats.team).replace(/\s+/g, '-')}`,
      kind: 'radial_profile',
      title: 'MLB Team Dashboard',
      subtitle: 'Run environment, consistency, and close-game profile',
      entity: {
        name: stats.team,
        subtitle: identity.record || `${stats.gamesPlayed} games`,
        meta: [`Run diff ${stats.runDifferential > 0 ? '+' : ''}${stats.runDifferential}`, `${stats.oneRunGames.record} in 1-run games`],
        badgeText: identity.abbrev || stats.team.slice(0, 3).toUpperCase(),
        imageUrl: identity.logo || undefined,
      },
      metrics: [
        { label: 'Scoring', value: normalizeScale(stats.runsPerGame, 6.5), color: '#c4a35a' },
        { label: 'Prevention', value: normalizeInverse(stats.runsAllowedPerGame, 7.5), color: '#4a7bd0' },
        { label: '5+ Runs', value: stats.runDistribution.fivePlusRunsPct, color: '#2f8f63' },
        { label: 'Shutout Avoid', value: round1(100 - stats.runDistribution.shutoutPct), color: '#cb6d51' },
        { label: 'Home Win%', value: stats.homeSplits.winPct, color: '#8d6fd1' },
        { label: '1-Run Win%', value: stats.oneRunGames.winPct, color: '#4f9c9c' },
      ],
      maxValue: 100,
      valueFormat: 'percent_0',
      footer: 'Scoring and prevention wedges are normalized dashboard scores; the others are direct rates.',
    },
    {
      id: `mlb-team-runs-${normalizeText(stats.team).replace(/\s+/g, '-')}`,
      kind: 'bar',
      title: 'MLB Run Environment',
      subtitle: 'Core offensive and defensive output',
      categories: ['R/G', 'RA/G'],
      series: [
        {
          name: identity.abbrev || stats.team,
          color: '#c4a35a',
          values: [stats.runsPerGame, stats.runsAllowedPerGame],
        },
      ],
      valueFormat: 'decimal_2',
    },
    {
      id: `mlb-team-splits-${normalizeText(stats.team).replace(/\s+/g, '-')}`,
      kind: 'bar',
      title: 'Home vs Away Run Splits',
      subtitle: 'Run scoring and prevention by venue',
      categories: ['R/G', 'RA/G'],
      series: [
        { name: 'Home', color: '#c4a35a', values: [stats.homeSplits.rpg, stats.homeSplits.rapg] },
        { name: 'Away', color: '#4a7bd0', values: [stats.awaySplits.rpg, stats.awaySplits.rapg] },
      ],
      valueFormat: 'decimal_2',
    },
    {
      id: `mlb-team-close-games-${normalizeText(stats.team).replace(/\s+/g, '-')}`,
      kind: 'pie',
      title: 'One-Run Game Share',
      subtitle: 'Close-game outcomes this season',
      slices: [
        { label: 'Wins', value: stats.oneRunGames.wins, color: '#2f8f63' },
        { label: 'Losses', value: stats.oneRunGames.losses, color: '#cb6d51' },
      ],
      valueFormat: 'integer',
    },
  ];

  return {
    sport: 'mlb',
    team: stats.team,
    summary: `${stats.team} are scoring ${stats.runsPerGame} runs per game, allowing ${stats.runsAllowedPerGame}, and carrying a ${stats.runDiffPerGame > 0 ? '+' : ''}${stats.runDiffPerGame} run differential per game with ${stats.pythagorean.luckRating} record luck.`,
    keySignals: [
      `Pythagorean expected wins ${stats.pythagorean.expectedWins} versus ${stats.pythagorean.actualWins} actual puts luck at ${stats.pythagorean.luck > 0 ? '+' : ''}${stats.pythagorean.luck}.`,
      `In one-run games they are ${stats.oneRunGames.record} with a ${stats.oneRunGames.winPct}% win rate.`,
      `They score 5+ runs in ${stats.runDistribution.fivePlusRunsPct}% of games and get shut out in ${stats.runDistribution.shutoutPct}% of games.`,
    ],
    visualizations,
    limitations: [],
    context: {
      gamesPlayed: stats.gamesPlayed,
      runDifferential: stats.runDifferential,
      runDiffPerGame: stats.runDiffPerGame,
      pythagorean: stats.pythagorean,
      oneRunGames: stats.oneRunGames,
      runDistribution: stats.runDistribution,
      homeSplits: stats.homeSplits,
      awaySplits: stats.awaySplits,
    },
  };
}

async function resolveSoccerTeam(
  supabase: SupabaseClient,
  teamQuery: string,
  competitionId?: number,
  explicitTeamId?: number,
): Promise<{ teamId: number | string; teamName: string; league: string | null } | null> {
  const competitionCode = soccerCompetitionCode(competitionId);

  if (explicitTeamId != null) {
    let q = supabase
      .from('fixtures_cache')
      .select('league_name, league_code, home_team_id, home_team_name, away_team_id, away_team_name, match_date')
      .or(`home_team_id.eq.${explicitTeamId},away_team_id.eq.${explicitTeamId}`)
      .order('match_date', { ascending: false })
      .limit(25);
    if (competitionCode) q = q.eq('league_code', competitionCode);

    const { data } = await q;
    if (!Array.isArray(data) || data.length === 0) return null;
    const sample = data[0];
    const isHome = String(sample.home_team_id ?? '') === String(explicitTeamId);
    return {
      teamId: explicitTeamId,
      teamName: isHome ? String(sample.home_team_name || teamQuery) : String(sample.away_team_name || teamQuery),
      league: sample.league_name || sample.league_code || null,
    };
  }

  let q = supabase
    .from('fixtures_cache')
    .select('league_name, league_code, home_team_id, home_team_name, away_team_id, away_team_name, match_date')
    .or(`home_team_name.ilike.%${teamQuery}%,away_team_name.ilike.%${teamQuery}%`)
    .order('match_date', { ascending: false })
    .limit(100);
  if (competitionCode) q = q.eq('league_code', competitionCode);

  const { data } = await q;
  if (!Array.isArray(data) || data.length === 0) return null;

  const candidates = new Map<string, { teamId: number | string; teamName: string; league: string | null; bestScore: number; seen: number; latest: string }>();

  for (const fixture of data) {
    const entries = [
      {
        teamId: fixture.home_team_id,
        teamName: fixture.home_team_name,
        league: fixture.league_name || fixture.league_code || null,
      },
      {
        teamId: fixture.away_team_id,
        teamName: fixture.away_team_name,
        league: fixture.league_name || fixture.league_code || null,
      },
    ];

    for (const entry of entries) {
      const score = scoreTeamNameMatch(teamQuery, String(entry.teamName || ''));
      if (score < 60) continue;
      const key = String(entry.teamId ?? entry.teamName);
      const current = candidates.get(key);
      const latest = String(fixture.match_date || '');
      candidates.set(key, {
        teamId: entry.teamId,
        teamName: String(entry.teamName || teamQuery),
        league: entry.league,
        bestScore: current ? Math.max(current.bestScore, score) : score,
        seen: (current?.seen || 0) + 1,
        latest: current && current.latest > latest ? current.latest : latest,
      });
    }
  }

  return Array.from(candidates.values())
    .sort((a, b) => {
      if (b.bestScore !== a.bestScore) return b.bestScore - a.bestScore;
      if (b.seen !== a.seen) return b.seen - a.seen;
      return b.latest.localeCompare(a.latest);
    })[0] || null;
}

async function buildSoccerTeamDashboard(
  supabase: SupabaseClient,
  teamName: string,
  competitionId?: number,
  sampleSize = 6,
  explicitTeamId?: number,
): Promise<TeamDashboardResult | { error: string }> {
  const resolved = await resolveSoccerTeam(supabase, teamName, competitionId, explicitTeamId);
  if (!resolved) return { error: `No soccer team dashboard data found for "${teamName}".` };
  const competitionCode = soccerCompetitionCode(competitionId);

  let q = supabase
    .from('fixtures_cache')
    .select('*')
    .or(`home_team_id.eq.${resolved.teamId},away_team_id.eq.${resolved.teamId}`)
    .order('match_date', { ascending: false })
    .limit(Math.max(24, sampleSize * 6));
  if (competitionCode) q = q.eq('league_code', competitionCode);

  const { data, error } = await q;
  if (error) return { error: error.message };

  const normalizedFixtures = (data || [])
    .map((fixture: Record<string, unknown>) => {
      const details = fixture.match_details && typeof fixture.match_details === 'object'
        ? fixture.match_details as any
        : null;

      return {
        ...details,
        id: fixture.id,
        fixture_id: fixture.api_id ?? fixture.id,
        fixture_date: fixture.match_date ?? details?.date ?? null,
        kickoff: fixture.kickoff ?? details?.kickoff ?? null,
        status: fixture.status ?? details?.status ?? null,
        league_name: fixture.league_name ?? details?.league_name ?? null,
        league_code: fixture.league_code ?? details?.league_code ?? null,
        home_team_id: fixture.home_team_id ?? details?.home_team_id ?? null,
        home_team_name: fixture.home_team_name ?? details?.home_team_name ?? details?.home?.name ?? null,
        away_team_id: fixture.away_team_id ?? details?.away_team_id ?? null,
        away_team_name: fixture.away_team_name ?? details?.away_team_name ?? details?.away?.name ?? null,
        statistics: details?.stats ?? details?.statistics ?? null,
        events: details?.events ?? null,
        lineups: details?.lineups ?? null,
        home_score: fixture.home_score ?? details?.goals?.home ?? null,
        away_score: fixture.away_score ?? details?.goals?.away ?? null,
      };
    })
    .filter((fixture: Record<string, unknown>) => fixture.statistics || fixture.events || fixture.lineups);

  if (normalizedFixtures.length === 0) {
    return { error: `No recent soccer fixtures with match-detail stats were available for "${resolved.teamName}".` };
  }

  const report = analyzeSoccerTeamStyle(normalizedFixtures, resolved.teamId, sampleSize);
  if ('error' in report) return report;

  const latestFixtureDate = normalizedFixtures.find(
    (fixture: Record<string, unknown>) => typeof fixture.fixture_date === 'string',
  )?.fixture_date as string | undefined;
  const processResult = await buildSoccerLeagueProcessContext(
    report.team,
    competitionId,
    report.league || resolved.league,
    latestFixtureDate,
  );
  const leagueProcess = processResult.data;
  const limitations = [
    ...report.limitations,
    ...(processResult.limitation ? [processResult.limitation] : []),
  ];
  const visualizations = buildSoccerDashboardVisualizations(report, leagueProcess);
  const styleCoverageCount = [
    report.averages.possessionPct,
    report.averages.completionPct,
    report.averages.longBallSharePct,
    report.averages.crossesPer100Passes,
    report.averages.xg,
    report.averages.shots,
  ].filter(value => hasFiniteNumber(value)).length;
  const hasMeaningfulStyleSample = report.matchesAnalyzed >= 2 && styleCoverageCount >= 3;
  const styleSignals = [
    ...(hasFiniteNumber(report.averages.possessionPct) || hasFiniteNumber(report.averages.completionPct)
      ? [`${report.team} average ${formatNullableNumber(report.averages.possessionPct, 1, '%')} possession with ${formatNullableNumber(report.averages.completionPct, 1, '%')} completion across the sample.`]
      : []),
    ...(hasFiniteNumber(report.averages.longBallSharePct) || hasFiniteNumber(report.averages.crossesPer100Passes)
      ? [`Their directness rate is ${formatNullableNumber(report.averages.longBallSharePct, 1, '%')} long-ball share with ${formatNullableNumber(report.averages.crossesPer100Passes, 1)} crosses per 100 passes.`]
      : []),
    ...(hasFiniteNumber(report.averages.xg) || hasFiniteNumber(report.averages.shots)
      ? [`They create about ${formatNullableNumber(report.averages.xg, 2)} xG from ${formatNullableNumber(report.averages.shots, 1)} shots per match in this recent window.`]
      : []),
  ];
  const summary = hasMeaningfulStyleSample
    ? (leagueProcess
      ? `${report.overall.summary} In ${leagueProcess.league} process terms, they sit ${ordinal(leagueProcess.xptsRank)} by xPTS with ${formatSignedNumber(leagueProcess.xgDiffPerMatch, 2)} xG difference per match and ${leagueProcess.ptsDiff > 0.75 ? `${formatSignedNumber(leagueProcess.ptsDiff, 1)} points above xPTS.` : leagueProcess.ptsDiff < -0.75 ? `${formatSignedNumber(leagueProcess.ptsDiff, 1)} points below xPTS.` : 'results roughly in line with xPTS.'}`
      : report.overall.summary)
    : (leagueProcess
      ? `${report.team} recent style data is thin in the current cache, so this dashboard leans on league-level process. In ${leagueProcess.league} they rank ${ordinal(leagueProcess.xptsRank)} by xPTS with ${formatSignedNumber(leagueProcess.xgDiffPerMatch, 2)} xG difference per match and ${leagueProcess.ptsDiff > 0.75 ? `${formatSignedNumber(leagueProcess.ptsDiff, 1)} points above xPTS.` : leagueProcess.ptsDiff < -0.75 ? `${formatSignedNumber(leagueProcess.ptsDiff, 1)} points below xPTS.` : 'results roughly in line with xPTS.'}`
      : `${report.team} recent style data is thin in the current cache, so this dashboard is a partial read until more match-detail stats land.`);
  const keySignals = [
    ...(!hasMeaningfulStyleSample ? [`Recent style cache coverage is thin: ${soccerMatchLabel(report.matchesAnalyzed)} had usable match-detail stats.`] : []),
    ...styleSignals,
    ...(leagueProcess ? [
      `${ordinal(leagueProcess.xptsRank)} in ${leagueProcess.league} by xPTS versus ${ordinal(leagueProcess.tableRank)} by actual points, with ${formatNullableNumber(leagueProcess.xgPerMatch, 2)} xG and ${formatNullableNumber(leagueProcess.xgaPerMatch, 2)} xGA per match.`,
      `${leagueProcess.luckAnalysis} The current gap is ${formatSignedNumber(leagueProcess.ptsDiff, 1)} points versus xPTS, with PPDA ${formatNullableNumber(leagueProcess.ppda, 1)} and ${formatNullableNumber(leagueProcess.deepCompletionsPerMatch, 1)} deep completions per match.`,
    ] : []),
  ];

  return {
    sport: 'soccer',
    team: report.team,
    summary,
    keySignals,
    visualizations,
    limitations,
    context: {
      teamId: report.teamId,
      league: report.league,
      matchesAnalyzed: report.matchesAnalyzed,
      averages: report.averages,
      overall: report.overall,
      recentMatches: report.recentMatches,
      leagueProcess,
    },
  };
}

function buildSoccerDashboardVisualizations(
  report: SoccerTeamStyleReport,
  leagueProcess?: SoccerLeagueProcessContext | null,
): ChatVisualization[] {
  const slug = normalizeText(report.team).replace(/\s+/g, '-');
  const recent = [...report.recentMatches].slice(0, 6).reverse();
  const styleRadialMetrics = [
    report.averages.possessionPct,
    normalizeScale(report.averages.totalPasses, 700),
    normalizeScale(report.averages.longBallSharePct, 25),
    normalizeScale(report.averages.crossesPer100Passes, 10),
    normalizeScale(report.averages.shots, 20),
    normalizeScale(report.averages.xgPerShot, 0.2),
    report.averages.shotsInsideBoxSharePct,
    normalizeScale(report.averages.corners, 8),
  ];
  const visualizations: ChatVisualization[] = [
    ...(hasAnyFiniteValue(styleRadialMetrics) ? [{
      id: `soccer-team-dashboard-${slug}`,
      kind: 'radial_profile',
      title: 'Soccer Team Dashboard',
      subtitle: 'Recent style identity from circulation, directness, service, and chance creation',
      entity: {
        name: report.team,
        subtitle: report.sampleWindow,
        meta: [report.league || 'Recent fixtures', `${report.matchesAnalyzed} matches analyzed`],
        badgeText: report.team.slice(0, 3).toUpperCase(),
      },
      metrics: [
        { label: 'Possession', value: report.averages.possessionPct, color: '#c4a35a' },
        { label: 'Pass Volume', value: normalizeScale(report.averages.totalPasses, 700), color: '#4a7bd0' },
        { label: 'Directness', value: normalizeScale(report.averages.longBallSharePct, 25), color: '#2f8f63' },
        { label: 'Wide Service', value: normalizeScale(report.averages.crossesPer100Passes, 10), color: '#cb6d51' },
        { label: 'Shots', value: normalizeScale(report.averages.shots, 20), color: '#8d6fd1' },
        { label: 'xG/Shot', value: normalizeScale(report.averages.xgPerShot, 0.2), color: '#4f9c9c' },
        { label: 'Box Access', value: report.averages.shotsInsideBoxSharePct, color: '#b97b30' },
        { label: 'Corners', value: normalizeScale(report.averages.corners, 8), color: '#5c7f94' },
      ],
      maxValue: 100,
      valueFormat: 'percent_0',
      footer: 'Pass volume, directness, service, shots, xG/shot, and corners are normalized style intensities from recent matches.',
    } satisfies ChatVisualization] : []),
    ...(leagueProcess ? [{
      id: `soccer-team-process-${slug}`,
      kind: 'radial_profile',
      title: 'Soccer Moneyball Profile',
      subtitle: `${leagueProcess.league} ${formatSoccerSeasonLabel(leagueProcess.season)} expected-goal and regression context`,
      entity: {
        name: report.team,
        subtitle: `${ordinal(leagueProcess.xptsRank)} xPTS rank, ${ordinal(leagueProcess.tableRank)} table rank`,
        meta: [formatSignedNumber(leagueProcess.xgDiffPerMatch, 2) + ' xG diff/match', formatSignedNumber(leagueProcess.ptsDiff, 1) + ' pts vs xPTS'],
        badgeText: report.team.slice(0, 3).toUpperCase(),
      },
      metrics: [
        { label: 'xG For', value: normalizeScale(leagueProcess.xgPerMatch, 2.5), color: '#c4a35a' },
        { label: 'xGA', value: normalizeInverse(leagueProcess.xgaPerMatch, 2.5), color: '#4a7bd0' },
        { label: 'xG Diff', value: normalizeCentered(leagueProcess.xgDiffPerMatch, 0, 1.5), color: '#2f8f63' },
        { label: 'Results Fit', value: normalizeInverse(Math.abs(leagueProcess.ptsDiff), 8), color: '#cb6d51' },
        { label: 'Pressing', value: normalizeInverse(leagueProcess.ppda, 18), color: '#8d6fd1' },
        { label: 'Territory', value: normalizeScale(leagueProcess.deepCompletionsPerMatch, 20), color: '#4f9c9c' },
        { label: 'xPTS Rank', value: normalizeRank(leagueProcess.xptsRank, leagueProcess.totalTeams), color: '#b97b30' },
      ],
      maxValue: 100,
      valueFormat: 'percent_0',
      footer: 'Higher is better throughout. xGA, PPDA, results fit, and xPTS rank are inverted or normalized for dashboard readability.',
    } satisfies ChatVisualization] : []),
    ...(hasAnyFiniteValue([
      report.averages.possessionPct,
      report.averages.completionPct,
      report.averages.longBallSharePct,
      report.averages.shotsInsideBoxSharePct,
    ]) ? [{
      id: `soccer-team-signals-${slug}`,
      kind: 'bar',
      title: 'Soccer Style Signals',
      subtitle: 'Average recent possession, control, and final-third access',
      categories: ['Poss%', 'Comp%', 'Long Ball%', 'Box Shot%'],
      series: [
        {
          name: report.team,
          color: '#c4a35a',
          values: [
            report.averages.possessionPct,
            report.averages.completionPct,
            report.averages.longBallSharePct,
            report.averages.shotsInsideBoxSharePct,
          ],
        },
      ],
      valueFormat: 'percent_0',
    } satisfies ChatVisualization] : []),
    ...(hasAnyFiniteValue([
      report.averages.shots,
      report.averages.shotsOnTarget,
      report.averages.keyPasses,
      report.averages.xg,
      report.averages.corners,
    ]) ? [{
      id: `soccer-team-creation-${slug}`,
      kind: 'bar',
      title: 'Soccer Chance Creation Volume',
      subtitle: 'Recent match-window attacking volume',
      categories: ['Shots', 'On Target', 'Key Passes', 'xG', 'Corners'],
      series: [
        {
          name: report.team,
          color: '#4a7bd0',
          values: [
            report.averages.shots,
            report.averages.shotsOnTarget,
            report.averages.keyPasses,
            report.averages.xg,
            report.averages.corners,
          ],
        },
      ],
      valueFormat: 'decimal_1',
    } satisfies ChatVisualization] : []),
    ...(leagueProcess ? [{
      id: `soccer-team-process-bars-${slug}`,
      kind: 'bar',
      title: 'Soccer Process vs Results',
      subtitle: 'Per-match actual output versus expected process; lower defense values are better',
      categories: ['Attack', 'Defense', 'Points'],
      series: [
        {
          name: 'Actual',
          color: '#c4a35a',
          values: [
            leagueProcess.goalsPerMatch,
            leagueProcess.goalsAllowedPerMatch,
            leagueProcess.ptsPerMatch,
          ],
        },
        {
          name: 'Expected',
          color: '#4a7bd0',
          values: [
            leagueProcess.xgPerMatch,
            leagueProcess.xgaPerMatch,
            leagueProcess.xptsPerMatch,
          ],
        },
      ],
      valueFormat: 'decimal_2',
    } satisfies ChatVisualization] : []),
    ...(recent.length > 0 && hasAnyFiniteValue(recent.map(match => match.xg)) ? [{
      id: `soccer-team-recent-xg-${slug}`,
      kind: 'bar',
      title: 'Recent Match xG',
      subtitle: 'Most recent completed matches in the analyzed sample',
      categories: recent.map(match => match.opponent),
      series: [
        {
          name: report.team,
          color: '#2f8f63',
          values: recent.map(match => match.xg),
        },
      ],
      valueFormat: 'decimal_1',
    } satisfies ChatVisualization] : []),
  ];

  return visualizations;
}

export async function getTeamDashboard(
  supabase: SupabaseClient,
  args: { sport: string; team: string; team_id?: number; competition_id?: number; sample_size?: number },
): Promise<TeamDashboardResult | { error: string }> {
  const sport = String(args.sport || '').toLowerCase();

  switch (sport) {
    case 'nba':
      return buildNBATeamDashboard(supabase, args.team);
    case 'mlb':
      return buildMLBTeamDashboard(supabase, args.team);
    case 'soccer':
      return buildSoccerTeamDashboard(
        supabase,
        args.team,
        args.competition_id != null ? Number(args.competition_id) : undefined,
        args.sample_size != null ? Number(args.sample_size) : undefined,
        args.team_id != null ? Number(args.team_id) : undefined,
      );
    default:
      return { error: `Team dashboard is currently available for nba, mlb, and soccer. Received: ${args.sport}` };
  }
}
