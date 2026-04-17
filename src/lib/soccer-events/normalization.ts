import type { NormalizedSoccerEvent, SoccerEventType } from './types';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type JsonLike = any;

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

export function safeArray(value: JsonLike): JsonLike[] {
  const parsed = safeParseJson<JsonLike[]>(value);
  return Array.isArray(parsed) ? parsed : [];
}

export function asNumber(value: JsonLike): number | null {
  if (value == null || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') {
    const cleaned = value.replace(/%/g, '').trim();
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function normalizeCoordinate(value: number | null): number | null {
  if (value == null) return null;
  if (value <= 1) return Math.round(value * 1000) / 10;
  if (value <= 100) return Math.round(value * 10) / 10;
  if (value <= 120) return Math.round((value / 120) * 1000) / 10;
  return null;
}

function pickCoordinate(source: JsonLike, keys: string[]): number | null {
  for (const key of keys) {
    const value = asNumber(source?.[key]);
    if (value != null) return normalizeCoordinate(value);
  }
  return null;
}

function getEndLocationArray(value: JsonLike): [number | null, number | null] {
  const arr = safeParseJson<JsonLike[]>(value);
  if (!Array.isArray(arr) || arr.length < 2) return [null, null];
  return [normalizeCoordinate(asNumber(arr[0])), normalizeCoordinate(asNumber(arr[1]))];
}

function normalizeEventType(event: JsonLike): SoccerEventType {
  const raw = String(event?.type || event?.event_type || event?.action || '').toLowerCase().trim();
  if (!raw) return 'unknown';
  if (raw.includes('pass')) return 'pass';
  if (raw.includes('carry')) return 'carry';
  if (raw.includes('shot')) return 'shot';
  if (raw.includes('dribble')) return 'dribble';
  if (raw.includes('subst')) return 'substitution';
  if (raw.includes('foul')) return 'foul';
  if (raw.includes('duel')) return 'duel';
  if (raw.includes('clearance')) return 'clearance';
  if (raw.includes('interception')) return 'interception';
  if (raw.includes('tackle')) return 'tackle';
  return 'unknown';
}

function getEventCoordinates(event: JsonLike): { startX: number | null; startY: number | null; endX: number | null; endY: number | null } {
  const startX = pickCoordinate(event, ['x', 'start_x']);
  const startY = pickCoordinate(event, ['y', 'start_y']);

  const eventCoords = event?.coordinates || event?.location || event?.position || {};
  const nestedStartX = startX ?? pickCoordinate(eventCoords, ['x', 'startX']);
  const nestedStartY = startY ?? pickCoordinate(eventCoords, ['y', 'startY']);

  const passObj = event?.pass || event?.pass_data || {};
  const nestedEndCoords = passObj?.end_location || passObj?.endLocation || event?.end_location;
  const [arrayEndX, arrayEndY] = getEndLocationArray(nestedEndCoords);

  const endX = pickCoordinate(event, ['end_x', 'endX'])
    ?? pickCoordinate(eventCoords, ['end_x', 'endX'])
    ?? pickCoordinate(passObj, ['end_x', 'endX'])
    ?? arrayEndX;

  const endY = pickCoordinate(event, ['end_y', 'endY'])
    ?? pickCoordinate(eventCoords, ['end_y', 'endY'])
    ?? pickCoordinate(passObj, ['end_y', 'endY'])
    ?? arrayEndY;

  return {
    startX: nestedStartX,
    startY: nestedStartY,
    endX,
    endY,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function normalizeFixtureEvents(fixture: any): NormalizedSoccerEvent[] {
  const events = safeArray(fixture?.events);
  const fixtureId = fixture?.id ?? fixture?.fixture_id ?? 'unknown';
  const fixtureDate = fixture?.fixture_date || fixture?.game_date || fixture?.kickoff || null;
  const competitionId = fixture?.league_id ?? fixture?.league_code ?? null;
  const competitionName = fixture?.league_name || fixture?.league?.name || null;
  const homeTeamId = fixture?.home_team_id ?? fixture?.teams?.home?.id ?? null;
  const awayTeamId = fixture?.away_team_id ?? fixture?.teams?.away?.id ?? null;
  const homeTeamName = fixture?.home_team_name || fixture?.teams?.home?.name || null;
  const awayTeamName = fixture?.away_team_name || fixture?.teams?.away?.name || null;

  return events.map(event => {
    const teamId = event?.team?.id ?? event?.team_id ?? null;
    const teamName = event?.team?.name ?? event?.team_name ?? null;
    const isHomeTeam = teamId != null
      ? String(teamId) === String(homeTeamId)
      : teamName != null && homeTeamName != null
        ? String(teamName).toLowerCase() === String(homeTeamName).toLowerCase()
        : false;
    const { startX, startY, endX, endY } = getEventCoordinates(event);

    return {
      fixtureId,
      fixtureDate,
      competitionId,
      competitionName,
      teamId,
      teamName,
      opponentTeamId: isHomeTeam ? awayTeamId : homeTeamId,
      opponentTeamName: isHomeTeam ? awayTeamName : homeTeamName,
      playerId: event?.player?.id ?? event?.player_id ?? null,
      playerName: event?.player?.name ?? event?.player_name ?? null,
      receiverPlayerId: event?.assist?.id ?? event?.receiver?.id ?? event?.receiver_player_id ?? null,
      receiverPlayerName: event?.assist?.name ?? event?.receiver?.name ?? event?.receiver_player_name ?? null,
      eventType: normalizeEventType(event),
      outcome: event?.outcome ? String(event.outcome) : null,
      detail: event?.detail ? String(event.detail) : null,
      minute: asNumber(event?.time?.elapsed ?? event?.minute),
      second: asNumber(event?.time?.extra ?? event?.second),
      startX,
      startY,
      endX,
      endY,
      isHomeTeam,
    } satisfies NormalizedSoccerEvent;
  });
}
