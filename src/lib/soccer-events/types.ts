// Soccer event-analysis types

export type SoccerEventType =
  | 'pass'
  | 'carry'
  | 'shot'
  | 'dribble'
  | 'substitution'
  | 'foul'
  | 'duel'
  | 'clearance'
  | 'interception'
  | 'tackle'
  | 'unknown';

export type SoccerFieldThird = 'defensive_third' | 'middle_third' | 'attacking_third';
export type SoccerLane = 'left' | 'center' | 'right';

export interface NormalizedSoccerEvent {
  fixtureId: number | string;
  fixtureDate: string | null;
  competitionId: number | string | null;
  competitionName: string | null;
  teamId: number | string | null;
  teamName: string | null;
  opponentTeamId: number | string | null;
  opponentTeamName: string | null;
  playerId: number | string | null;
  playerName: string | null;
  receiverPlayerId: number | string | null;
  receiverPlayerName: string | null;
  eventType: SoccerEventType;
  outcome: string | null;
  detail: string | null;
  minute: number | null;
  second: number | null;
  startX: number | null;
  startY: number | null;
  endX: number | null;
  endY: number | null;
  isHomeTeam: boolean;
}

export interface SoccerPlayerResolution {
  teamId: number | string | null;
  teamName: string | null;
  playerId: number | string | null;
  playerName: string;
  matchesInSample: number;
}

export interface SoccerProgressivePassSample {
  fixtureId: number | string;
  fixtureDate: string | null;
  opponent: string | null;
  minute: number | null;
  from: { x: number; y: number; zone: SoccerFieldThird; lane: SoccerLane };
  to: { x: number; y: number; zone: SoccerFieldThird; lane: SoccerLane };
  forwardDistance: number;
  completed: boolean;
}

export interface SoccerProgressivePassingProfile {
  player: {
    id: number | string | null;
    name: string;
    teamId: number | string | null;
    team: string | null;
  };
  filters: {
    competitionId: number | string | null;
    startZone: SoccerFieldThird | 'any';
    sampleSize: number;
  };
  matchesAnalyzed: number;
  estimatedMinutes: number | null;
  minutesMethod: 'lineup_estimate' | 'appearance_estimate';
  passing: {
    totalPasses: number;
    completedPasses: number;
    completionPct: number | null;
    passesWithCoordinates: number;
    coordinateCoveragePct: number | null;
  };
  progressive: {
    total: number;
    per90: number | null;
    completionPct: number | null;
    fromDefensiveThird: number;
    intoFinalThird: number;
    intoAttackingThird: number;
  };
  laneSplit: {
    left: number;
    center: number;
    right: number;
  };
  samplePasses: SoccerProgressivePassSample[];
  warnings: string[];
  dataAvailability: {
    lineups: boolean;
    eventCoordinates: boolean;
  };
  summary: string;
}

export interface SoccerSpatialZoneCell {
  third: SoccerFieldThird;
  lane: SoccerLane;
  count: number;
  pct: number | null;
}

export interface SoccerPassConnectionSummary {
  from: string;
  to: string;
  passes: number;
  completed: number;
  completionPct: number | null;
}

export interface SoccerTeamSpatialProfile {
  team: {
    id: number | string;
    name: string | null;
  };
  filters: {
    competitionId: number | string | null;
    sampleSize: number;
  };
  matchesAnalyzed: number;
  eventVolume: {
    totalEvents: number;
    coordinateEvents: number;
    coordinateCoveragePct: number | null;
    byType: {
      pass: number;
      carry: number;
      shot: number;
      dribble: number;
      defensiveActions: number;
      other: number;
    };
  };
  heatmap: {
    zones: SoccerSpatialZoneCell[];
    hottestZone: SoccerSpatialZoneCell | null;
    thirds: {
      defensive: number | null;
      middle: number | null;
      attacking: number | null;
    };
    lanes: {
      left: number | null;
      center: number | null;
      right: number | null;
    };
  };
  progression: {
    progressivePasses: number;
    progressiveCarries: number;
    totalProgressiveActions: number;
    entriesIntoAttackingThird: number;
    entriesByLane: {
      left: number;
      center: number;
      right: number;
    };
    switchesOfPlay: number;
    byMethod: {
      pass: number;
      carry: number;
    };
  };
  finalThird: {
    totalActions: number;
    byLane: {
      left: number;
      center: number;
      right: number;
    };
    shots: number;
    shotsByLane: {
      left: number;
      center: number;
      right: number;
    };
    createdBy: {
      pass: number;
      carry: number;
      dribble: number;
    };
  };
  passNetwork: {
    receiverCoveragePct: number | null;
    topConnections: SoccerPassConnectionSummary[];
  };
  warnings: string[];
  dataAvailability: {
    lineups: boolean;
    eventCoordinates: boolean;
    receiverData: boolean;
  };
  summary: string;
}
