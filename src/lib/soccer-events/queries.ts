import { normalizeFixtureEvents, safeArray } from './normalization';
import type { NormalizedSoccerEvent, SoccerPlayerResolution } from './types';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type JsonLike = any;

function normalizeName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function lineupEntriesForTeam(lineups: JsonLike, teamId: number | string): JsonLike[] {
  const parsed = safeArray(lineups);
  return parsed.filter(entry => {
    const entryTeamId = entry?.team?.id ?? entry?.team_id ?? null;
    return entryTeamId != null && String(entryTeamId) === String(teamId);
  });
}

function extractPlayersFromLineupEntry(entry: JsonLike): Array<{ id: number | string | null; name: string }> {
  const buckets = [
    ...safeArray(entry?.startXI),
    ...safeArray(entry?.substitutes),
    ...safeArray(entry?.players),
  ];

  return buckets
    .map(player => {
      const nested = player?.player || player;
      const name = nested?.name ? String(nested.name) : nested?.player_name ? String(nested.player_name) : '';
      if (!name) return null;
      return {
        id: nested?.id ?? nested?.player_id ?? null,
        name,
      };
    })
    .filter(Boolean) as Array<{ id: number | string | null; name: string }>;
}

function estimateAppearanceMinutes(playerName: string, fixtures: JsonLike[], teamId: number | string): { minutes: number | null; method: 'lineup_estimate' | 'appearance_estimate'; matches: number } {
  const normalizedTarget = normalizeName(playerName);
  let matches = 0;

  for (const fixture of fixtures) {
    const teamLineups = lineupEntriesForTeam(fixture?.lineups, teamId);
    const lineupPlayers = teamLineups.flatMap(extractPlayersFromLineupEntry);
    if (lineupPlayers.some(player => normalizeName(player.name) === normalizedTarget)) {
      matches += 1;
      continue;
    }

    const events = normalizeFixtureEvents(fixture);
    if (events.some(event => event.teamId != null && String(event.teamId) === String(teamId) && normalizeName(event.playerName || '') === normalizedTarget)) {
      matches += 1;
    }
  }

  if (matches === 0) return { minutes: null, method: 'appearance_estimate', matches: 0 };
  return { minutes: matches * 90, method: 'appearance_estimate', matches };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function resolveSoccerPlayer(fixtures: any[], teamId: number | string, playerName: string): SoccerPlayerResolution | { error: string } {
  const normalizedTarget = normalizeName(playerName);
  const matches = new Map<string, { id: number | string | null; name: string; count: number; teamName: string | null }>();

  for (const fixture of fixtures) {
    const teamLineups = lineupEntriesForTeam(fixture?.lineups, teamId);
    for (const player of teamLineups.flatMap(extractPlayersFromLineupEntry)) {
      const normalized = normalizeName(player.name);
      if (!normalized.includes(normalizedTarget) && !normalizedTarget.includes(normalized)) continue;
      const key = normalized;
      const existing = matches.get(key);
      matches.set(key, {
        id: player.id,
        name: player.name,
        count: (existing?.count || 0) + 1,
        teamName: fixture?.home_team_id != null && String(fixture.home_team_id) === String(teamId)
          ? fixture?.home_team_name || null
          : fixture?.away_team_name || null,
      });
    }
  }

  if (matches.size === 0) {
    // Fallback: use event actor names if lineups are sparse
    for (const fixture of fixtures) {
      for (const event of normalizeFixtureEvents(fixture)) {
        const eventName = normalizeName(event.playerName || '');
        if (String(event.teamId) !== String(teamId)) continue;
        if (!eventName.includes(normalizedTarget) && !normalizedTarget.includes(eventName)) continue;
        const key = eventName;
        const existing = matches.get(key);
        matches.set(key, {
          id: event.playerId,
          name: event.playerName || playerName,
          count: (existing?.count || 0) + 1,
          teamName: event.teamName,
        });
      }
    }
  }

  const best = Array.from(matches.values()).sort((a, b) => b.count - a.count)[0];
  if (!best) {
    return { error: `Player "${playerName}" was not found in the recent fixtures for team ${teamId}.` };
  }

  const appearance = estimateAppearanceMinutes(best.name, fixtures, teamId);
  return {
    teamId,
    teamName: best.teamName,
    playerId: best.id,
    playerName: best.name,
    matchesInSample: appearance.matches,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function getPlayerEvents(fixtures: any[], teamId: number | string, player: SoccerPlayerResolution): NormalizedSoccerEvent[] {
  const normalizedTarget = normalizeName(player.playerName);
  return fixtures.flatMap(fixture =>
    normalizeFixtureEvents(fixture).filter(event =>
      event.teamId != null
      && String(event.teamId) === String(teamId)
      && (
        (player.playerId != null && event.playerId != null && String(event.playerId) === String(player.playerId))
        || normalizeName(event.playerName || '') === normalizedTarget
      ),
    ),
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function getTeamEvents(fixtures: any[], teamId: number | string): NormalizedSoccerEvent[] {
  return fixtures.flatMap(fixture =>
    normalizeFixtureEvents(fixture).filter(event =>
      event.teamId != null && String(event.teamId) === String(teamId),
    ),
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function resolveSoccerTeamName(fixtures: any[], teamId: number | string): string | null {
  for (const fixture of fixtures) {
    if (fixture?.home_team_id != null && String(fixture.home_team_id) === String(teamId)) {
      return fixture?.home_team_name ? String(fixture.home_team_name) : null;
    }
    if (fixture?.away_team_id != null && String(fixture.away_team_id) === String(teamId)) {
      return fixture?.away_team_name ? String(fixture.away_team_name) : null;
    }

    const eventTeamName = normalizeFixtureEvents(fixture).find(event =>
      event.teamId != null && String(event.teamId) === String(teamId) && event.teamName,
    )?.teamName;
    if (eventTeamName) return eventTeamName;
  }

  return null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function getEstimatedPlayerMinutes(fixtures: any[], teamId: number | string, playerName: string): { minutes: number | null; method: 'lineup_estimate' | 'appearance_estimate' } {
  const estimate = estimateAppearanceMinutes(playerName, fixtures, teamId);
  return { minutes: estimate.minutes, method: estimate.method };
}
