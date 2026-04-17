// Soccer fixture helpers for live fixtures_cache rows.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type JsonLike = any;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SupabaseClient = any;

const SOCCER_COMPETITION_CODE_MAP: Record<number, string> = {
  39: 'PL',
  140: 'PD',
  135: 'SA',
  78: 'BL1',
  61: 'FL1',
  2: 'CL',
  3: 'EL',
  40: 'ELC',
};

const SOCCER_COMPETITION_ID_MAP: Record<string, number> = Object.fromEntries(
  Object.entries(SOCCER_COMPETITION_CODE_MAP).map(([id, code]) => [code, Number(id)]),
);

function safeParseJson<T>(value: JsonLike): T | null {
  if (value == null) return null;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as T;
    } catch {
      return null;
    }
  }
  return value as T;
}

export function soccerCompetitionCode(competitionId?: number | string | null): string | null {
  const numeric = Number(competitionId);
  if (!Number.isFinite(numeric)) return null;
  return SOCCER_COMPETITION_CODE_MAP[numeric] || null;
}

export function soccerCompetitionIdFromCode(leagueCode?: string | null): number | null {
  if (!leagueCode) return null;
  return SOCCER_COMPETITION_ID_MAP[String(leagueCode).trim().toUpperCase()] || null;
}

export function normalizeSoccerText(value: string | null | undefined): string {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function scoreSoccerTeamNameMatch(query: string, candidate: string): number {
  const q = normalizeSoccerText(query);
  const c = normalizeSoccerText(candidate);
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

export function isCompletedSoccerStatus(status: unknown): boolean {
  const normalized = String(status || '').trim().toUpperCase();
  return ['FT', 'AET', 'PEN', 'FINAL'].includes(normalized);
}

export function normalizeSoccerFixtureRecord(fixture: JsonLike): JsonLike {
  const parsedDetails = safeParseJson<JsonLike>(fixture?.match_details);
  const details = parsedDetails && typeof parsedDetails === 'object'
    ? parsedDetails
    : null;

  const rawLeagueId = fixture?.league_id ?? details?.league_id ?? details?.league?.id ?? null;
  const rawLeagueCode = fixture?.league_code ?? details?.league_code ?? details?.league?.code ?? null;
  const rawStatus = fixture?.status
    ?? details?.status?.short
    ?? details?.status
    ?? details?.fixture?.status?.short
    ?? details?.fixture?.status
    ?? null;

  return {
    ...fixture,
    ...details,
    id: fixture?.id ?? details?.id ?? details?.fixture?.id ?? null,
    fixture_id: fixture?.api_id ?? fixture?.fixture_id ?? fixture?.id ?? details?.fixture?.id ?? details?.id ?? null,
    fixture_date: fixture?.match_date ?? fixture?.fixture_date ?? details?.date ?? details?.fixture?.date ?? null,
    match_date: fixture?.match_date ?? fixture?.fixture_date ?? details?.date ?? details?.fixture?.date ?? null,
    kickoff: fixture?.kickoff ?? details?.kickoff ?? details?.fixture?.date ?? null,
    status: rawStatus,
    fixture_status: rawStatus,
    league_id: rawLeagueId ?? soccerCompetitionIdFromCode(rawLeagueCode),
    league_name: fixture?.league_name ?? details?.league_name ?? details?.league?.name ?? null,
    league_code: rawLeagueCode ?? soccerCompetitionCode(rawLeagueId),
    home_team_id: fixture?.home_team_id ?? details?.home_team_id ?? details?.teams?.home?.id ?? details?.home?.id ?? null,
    home_team_name: fixture?.home_team_name ?? details?.home_team_name ?? details?.teams?.home?.name ?? details?.home?.name ?? null,
    away_team_id: fixture?.away_team_id ?? details?.away_team_id ?? details?.teams?.away?.id ?? details?.away?.id ?? null,
    away_team_name: fixture?.away_team_name ?? details?.away_team_name ?? details?.teams?.away?.name ?? details?.away?.name ?? null,
    statistics: details?.stats ?? details?.statistics ?? fixture?.statistics ?? null,
    events: details?.events ?? fixture?.events ?? null,
    lineups: details?.lineups ?? fixture?.lineups ?? null,
    home_score: fixture?.home_score ?? details?.goals?.home ?? details?.score?.fulltime?.home ?? null,
    away_score: fixture?.away_score ?? details?.goals?.away ?? details?.score?.fulltime?.away ?? null,
    match_details: fixture?.match_details ?? details ?? null,
  };
}

export function normalizeSoccerFixtureRecords(fixtures: JsonLike[]): JsonLike[] {
  return (fixtures || []).map(normalizeSoccerFixtureRecord);
}

export async function resolveSoccerTeamFixtureIdentity(
  supabase: SupabaseClient,
  teamQuery: string,
  competitionId?: number,
  explicitTeamId?: number,
): Promise<{ teamId: number | string; teamName: string; league: string | null; leagueCode: string | null; latestDate: string | null } | null> {
  const competitionCode = soccerCompetitionCode(competitionId);

  if (explicitTeamId != null) {
    let query = supabase
      .from('fixtures_cache')
      .select('league_name, league_code, home_team_id, home_team_name, away_team_id, away_team_name, match_date')
      .or(`home_team_id.eq.${explicitTeamId},away_team_id.eq.${explicitTeamId}`)
      .order('match_date', { ascending: false })
      .limit(25);
    if (competitionCode) query = query.eq('league_code', competitionCode);

    const { data } = await query;
    if (!Array.isArray(data) || data.length === 0) return null;
    const sample = data[0];
    const isHome = String(sample.home_team_id ?? '') === String(explicitTeamId);
    return {
      teamId: explicitTeamId,
      teamName: isHome ? String(sample.home_team_name || teamQuery) : String(sample.away_team_name || teamQuery),
      league: sample.league_name || sample.league_code || null,
      leagueCode: sample.league_code || null,
      latestDate: sample.match_date || null,
    };
  }

  let query = supabase
    .from('fixtures_cache')
    .select('league_name, league_code, home_team_id, home_team_name, away_team_id, away_team_name, match_date')
    .or(`home_team_name.ilike.%${teamQuery}%,away_team_name.ilike.%${teamQuery}%`)
    .order('match_date', { ascending: false })
    .limit(100);
  if (competitionCode) query = query.eq('league_code', competitionCode);

  const { data } = await query;
  if (!Array.isArray(data) || data.length === 0) return null;

  const candidates = new Map<string, { teamId: number | string; teamName: string; league: string | null; leagueCode: string | null; bestScore: number; seen: number; latestDate: string | null }>();

  for (const fixture of data) {
    const entries = [
      {
        teamId: fixture.home_team_id,
        teamName: fixture.home_team_name,
        league: fixture.league_name || fixture.league_code || null,
        leagueCode: fixture.league_code || null,
      },
      {
        teamId: fixture.away_team_id,
        teamName: fixture.away_team_name,
        league: fixture.league_name || fixture.league_code || null,
        leagueCode: fixture.league_code || null,
      },
    ];

    for (const entry of entries) {
      const score = scoreSoccerTeamNameMatch(teamQuery, String(entry.teamName || ''));
      if (score < 60) continue;
      const key = String(entry.teamId ?? entry.teamName);
      const current = candidates.get(key);
      const latestDate = fixture.match_date || null;
      candidates.set(key, {
        teamId: entry.teamId,
        teamName: String(entry.teamName || teamQuery),
        league: entry.league,
        leagueCode: entry.leagueCode,
        bestScore: current ? Math.max(current.bestScore, score) : score,
        seen: (current?.seen || 0) + 1,
        latestDate: current?.latestDate && latestDate && current.latestDate > latestDate ? current.latestDate : latestDate,
      });
    }
  }

  const best = Array.from(candidates.values())
    .sort((a, b) => {
      if (b.bestScore !== a.bestScore) return b.bestScore - a.bestScore;
      if (b.seen !== a.seen) return b.seen - a.seen;
      return String(b.latestDate || '').localeCompare(String(a.latestDate || ''));
    })[0];

  if (!best) return null;

  return {
    teamId: best.teamId,
    teamName: best.teamName,
    league: best.league,
    leagueCode: best.leagueCode,
    latestDate: best.latestDate,
  };
}
