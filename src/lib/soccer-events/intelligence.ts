import {
  getFieldThird,
  getLane,
  getProgressiveForwardDistance,
  isCompletedPass,
  isProgressiveCarry,
  isProgressivePass,
  normalizeXForTeamPerspective,
  normalizeYForTeamPerspective,
} from './metrics';
import { getEstimatedPlayerMinutes, getPlayerEvents, getTeamEvents, resolveSoccerPlayer, resolveSoccerTeamName } from './queries';
import type {
  NormalizedSoccerEvent,
  SoccerFieldThird,
  SoccerLane,
  SoccerPassConnectionSummary,
  SoccerProgressivePassingProfile,
  SoccerSpatialZoneCell,
  SoccerTeamSpatialProfile,
} from './types';

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function matchCount(events: NormalizedSoccerEvent[]): number {
  return new Set(events.map(event => String(event.fixtureId))).size;
}

function pct(numerator: number, denominator: number): number | null {
  if (!denominator) return null;
  return round1((numerator / denominator) * 100);
}

function emptyLaneCounts(): Record<SoccerLane, number> {
  return { left: 0, center: 0, right: 0 };
}

function hasStartCoordinates(event: NormalizedSoccerEvent): boolean {
  return event.startX != null && event.startY != null;
}

function hasEndCoordinates(event: NormalizedSoccerEvent): boolean {
  return event.endX != null && event.endY != null;
}

function hasPassPathCoordinates(event: NormalizedSoccerEvent): boolean {
  return hasStartCoordinates(event) && hasEndCoordinates(event);
}

function normalizeEventThird(event: NormalizedSoccerEvent, x: number | null): SoccerFieldThird | null {
  return getFieldThird(normalizeXForTeamPerspective(x, event.isHomeTeam, event.minute));
}

function normalizeEventLane(event: NormalizedSoccerEvent, y: number | null): SoccerLane | null {
  return getLane(normalizeYForTeamPerspective(y, event.isHomeTeam, event.minute));
}

function formatThird(third: SoccerFieldThird): string {
  return third.replace(/_/g, ' ');
}

function hottestLane(counts: Record<SoccerLane, number>): SoccerLane | null {
  const entries = Object.entries(counts) as Array<[SoccerLane, number]>;
  const best = entries.sort((a, b) => b[1] - a[1])[0];
  return best && best[1] > 0 ? best[0] : null;
}

function zoneTemplate(): SoccerSpatialZoneCell[] {
  const thirds: SoccerFieldThird[] = ['defensive_third', 'middle_third', 'attacking_third'];
  const lanes: SoccerLane[] = ['left', 'center', 'right'];
  return thirds.flatMap(third => lanes.map(lane => ({
    third,
    lane,
    count: 0,
    pct: null,
  })));
}

function isDefensiveAction(event: NormalizedSoccerEvent): boolean {
  return ['duel', 'clearance', 'interception', 'tackle'].includes(event.eventType);
}

function buildSpatialSummary(input: {
  teamName: string;
  hottestZone: SoccerSpatialZoneCell | null;
  entriesByLane: Record<SoccerLane, number>;
  progressivePasses: number;
  progressiveCarries: number;
  totalEntries: number;
  topConnection: SoccerPassConnectionSummary | null;
}): string {
  const hottestZoneText = input.hottestZone
    ? `${input.hottestZone.pct}% of coordinate-rich actions came from the ${formatThird(input.hottestZone.third)} ${input.hottestZone.lane} lane`
    : 'zone concentration was unavailable';

  const entryLane = hottestLane(input.entriesByLane);
  const entryLaneText = entryLane && input.totalEntries > 0
    ? `${input.entriesByLane[entryLane]} of ${input.totalEntries} attacking-third entries landed through the ${entryLane} lane`
    : 'there were not enough attacking-third entries to establish a clear lane bias';

  const progressionMode = input.progressiveCarries > input.progressivePasses
    ? 'carry-driven'
    : input.progressivePasses > input.progressiveCarries
      ? 'pass-driven'
      : 'balanced between passes and carries';

  const networkText = input.topConnection
    ? `Top pass link: ${input.topConnection.from} to ${input.topConnection.to} (${input.topConnection.passes} connections).`
    : 'Receiver-level pass-network data was too sparse to identify a stable top connection.';

  return `${input.teamName} concentrated ${hottestZoneText}, progression was ${progressionMode}, and ${entryLaneText}. ${networkText}`;
}

function startZoneMatches(event: NormalizedSoccerEvent, startZone: SoccerFieldThird | 'any'): boolean {
  if (startZone === 'any') return true;
  const normalizedX = normalizeXForTeamPerspective(event.startX, event.isHomeTeam, event.minute);
  return getFieldThird(normalizedX) === startZone;
}

function buildSummary(
  playerName: string,
  progressivePasses: number,
  completionPct: number | null,
  per90: number | null,
  startZone: SoccerFieldThird | 'any',
): string {
  const zoneLabel = startZone === 'any'
    ? 'across all field zones'
    : `starting from the ${startZone.replace(/_/g, ' ')}`;
  const completionText = completionPct != null ? `${completionPct}% completion` : 'completion unavailable';
  const per90Text = per90 != null ? `${per90} progressive passes per 90` : 'per-90 unavailable';
  return `${playerName} completed ${progressivePasses} progressive passes ${zoneLabel} in the sampled matches, with ${completionText} and ${per90Text}.`;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function analyzeSoccerProgressivePassingProfile(args: {
  fixtures: any[];
  teamId: number | string;
  playerName: string;
  competitionId?: number | string;
  sampleSize?: number;
  startZone?: SoccerFieldThird | 'any';
}): SoccerProgressivePassingProfile | { error: string } {
  const sampleSize = Math.min(Math.max(args.sampleSize ?? 6, 3), 12);
  const startZone = args.startZone ?? 'any';
  const relevantFixtures = args.fixtures
    .filter(fixture => !args.competitionId || String(fixture?.league_id ?? fixture?.league_code ?? '') === String(args.competitionId))
    .slice(0, sampleSize * 4);

  if (relevantFixtures.length === 0) {
    return { error: 'No soccer fixtures available for the requested team/filter combination.' };
  }

  const player = resolveSoccerPlayer(relevantFixtures, args.teamId, args.playerName);
  if ('error' in player) return player;

  const playerEvents = getPlayerEvents(relevantFixtures, args.teamId, player);
  const passEvents = playerEvents.filter(event => event.eventType === 'pass');
  if (passEvents.length === 0) {
    return { error: `No pass events found for ${player.playerName} in the sampled fixtures.` };
  }

  const passesWithCoordinates = passEvents.filter(event =>
    event.startX != null && event.startY != null && event.endX != null && event.endY != null,
  );
  if (passesWithCoordinates.length === 0) {
    return {
      error: `Recent fixture data for ${player.playerName} does not include coordinate-rich pass events yet, so progressive-passing analysis is unavailable.`,
    };
  }

  const filteredPasses = passesWithCoordinates.filter(event => startZoneMatches(event, startZone));
  const progressivePasses = filteredPasses.filter(isProgressivePass);
  const completedFilteredPasses = filteredPasses.filter(isCompletedPass);
  const completedProgressivePasses = progressivePasses.filter(isCompletedPass);
  const laneSplit = {
    left: 0,
    center: 0,
    right: 0,
  };

  for (const event of progressivePasses) {
    const lane = getLane(event.startY);
    if (lane) laneSplit[lane] += 1;
  }

  const estimated = getEstimatedPlayerMinutes(relevantFixtures, args.teamId, player.playerName);
  const minutes = estimated.minutes;
  const per90 = minutes && minutes > 0 ? round1((progressivePasses.length / minutes) * 90) : null;

  const samplePasses = progressivePasses
    .map(event => {
      const fromX = normalizeXForTeamPerspective(event.startX, event.isHomeTeam, event.minute);
      const toX = normalizeXForTeamPerspective(event.endX, event.isHomeTeam, event.minute);
      const forwardDistance = getProgressiveForwardDistance(event);
      if (fromX == null || toX == null || event.startY == null || event.endY == null || forwardDistance == null) return null;
      return {
        fixtureId: event.fixtureId,
        fixtureDate: event.fixtureDate,
        opponent: event.opponentTeamName,
        minute: event.minute,
        from: {
          x: fromX,
          y: event.startY,
          zone: getFieldThird(fromX)!,
          lane: getLane(event.startY)!,
        },
        to: {
          x: toX,
          y: event.endY,
          zone: getFieldThird(toX)!,
          lane: getLane(event.endY)!,
        },
        forwardDistance,
        completed: isCompletedPass(event),
      };
    })
    .filter((value): value is SoccerProgressivePassingProfile['samplePasses'][number] => value !== null)
    .sort((a, b) => b.forwardDistance - a.forwardDistance)
    .slice(0, 6) as SoccerProgressivePassingProfile['samplePasses'];

  return {
    player: {
      id: player.playerId,
      name: player.playerName,
      teamId: player.teamId,
      team: player.teamName,
    },
    filters: {
      competitionId: args.competitionId ?? null,
      startZone,
      sampleSize,
    },
    matchesAnalyzed: matchCount(passEvents),
    estimatedMinutes: minutes,
    minutesMethod: estimated.method,
    passing: {
      totalPasses: filteredPasses.length,
      completedPasses: completedFilteredPasses.length,
      completionPct: pct(completedFilteredPasses.length, filteredPasses.length),
      passesWithCoordinates: passesWithCoordinates.length,
      coordinateCoveragePct: pct(passesWithCoordinates.length, passEvents.length),
    },
    progressive: {
      total: progressivePasses.length,
      per90,
      completionPct: pct(completedProgressivePasses.length, progressivePasses.length),
      fromDefensiveThird: progressivePasses.filter(event => getFieldThird(normalizeXForTeamPerspective(event.startX, event.isHomeTeam, event.minute)) === 'defensive_third').length,
      intoFinalThird: progressivePasses.filter(event => getFieldThird(normalizeXForTeamPerspective(event.endX, event.isHomeTeam, event.minute)) === 'attacking_third').length,
      intoAttackingThird: progressivePasses.filter(event => {
        const start = getFieldThird(normalizeXForTeamPerspective(event.startX, event.isHomeTeam, event.minute));
        const end = getFieldThird(normalizeXForTeamPerspective(event.endX, event.isHomeTeam, event.minute));
        return start !== 'attacking_third' && end === 'attacking_third';
      }).length,
    },
    laneSplit,
    samplePasses,
    warnings: [
      'Directional normalization currently uses a team/halftime heuristic until provider-level attacking-direction data is stored.',
      startZone !== 'any'
        ? `Only passes starting in the ${startZone.replace(/_/g, ' ')} were included.`
        : 'All coordinate-rich passes were considered.',
    ],
    dataAvailability: {
      lineups: relevantFixtures.some(fixture => Array.isArray(fixture?.lineups) || typeof fixture?.lineups === 'string'),
      eventCoordinates: passesWithCoordinates.length > 0,
    },
    summary: buildSummary(
      player.playerName,
      progressivePasses.length,
      pct(completedFilteredPasses.length, filteredPasses.length),
      per90,
      startZone,
    ),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function analyzeSoccerTeamSpatialProfile(args: {
  fixtures: any[];
  teamId: number | string;
  competitionId?: number | string;
  sampleSize?: number;
}): SoccerTeamSpatialProfile | { error: string } {
  const sampleSize = Math.min(Math.max(args.sampleSize ?? 6, 3), 12);
  const relevantFixtures = args.fixtures
    .filter(fixture => !args.competitionId || String(fixture?.league_id ?? fixture?.league_code ?? '') === String(args.competitionId))
    .slice(0, sampleSize * 4);

  if (relevantFixtures.length === 0) {
    return { error: 'No soccer fixtures available for the requested team/filter combination.' };
  }

  const teamEvents = getTeamEvents(relevantFixtures, args.teamId);
  if (teamEvents.length === 0) {
    return { error: `No event data found for team ${args.teamId} in the sampled fixtures.` };
  }

  const teamName = resolveSoccerTeamName(relevantFixtures, args.teamId) || teamEvents.find(event => event.teamName)?.teamName || null;
  const coordinateEvents = teamEvents.filter(hasStartCoordinates);
  if (coordinateEvents.length === 0) {
    return {
      error: `Recent fixture data for ${teamName || `team ${args.teamId}`} does not include coordinate-rich event data yet, so spatial analysis is unavailable.`,
    };
  }

  const passPathEvents = teamEvents.filter(hasPassPathCoordinates);
  const progressivePasses = passPathEvents.filter(isProgressivePass);
  const progressiveCarries = passPathEvents.filter(isProgressiveCarry);
  const entryLaneCounts = emptyLaneCounts();
  const finalThirdLaneCounts = emptyLaneCounts();
  const shotLaneCounts = emptyLaneCounts();
  const laneCounts = emptyLaneCounts();
  const zoneCounts = zoneTemplate();
  const zoneIndex = new Map<string, number>();
  zoneCounts.forEach((zone, index) => zoneIndex.set(`${zone.third}:${zone.lane}`, index));

  let defensiveThirdCount = 0;
  let middleThirdCount = 0;
  let attackingThirdCount = 0;

  for (const event of coordinateEvents) {
    const third = normalizeEventThird(event, event.startX);
    const lane = normalizeEventLane(event, event.startY);
    if (!third || !lane) continue;

    const zoneKey = `${third}:${lane}`;
    const idx = zoneIndex.get(zoneKey);
    if (idx != null) zoneCounts[idx].count += 1;

    laneCounts[lane] += 1;
    if (third === 'defensive_third') defensiveThirdCount += 1;
    if (third === 'middle_third') middleThirdCount += 1;
    if (third === 'attacking_third') {
      attackingThirdCount += 1;
      finalThirdLaneCounts[lane] += 1;
      if (event.eventType === 'shot') shotLaneCounts[lane] += 1;
    }
  }

  const finalThirdEntries = passPathEvents.filter(event => {
    if (event.eventType !== 'pass' && event.eventType !== 'carry') return false;
    const startThird = normalizeEventThird(event, event.startX);
    const endThird = normalizeEventThird(event, event.endX);
    return startThird != null && endThird === 'attacking_third' && startThird !== 'attacking_third';
  });

  for (const event of finalThirdEntries) {
    const entryLane = normalizeEventLane(event, event.endY);
    if (entryLane) entryLaneCounts[entryLane] += 1;
  }

  const switchOfPlayCount = passPathEvents.filter(event => {
    if (event.eventType !== 'pass' || !isCompletedPass(event)) return false;
    const startLane = normalizeEventLane(event, event.startY);
    const endLane = normalizeEventLane(event, event.endY);
    const startY = normalizeYForTeamPerspective(event.startY, event.isHomeTeam, event.minute);
    const endY = normalizeYForTeamPerspective(event.endY, event.isHomeTeam, event.minute);
    if (!startLane || !endLane || startY == null || endY == null) return false;
    return startLane !== endLane && Math.abs(endY - startY) >= 25;
  }).length;

  const passEvents = teamEvents.filter(event => event.eventType === 'pass');
  const networkedPasses = passEvents.filter(event => event.playerName && event.receiverPlayerName);
  const connectionMap = new Map<string, SoccerPassConnectionSummary>();
  for (const event of networkedPasses) {
    const from = String(event.playerName);
    const to = String(event.receiverPlayerName);
    const key = `${from}>>${to}`;
    const existing = connectionMap.get(key);
    connectionMap.set(key, {
      from,
      to,
      passes: (existing?.passes || 0) + 1,
      completed: (existing?.completed || 0) + (isCompletedPass(event) ? 1 : 0),
      completionPct: null,
    });
  }

  const topConnections = Array.from(connectionMap.values())
    .map(connection => ({
      ...connection,
      completionPct: pct(connection.completed, connection.passes),
    }))
    .sort((a, b) => b.passes - a.passes || b.completed - a.completed)
    .slice(0, 5);

  const zones = zoneCounts.map(zone => ({
    ...zone,
    pct: pct(zone.count, coordinateEvents.length),
  }));
  const hottestZone = [...zones].sort((a, b) => b.count - a.count)[0];

  const profile: SoccerTeamSpatialProfile = {
    team: {
      id: args.teamId,
      name: teamName,
    },
    filters: {
      competitionId: args.competitionId ?? null,
      sampleSize,
    },
    matchesAnalyzed: matchCount(teamEvents),
    eventVolume: {
      totalEvents: teamEvents.length,
      coordinateEvents: coordinateEvents.length,
      coordinateCoveragePct: pct(coordinateEvents.length, teamEvents.length),
      byType: {
        pass: passEvents.length,
        carry: teamEvents.filter(event => event.eventType === 'carry').length,
        shot: teamEvents.filter(event => event.eventType === 'shot').length,
        dribble: teamEvents.filter(event => event.eventType === 'dribble').length,
        defensiveActions: teamEvents.filter(isDefensiveAction).length,
        other: teamEvents.filter(event => !['pass', 'carry', 'shot', 'dribble'].includes(event.eventType) && !isDefensiveAction(event)).length,
      },
    },
    heatmap: {
      zones,
      hottestZone: hottestZone && hottestZone.count > 0 ? hottestZone : null,
      thirds: {
        defensive: pct(defensiveThirdCount, coordinateEvents.length),
        middle: pct(middleThirdCount, coordinateEvents.length),
        attacking: pct(attackingThirdCount, coordinateEvents.length),
      },
      lanes: {
        left: pct(laneCounts.left, coordinateEvents.length),
        center: pct(laneCounts.center, coordinateEvents.length),
        right: pct(laneCounts.right, coordinateEvents.length),
      },
    },
    progression: {
      progressivePasses: progressivePasses.length,
      progressiveCarries: progressiveCarries.length,
      totalProgressiveActions: progressivePasses.length + progressiveCarries.length,
      entriesIntoAttackingThird: finalThirdEntries.length,
      entriesByLane: entryLaneCounts,
      switchesOfPlay: switchOfPlayCount,
      byMethod: {
        pass: finalThirdEntries.filter(event => event.eventType === 'pass').length,
        carry: finalThirdEntries.filter(event => event.eventType === 'carry').length,
      },
    },
    finalThird: {
      totalActions: attackingThirdCount,
      byLane: finalThirdLaneCounts,
      shots: teamEvents.filter(event => event.eventType === 'shot' && normalizeEventThird(event, event.startX) === 'attacking_third').length,
      shotsByLane: shotLaneCounts,
      createdBy: {
        pass: teamEvents.filter(event => event.eventType === 'pass' && normalizeEventThird(event, event.startX) === 'attacking_third').length,
        carry: teamEvents.filter(event => event.eventType === 'carry' && normalizeEventThird(event, event.startX) === 'attacking_third').length,
        dribble: teamEvents.filter(event => event.eventType === 'dribble' && normalizeEventThird(event, event.startX) === 'attacking_third').length,
      },
    },
    passNetwork: {
      receiverCoveragePct: pct(networkedPasses.length, passEvents.length),
      topConnections,
    },
    warnings: [
      'Directional normalization currently uses a team/halftime heuristic until provider-level attacking-direction data is stored.',
      args.competitionId ? 'The sample was filtered to the requested competition only.' : 'The sample includes all recent completed matches available for the team.',
      pct(coordinateEvents.length, teamEvents.length) != null && pct(coordinateEvents.length, teamEvents.length)! < 60
        ? `Coordinate coverage is only ${pct(coordinateEvents.length, teamEvents.length)}% of team events, so treat the heatmap as partial.`
        : 'Coordinate coverage was strong enough to build a meaningful spatial read.',
      topConnections.length === 0
        ? 'Receiver-level pass-network data was not consistently available in the sampled events.'
        : 'Pass-network links reflect named receiver data only, so unnamed completions are excluded.',
    ],
    dataAvailability: {
      lineups: relevantFixtures.some(fixture => Array.isArray(fixture?.lineups) || typeof fixture?.lineups === 'string'),
      eventCoordinates: coordinateEvents.length > 0,
      receiverData: networkedPasses.length > 0,
    },
    summary: buildSpatialSummary({
      teamName: teamName || `Team ${args.teamId}`,
      hottestZone: hottestZone && hottestZone.count > 0 ? hottestZone : null,
      entriesByLane: entryLaneCounts,
      progressivePasses: progressivePasses.length,
      progressiveCarries: progressiveCarries.length,
      totalEntries: finalThirdEntries.length,
      topConnection: topConnections[0] || null,
    }),
  };

  return profile;
}
