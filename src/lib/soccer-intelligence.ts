import type { ChatVisualization } from '../types';
import type { PoissonMatchResult } from './metrics/soccer';

// Soccer Match Intelligence
// Builds higher-level analysis from fixtures_cache match details:
// control, passing profile, chance creation, and key event context.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type JsonLike = any;

export interface SoccerTeamPassingProfile {
  team: string;
  totalPasses: number | null;
  accuratePasses: number | null;
  completionPct: number | null;
  keyPasses: number | null;
  longBalls: number | null;
  accurateLongBalls: number | null;
  longBallAccuracyPct: number | null;
  crosses: number | null;
  accurateCrosses: number | null;
  crossAccuracyPct: number | null;
  styleTags: string[];
  summary: string;
}

export interface SoccerMatchIntelligence {
  fixtureId: number | string;
  league: string | null;
  matchup: string;
  status: string | null;
  score: {
    home: number | null;
    away: number | null;
  };
  formations: {
    home: string | null;
    away: string | null;
  };
  control: {
    homeControlPct: number;
    awayControlPct: number;
    controlledBy: string;
    verdict: string;
    drivers: string[];
  };
  attackingProfile: {
    home: Record<string, number | null>;
    away: Record<string, number | null>;
    verdict: string;
  };
  passingProfile: {
    home: SoccerTeamPassingProfile;
    away: SoccerTeamPassingProfile;
    verdict: string;
  };
  eventTimeline: Array<{
    minute: string;
    team: string;
    player: string | null;
    type: string;
    detail: string | null;
  }>;
  talkingPoints: string[];
  dataAvailability: {
    statistics: boolean;
    lineups: boolean;
    events: boolean;
  };
}

export interface SoccerTeamStyleProfile {
  team: string;
  circulation: {
    possessionPct: number | null;
    totalPasses: number | null;
    accuratePasses: number | null;
    completionPct: number | null;
    passSharePct: number | null;
    tempoBand: string;
    verdict: string;
  };
  progression: {
    longBalls: number | null;
    accurateLongBalls: number | null;
    longBallAccuracyPct: number | null;
    longBallSharePct: number | null;
    directnessBand: string;
    verdict: string;
  };
  wideService: {
    crosses: number | null;
    accurateCrosses: number | null;
    crossAccuracyPct: number | null;
    crossesPer100Passes: number | null;
    widthProxyConfidence: 'low' | 'medium';
    verdict: string;
  };
  chanceCreation: {
    keyPasses: number | null;
    totalShots: number | null;
    shotsOnTarget: number | null;
    shotsInsideBox: number | null;
    shotsOutsideBox: number | null;
    bigChances: number | null;
    xg: number | null;
    boxShotSharePct: number | null;
    xgPerShot: number | null;
    verdict: string;
  };
  setPieces: {
    corners: number | null;
    verdict: string;
  };
  styleTags: string[];
  summary: string;
}

export interface SoccerMatchStyleProfile {
  fixtureId: number | string;
  league: string | null;
  matchup: string;
  status: string | null;
  score: {
    home: number | null;
    away: number | null;
  };
  formations: {
    home: string | null;
    away: string | null;
  };
  profiles: {
    home: SoccerTeamStyleProfile;
    away: SoccerTeamStyleProfile;
  };
  comparison: {
    circulationEdge: string;
    directnessEdge: string;
    wideServiceEdge: string;
    boxAccessEdge: string;
    chanceCreationEdge: string;
    overallVerdict: string;
  };
  limitations: string[];
  dataAvailability: {
    statistics: boolean;
    lineups: boolean;
    events: boolean;
    eventLocations: boolean;
  };
}

export interface SoccerTeamStyleReport {
  teamId: number | string;
  team: string;
  league: string | null;
  matchesAnalyzed: number;
  sampleSizeRequested: number;
  sampleWindow: string;
  overall: {
    circulationBand: string;
    directnessBand: string;
    wideServiceBand: string;
    chanceCreationBand: string;
    styleTags: string[];
    summary: string;
  };
  averages: {
    possessionPct: number | null;
    totalPasses: number | null;
    completionPct: number | null;
    longBallSharePct: number | null;
    crossesPer100Passes: number | null;
    keyPasses: number | null;
    shots: number | null;
    shotsOnTarget: number | null;
    shotsInsideBoxSharePct: number | null;
    xg: number | null;
    xgPerShot: number | null;
    corners: number | null;
  };
  venueSplits: {
    homeMatches: number;
    awayMatches: number;
  };
  recentMatches: Array<{
    fixtureId: number | string;
    date: string | null;
    opponent: string;
    venue: 'home' | 'away';
    result: 'W' | 'D' | 'L' | '?';
    score: string;
    possessionPct: number | null;
    completionPct: number | null;
    longBallSharePct: number | null;
    crossesPer100Passes: number | null;
    xg: number | null;
    styleTags: string[];
  }>;
  limitations: string[];
}

export interface SoccerTeamStyleComparison {
  teams: {
    first: SoccerTeamStyleReport;
    second: SoccerTeamStyleReport;
  };
  edges: {
    circulation: string;
    directness: string;
    wideService: string;
    chanceVolume: string;
    chanceQuality: string;
    boxAccess: string;
    setPiecePressure: string;
  };
  stylisticClash: {
    commonTags: string[];
    contrastTags: string[];
    verdict: string;
  };
  summary: string;
  limitations: string[];
  visualizations: ChatVisualization[];
}

export interface SoccerMatchupIntelligence {
  fixtureId: number | string;
  league: string | null;
  matchup: string;
  kickoff: string | null;
  status: string | null;
  teams: {
    home: SoccerTeamStyleReport;
    away: SoccerTeamStyleReport;
  };
  styleComparison: SoccerTeamStyleComparison;
  simulation: {
    available: boolean;
    homeWinProb: number | null;
    drawProb: number | null;
    awayWinProb: number | null;
    mostLikelyScore: { home: number; away: number; prob: number } | null;
    bttsYes: number | null;
    over25: number | null;
    summary: string;
  };
  matchupVerdict: {
    controlOutlook: string;
    scoringOutlook: string;
    tacticalClash: string;
    overall: string;
  };
  limitations: string[];
}

interface TeamStatBlock {
  teamName: string;
  stats: Record<string, number | null>;
}

interface MatchInputs {
  homeTeam: string;
  awayTeam: string;
  homeStatsBlock: TeamStatBlock | null;
  awayStatsBlock: TeamStatBlock | null;
  homeStats: Record<string, number | null>;
  awayStats: Record<string, number | null>;
  homeAttack: Record<string, number | null>;
  awayAttack: Record<string, number | null>;
  homePass: SoccerTeamPassingProfile;
  awayPass: SoccerTeamPassingProfile;
  rawEvents: JsonLike[];
  formations: {
    home: string | null;
    away: string | null;
  };
}

interface TeamStyleSample {
  fixtureId: number | string;
  date: string | null;
  opponent: string;
  venue: 'home' | 'away';
  result: 'W' | 'D' | 'L' | '?';
  score: string;
  league: string | null;
  profile: SoccerTeamStyleProfile;
}

function normalizeKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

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

function safeArray(value: JsonLike): JsonLike[] {
  const parsed = safeParseJson<JsonLike[]>(value);
  return Array.isArray(parsed) ? parsed : [];
}

function parseNumber(value: JsonLike): number | null {
  if (value == null || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') {
    const cleaned = value.replace(/%/g, '').trim();
    if (!cleaned) return null;
    const num = Number(cleaned);
    return Number.isFinite(num) ? num : null;
  }
  return null;
}

function statLookup(stats: Record<string, number | null>, aliases: string[]): number | null {
  for (const alias of aliases) {
    const value = stats[normalizeKey(alias)];
    if (value != null) return value;
  }
  return null;
}

function pct(numerator: number | null, denominator: number | null): number | null {
  if (numerator == null || denominator == null || denominator === 0) return null;
  return Math.round((numerator / denominator) * 1000) / 10;
}

function compareIndex(home: number | null, away: number | null): number | null {
  if (home == null || away == null) return null;
  const total = Math.abs(home) + Math.abs(away);
  if (total === 0) return 50;
  return 50 + (50 * (home - away)) / total;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function meanNullable(values: Array<number | null | undefined>): number | null {
  const nums = values.filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  if (nums.length === 0) return null;
  return round1(nums.reduce((sum, value) => sum + value, 0) / nums.length);
}

function buildMinuteLabel(event: JsonLike): string {
  const elapsed = parseNumber(event?.time?.elapsed);
  const extra = parseNumber(event?.time?.extra);
  if (elapsed == null) return '?';
  if (extra != null && extra > 0) return `${elapsed}+${extra}'`;
  return `${elapsed}'`;
}

function shortEventType(event: JsonLike): string {
  const type = String(event?.type || '').trim();
  const detail = String(event?.detail || '').trim();
  if (!type && !detail) return 'match event';
  if (type.toLowerCase() === 'goal' && detail) return detail;
  return detail || type;
}

function extractStatBlocks(
  rawStatistics: JsonLike,
  homeTeam: string,
  awayTeam: string,
): { home: TeamStatBlock | null; away: TeamStatBlock | null } {
  const statistics = safeArray(rawStatistics);
  if (statistics.length === 0) return { home: null, away: null };

  const parsed = statistics.map((entry, idx) => {
    const teamName = String(entry?.team?.name || entry?.team_name || (idx === 0 ? homeTeam : awayTeam) || '').trim();
    const statsArray = safeArray(entry?.statistics || entry?.stats);
    const stats: Record<string, number | null> = {};

    for (const stat of statsArray) {
      const key = normalizeKey(String(stat?.type || stat?.name || ''));
      if (!key) continue;
      stats[key] = parseNumber(stat?.value);
    }

    return { teamName, stats };
  });

  const matchTeam = (teamName: string) =>
    parsed.find(block => normalizeKey(block.teamName).includes(normalizeKey(teamName))
      || normalizeKey(teamName).includes(normalizeKey(block.teamName)));

  const home = matchTeam(homeTeam) || parsed[0] || null;
  const away = matchTeam(awayTeam) || parsed[1] || (parsed.length > 1 ? parsed[1] : null);
  return { home, away };
}

function extractFormation(rawLineups: JsonLike, teamName: string, fallbackIndex: number): string | null {
  const lineups = safeArray(rawLineups);
  if (lineups.length === 0) return null;
  const matched = lineups.find((entry, idx) => {
    const name = String(entry?.team?.name || entry?.team_name || '').trim();
    if (!name) return idx === fallbackIndex;
    const normEntry = normalizeKey(name);
    const normTarget = normalizeKey(teamName);
    return normEntry.includes(normTarget) || normTarget.includes(normEntry);
  }) || lineups[fallbackIndex];

  const formation = matched?.formation || matched?.team?.formation;
  return formation ? String(formation) : null;
}

function buildPassingProfile(teamName: string, stats: Record<string, number | null>): SoccerTeamPassingProfile {
  const totalPasses = statLookup(stats, ['Total passes', 'Passes']);
  const accuratePasses = statLookup(stats, ['Passes accurate', 'Accurate passes']);
  const completionPct = statLookup(stats, ['Passes %', 'Pass accuracy']) ?? pct(accuratePasses, totalPasses);
  const keyPasses = statLookup(stats, ['Key passes']);
  const longBalls = statLookup(stats, ['Long balls']);
  const accurateLongBalls = statLookup(stats, ['Long balls accurate', 'Accurate long balls']);
  const longBallAccuracyPct = statLookup(stats, ['Long balls %']) ?? pct(accurateLongBalls, longBalls);
  const crosses = statLookup(stats, ['Crosses']);
  const accurateCrosses = statLookup(stats, ['Crosses accurate', 'Accurate crosses']);
  const crossAccuracyPct = statLookup(stats, ['Crosses %']) ?? pct(accurateCrosses, crosses);

  const styleTags: string[] = [];
  if (totalPasses != null && totalPasses >= 500) styleTags.push('high-volume circulation');
  if (completionPct != null && completionPct >= 86) styleTags.push('clean retention');
  if (keyPasses != null && keyPasses >= 10) styleTags.push('chance creation through passing');
  if (crosses != null && crosses >= 18) styleTags.push('wide service');
  if (longBalls != null && longBalls >= 45) styleTags.push('direct distribution');

  const summaryParts: string[] = [];
  if (totalPasses != null) summaryParts.push(`${totalPasses} passes`);
  if (completionPct != null) summaryParts.push(`${completionPct}% completed`);
  if (keyPasses != null) summaryParts.push(`${keyPasses} key passes`);
  if (crosses != null && accurateCrosses != null) {
    summaryParts.push(`${accurateCrosses}/${crosses} accurate crosses`);
  }

  return {
    team: teamName,
    totalPasses,
    accuratePasses,
    completionPct,
    keyPasses,
    longBalls,
    accurateLongBalls,
    longBallAccuracyPct,
    crosses,
    accurateCrosses,
    crossAccuracyPct,
    styleTags,
    summary: summaryParts.length > 0 ? summaryParts.join(', ') : 'Passing detail unavailable.',
  };
}

function buildAttackingSnapshot(stats: Record<string, number | null>): Record<string, number | null> {
  return {
    possessionPct: statLookup(stats, ['Ball Possession', 'Possession']),
    totalShots: statLookup(stats, ['Total Shots', 'Shots total']),
    shotsOnTarget: statLookup(stats, ['Shots on Goal', 'Shots on Target']),
    shotsInsideBox: statLookup(stats, ['Shots insidebox', 'Shots inside box']),
    shotsOutsideBox: statLookup(stats, ['Shots outsidebox', 'Shots outside box']),
    corners: statLookup(stats, ['Corner Kicks', 'Corners']),
    xg: statLookup(stats, ['Expected Goals', 'xG']),
    bigChances: statLookup(stats, ['Big Chances', 'Big chances']),
  };
}

function percentOfTotal(value: number | null, total: number | null): number | null {
  if (value == null || total == null || total === 0) return null;
  return round1((value / total) * 100);
}

function ratePer100(base: number | null, total: number | null): number | null {
  if (base == null || total == null || total === 0) return null;
  return round1((base / total) * 100);
}

function describeCirculation(totalPasses: number | null, completionPct: number | null): string {
  if (totalPasses == null && completionPct == null) return 'unclear circulation profile';
  if ((totalPasses ?? 0) >= 560 && (completionPct ?? 0) >= 86) return 'dominant circulation';
  if ((totalPasses ?? 0) >= 480 && (completionPct ?? 0) >= 83) return 'controlled possession';
  if ((totalPasses ?? 0) >= 380) return 'balanced circulation';
  if ((totalPasses ?? 0) >= 280) return 'moderate-volume possession';
  return 'lower-volume buildup';
}

function describeDirectness(longBallSharePct: number | null): string {
  if (longBallSharePct == null) return 'directness unavailable';
  if (longBallSharePct >= 12) return 'aggressively direct';
  if (longBallSharePct >= 9) return 'direct';
  if (longBallSharePct >= 6) return 'mixed progression';
  return 'patient progression';
}

function describeWideService(crossesPer100Passes: number | null): string {
  if (crossesPer100Passes == null) return 'wide-service proxy unavailable';
  if (crossesPer100Passes >= 4.5) return 'heavy wide service';
  if (crossesPer100Passes >= 3.2) return 'clear crossing emphasis';
  if (crossesPer100Passes >= 2) return 'balanced width usage';
  return 'limited crossing volume';
}

function describeSetPiecePressure(corners: number | null): string {
  if (corners == null) return 'set-piece pressure unavailable';
  if (corners >= 8) return 'high set-piece pressure';
  if (corners >= 5) return 'steady set-piece pressure';
  if (corners >= 3) return 'some set-piece threat';
  return 'little set-piece pressure';
}

function describeChanceCreation(
  totalShots: number | null,
  shotsInsideBox: number | null,
  xg: number | null,
  bigChances: number | null,
): string {
  const boxShare = percentOfTotal(shotsInsideBox, totalShots);
  if (xg != null && xg >= 2) return 'high-quality chance creation';
  if ((bigChances ?? 0) >= 3) return 'multiple clear-cut chances';
  if ((boxShare ?? 0) >= 60 && (totalShots ?? 0) >= 10) return 'box-focused attack';
  if ((totalShots ?? 0) >= 14) return 'shot-volume pressure';
  if ((totalShots ?? 0) >= 8) return 'moderate shot creation';
  return 'limited chance creation';
}

function describeComparisonEdge(
  homeTeam: string,
  awayTeam: string,
  homeValue: number | null,
  awayValue: number | null,
  betterHigh: boolean,
  noun: string,
  precision = 1,
  threshold?: number,
): string {
  if (homeValue == null || awayValue == null) {
    return `${noun} edge is unclear from the stored match detail.`;
  }

  const homeAdjusted = betterHigh ? homeValue : -homeValue;
  const awayAdjusted = betterHigh ? awayValue : -awayValue;
  const rawDiff = Math.abs(homeValue - awayValue);
  const effectiveThreshold = threshold ?? (noun.includes('share') || noun.includes('rate') || noun.includes('access') ? 3 : 1.5);
  if (rawDiff < effectiveThreshold) {
    return `${noun} was close to even between ${homeTeam} and ${awayTeam}.`;
  }

  const leader = homeAdjusted > awayAdjusted ? homeTeam : awayTeam;
  const trailing = leader === homeTeam ? awayTeam : homeTeam;
  const leaderValue = leader === homeTeam ? homeValue : awayValue;
  const trailingValue = leader === homeTeam ? awayValue : homeValue;
  return `${leader} held the ${noun} edge over ${trailing} (${leaderValue.toFixed(precision)} vs ${trailingValue.toFixed(precision)}).`;
}

function hasEventLocations(events: JsonLike[]): boolean {
  return events.some(event =>
    parseNumber(event?.x) != null
    || parseNumber(event?.y) != null
    || parseNumber(event?.coordinates?.x) != null
    || parseNumber(event?.coordinates?.y) != null
    || parseNumber(event?.location?.x) != null
    || parseNumber(event?.location?.y) != null,
  );
}

function uniqueStrings(values: string[]): string[] {
  return Array.from(new Set(values));
}

function inferControlOutlook(first: SoccerTeamStyleReport, second: SoccerTeamStyleReport): string {
  const firstPasses = first.averages.totalPasses ?? 0;
  const secondPasses = second.averages.totalPasses ?? 0;
  const firstCompletion = first.averages.completionPct ?? 0;
  const secondCompletion = second.averages.completionPct ?? 0;
  if (Math.abs(firstPasses - secondPasses) < 25 && Math.abs(firstCompletion - secondCompletion) < 2.5) {
    return `${first.team} and ${second.team} project as fairly even in circulation, so control may swing on finishing or transitions more than raw possession.`;
  }

  const leader = firstPasses + firstCompletion >= secondPasses + secondCompletion ? first : second;
  const trailer = leader.team === first.team ? second : first;
  return `${leader.team} have the cleaner control profile going in, with stronger recent circulation and pass retention than ${trailer.team}.`;
}

function inferScoringOutlook(
  first: SoccerTeamStyleReport,
  second: SoccerTeamStyleReport,
  simulation: PoissonMatchResult | null,
): string {
  if (simulation) {
    return `${simulation.homeTeam} project for ${simulation.homeLambda} expected goals and ${simulation.awayTeam} for ${simulation.awayLambda}. Most likely score: ${simulation.mostLikelyScore.home}-${simulation.mostLikelyScore.away} (${simulation.mostLikelyScore.prob}%).`;
  }

  const firstXg = first.averages.xg ?? 0;
  const secondXg = second.averages.xg ?? 0;
  if (Math.abs(firstXg - secondXg) < 0.2) {
    return `${first.team} and ${second.team} have similar recent chance output, so the scoring outlook is fairly balanced from style data alone.`;
  }

  const leader = firstXg >= secondXg ? first : second;
  const trailer = leader.team === first.team ? second : first;
  return `${leader.team} bring the stronger recent chance-creation base into the matchup, generating more xG than ${trailer.team}.`;
}

function inferOverallMatchupVerdict(
  home: SoccerTeamStyleReport,
  away: SoccerTeamStyleReport,
  comparison: SoccerTeamStyleComparison,
  simulation: PoissonMatchResult | null,
): string {
  const pieces = [
    comparison.stylisticClash.verdict,
    inferControlOutlook(home, away),
    inferScoringOutlook(home, away, simulation),
  ];
  return pieces.join(' ');
}

function isCompletedStatus(status: string | null | undefined): boolean {
  const normalized = String(status || '').toUpperCase();
  return ['FT', 'AET', 'PEN'].includes(normalized);
}

function scoreResult(
  teamGoals: number | null,
  opponentGoals: number | null,
): 'W' | 'D' | 'L' | '?' {
  if (teamGoals == null || opponentGoals == null) return '?';
  if (teamGoals > opponentGoals) return 'W';
  if (teamGoals < opponentGoals) return 'L';
  return 'D';
}

function parseMatchInputs(fixture: JsonLike): MatchInputs {
  const homeTeam = String(fixture?.home_team_name || fixture?.teams?.home?.name || 'Home');
  const awayTeam = String(fixture?.away_team_name || fixture?.teams?.away?.name || 'Away');

  const { home: homeStatsBlock, away: awayStatsBlock } = extractStatBlocks(
    fixture?.statistics,
    homeTeam,
    awayTeam,
  );

  const homeStats = homeStatsBlock?.stats || {};
  const awayStats = awayStatsBlock?.stats || {};
  const homeAttack = buildAttackingSnapshot(homeStats);
  const awayAttack = buildAttackingSnapshot(awayStats);
  const homePass = buildPassingProfile(homeTeam, homeStats);
  const awayPass = buildPassingProfile(awayTeam, awayStats);
  const rawEvents = safeArray(fixture?.events);

  return {
    homeTeam,
    awayTeam,
    homeStatsBlock,
    awayStatsBlock,
    homeStats,
    awayStats,
    homeAttack,
    awayAttack,
    homePass,
    awayPass,
    rawEvents,
    formations: {
      home: extractFormation(fixture?.lineups, homeTeam, 0),
      away: extractFormation(fixture?.lineups, awayTeam, 1),
    },
  };
}

function buildTeamStyleProfile(
  teamName: string,
  attack: Record<string, number | null>,
  pass: SoccerTeamPassingProfile,
  opponentPasses: number | null,
): SoccerTeamStyleProfile {
  const totalMatchPasses = (pass.totalPasses ?? 0) + (opponentPasses ?? 0);
  const passSharePct = totalMatchPasses > 0 ? percentOfTotal(pass.totalPasses, totalMatchPasses) : null;
  const longBallSharePct = percentOfTotal(pass.longBalls, pass.totalPasses);
  const crossesPer100Passes = ratePer100(pass.crosses, pass.totalPasses);
  const boxShotSharePct = percentOfTotal(attack.shotsInsideBox, attack.totalShots);
  const xgPerShot = attack.xg != null && attack.totalShots != null && attack.totalShots > 0
    ? round1(attack.xg / attack.totalShots)
    : null;

  const tempoBand = describeCirculation(pass.totalPasses, pass.completionPct);
  const directnessBand = describeDirectness(longBallSharePct);
  const widthVerdict = describeWideService(crossesPer100Passes);
  const chanceVerdict = describeChanceCreation(
    attack.totalShots,
    attack.shotsInsideBox,
    attack.xg,
    attack.bigChances,
  );
  const setPieceVerdict = describeSetPiecePressure(attack.corners);

  const styleTags = new Set(pass.styleTags);
  if ((crossesPer100Passes ?? 0) >= 3.2) styleTags.add('cross-heavy');
  if ((longBallSharePct ?? 0) >= 9) styleTags.add('direct progression');
  if ((boxShotSharePct ?? 0) >= 60) styleTags.add('box-focused finishing');
  if ((attack.bigChances ?? 0) >= 3) styleTags.add('clear-cut chance threat');
  if ((attack.corners ?? 0) >= 6) styleTags.add('set-piece pressure');

  const summaryParts = [
    pass.summary,
    longBallSharePct != null ? `${longBallSharePct}% of passes went long` : null,
    crossesPer100Passes != null ? `${crossesPer100Passes} crosses per 100 passes` : null,
    boxShotSharePct != null ? `${boxShotSharePct}% of shots came inside the box` : null,
  ].filter(Boolean) as string[];

  return {
    team: teamName,
    circulation: {
      possessionPct: attack.possessionPct,
      totalPasses: pass.totalPasses,
      accuratePasses: pass.accuratePasses,
      completionPct: pass.completionPct,
      passSharePct,
      tempoBand,
      verdict: `${teamName} showed ${tempoBand}.`,
    },
    progression: {
      longBalls: pass.longBalls,
      accurateLongBalls: pass.accurateLongBalls,
      longBallAccuracyPct: pass.longBallAccuracyPct,
      longBallSharePct,
      directnessBand,
      verdict: `${teamName} looked ${directnessBand} based on long-ball share.`,
    },
    wideService: {
      crosses: pass.crosses,
      accurateCrosses: pass.accurateCrosses,
      crossAccuracyPct: pass.crossAccuracyPct,
      crossesPer100Passes,
      widthProxyConfidence: crossesPer100Passes == null ? 'low' : 'medium',
      verdict: `${teamName} showed ${widthVerdict}; this is a crossing-based proxy, not true location tracking.`,
    },
    chanceCreation: {
      keyPasses: pass.keyPasses,
      totalShots: attack.totalShots,
      shotsOnTarget: attack.shotsOnTarget,
      shotsInsideBox: attack.shotsInsideBox,
      shotsOutsideBox: attack.shotsOutsideBox,
      bigChances: attack.bigChances,
      xg: attack.xg,
      boxShotSharePct,
      xgPerShot,
      verdict: `${teamName} generated ${chanceVerdict}.`,
    },
    setPieces: {
      corners: attack.corners,
      verdict: `${teamName} produced ${setPieceVerdict}.`,
    },
    styleTags: Array.from(styleTags),
    summary: summaryParts.length > 0 ? summaryParts.join(' | ') : 'Style profile unavailable.',
  };
}

function controlVerdict(homeTeam: string, awayTeam: string, homeControlPct: number): { controlledBy: string; verdict: string } {
  const diff = homeControlPct - 50;
  if (Math.abs(diff) < 4) {
    return {
      controlledBy: 'Neither side clearly controlled it',
      verdict: `This was close to an even-control match. ${homeTeam} and ${awayTeam} traded territory and chance volume without a dominant edge.`,
    };
  }

  const controllingTeam = diff > 0 ? homeTeam : awayTeam;
  const strength = Math.abs(diff) >= 12 ? 'clear' : Math.abs(diff) >= 7 ? 'solid' : 'slight';
  return {
    controlledBy: controllingTeam,
    verdict: `${controllingTeam} had the ${strength} control edge based on possession, shot quality proxies, set-piece pressure, and passing volume.`,
  };
}

function buildTalkingPoints(
  homeTeam: string,
  awayTeam: string,
  homeAttack: Record<string, number | null>,
  awayAttack: Record<string, number | null>,
  homePass: SoccerTeamPassingProfile,
  awayPass: SoccerTeamPassingProfile,
  events: JsonLike[],
): string[] {
  const points: string[] = [];

  const homeXg = homeAttack.xg;
  const awayXg = awayAttack.xg;
  if (homeXg != null && awayXg != null && Math.abs(homeXg - awayXg) >= 0.4) {
    const better = homeXg > awayXg ? homeTeam : awayTeam;
    points.push(`${better} created the better chances on xG proxies (${homeTeam} ${homeXg} vs ${awayTeam} ${awayXg}).`);
  }

  const homeShots = homeAttack.totalShots;
  const awayShots = awayAttack.totalShots;
  if (homeShots != null && awayShots != null && Math.abs(homeShots - awayShots) >= 4) {
    const better = homeShots > awayShots ? homeTeam : awayTeam;
    points.push(`${better} won the volume battle with ${Math.max(homeShots, awayShots)} shots to ${Math.min(homeShots, awayShots)}.`);
  }

  if ((homePass.completionPct ?? 0) - (awayPass.completionPct ?? 0) >= 4) {
    points.push(`${homeTeam} moved the ball more cleanly, completing ${homePass.completionPct}% of passes against ${awayTeam}'s ${awayPass.completionPct}%.`);
  } else if ((awayPass.completionPct ?? 0) - (homePass.completionPct ?? 0) >= 4) {
    points.push(`${awayTeam} owned the cleaner circulation, completing ${awayPass.completionPct}% of passes against ${homeTeam}'s ${homePass.completionPct}%.`);
  }

  if ((homePass.crosses ?? 0) >= 18 || (awayPass.crosses ?? 0) >= 18) {
    const wider = (homePass.crosses ?? 0) >= (awayPass.crosses ?? 0) ? homeTeam : awayTeam;
    points.push(`${wider} leaned into wide delivery and crossing as a major part of the attack.`);
  }

  const keyEvents = events
    .filter(event => ['goal', 'card', 'subst', 'var'].includes(String(event?.type || '').toLowerCase()))
    .slice(0, 2);
  for (const event of keyEvents) {
    const team = String(event?.team?.name || 'Unknown team');
    const detail = shortEventType(event);
    points.push(`${buildMinuteLabel(event)}: ${team} had a swing moment via ${detail}.`);
  }

  return points.slice(0, 5);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function analyzeSoccerMatch(fixture: any): SoccerMatchIntelligence {
  const {
    homeTeam,
    awayTeam,
    homeStatsBlock,
    awayStatsBlock,
    homeAttack,
    awayAttack,
    homePass,
    awayPass,
    rawEvents,
    formations,
  } = parseMatchInputs(fixture);

  const weightedControlSignals = [
    { value: compareIndex(homeAttack.possessionPct, awayAttack.possessionPct), weight: 0.3 },
    { value: compareIndex(homeAttack.shotsOnTarget, awayAttack.shotsOnTarget), weight: 0.25 },
    { value: compareIndex(homeAttack.totalShots, awayAttack.totalShots), weight: 0.2 },
    { value: compareIndex(homePass.totalPasses, awayPass.totalPasses), weight: 0.15 },
    { value: compareIndex(homeAttack.corners, awayAttack.corners), weight: 0.1 },
  ].filter(signal => signal.value != null) as Array<{ value: number; weight: number }>;

  const totalWeight = weightedControlSignals.reduce((sum, signal) => sum + signal.weight, 0);
  const homeControlPct = totalWeight > 0
    ? clamp(
        Math.round(
          (weightedControlSignals.reduce((sum, signal) => sum + signal.value * signal.weight, 0) / totalWeight) * 10,
        ) / 10,
        0,
        100,
      )
    : 50;
  const awayControlPct = Math.round((100 - homeControlPct) * 10) / 10;
  const controlSummary = controlVerdict(homeTeam, awayTeam, homeControlPct);

  const drivers: string[] = [];
  if (homeAttack.possessionPct != null && awayAttack.possessionPct != null) {
    const leadingTeam = homeAttack.possessionPct > awayAttack.possessionPct ? homeTeam : awayTeam;
    drivers.push(`${leadingTeam} led possession ${homeAttack.possessionPct}-${awayAttack.possessionPct}.`);
  }
  if (homeAttack.shotsOnTarget != null && awayAttack.shotsOnTarget != null) {
    const leadingTeam = homeAttack.shotsOnTarget > awayAttack.shotsOnTarget ? homeTeam : awayTeam;
    drivers.push(`${leadingTeam} put more on target (${homeAttack.shotsOnTarget}-${awayAttack.shotsOnTarget}).`);
  }
  if (homePass.totalPasses != null && awayPass.totalPasses != null) {
    const leadingTeam = homePass.totalPasses > awayPass.totalPasses ? homeTeam : awayTeam;
    drivers.push(`${leadingTeam} circulated more (${homePass.totalPasses}-${awayPass.totalPasses} passes).`);
  }
  const eventTimeline = rawEvents.slice(0, 8).map(event => ({
    minute: buildMinuteLabel(event),
    team: String(event?.team?.name || 'Unknown team'),
    player: event?.player?.name ? String(event.player.name) : null,
    type: String(event?.type || 'event'),
    detail: event?.detail ? String(event.detail) : null,
  }));

  return {
    fixtureId: fixture?.id ?? fixture?.fixture_id ?? 'unknown',
    league: fixture?.league_name || fixture?.league?.name || fixture?.league_code || null,
    matchup: `${awayTeam} @ ${homeTeam}`,
    status: fixture?.status || fixture?.fixture_status || null,
    score: {
      home: parseNumber(fixture?.home_score),
      away: parseNumber(fixture?.away_score),
    },
    formations,
    control: {
      homeControlPct,
      awayControlPct,
      controlledBy: controlSummary.controlledBy,
      verdict: controlSummary.verdict,
      drivers,
    },
    attackingProfile: {
      home: homeAttack,
      away: awayAttack,
      verdict: `${homeTeam} and ${awayTeam} are compared on possession, shots, set-piece pressure, and box access so Mili can explain who drove the match and how.`,
    },
    passingProfile: {
      home: homePass,
      away: awayPass,
      verdict: `${homeTeam}: ${homePass.summary} | ${awayTeam}: ${awayPass.summary}`,
    },
    eventTimeline,
    talkingPoints: buildTalkingPoints(homeTeam, awayTeam, homeAttack, awayAttack, homePass, awayPass, rawEvents),
    dataAvailability: {
      statistics: !!homeStatsBlock || !!awayStatsBlock,
      lineups: safeArray(fixture?.lineups).length > 0,
      events: rawEvents.length > 0,
    },
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function analyzeSoccerStyleProfile(fixture: any): SoccerMatchStyleProfile {
  const {
    homeTeam,
    awayTeam,
    homeStatsBlock,
    awayStatsBlock,
    homeAttack,
    awayAttack,
    homePass,
    awayPass,
    rawEvents,
    formations,
  } = parseMatchInputs(fixture);

  const homeProfile = buildTeamStyleProfile(homeTeam, homeAttack, homePass, awayPass.totalPasses);
  const awayProfile = buildTeamStyleProfile(awayTeam, awayAttack, awayPass, homePass.totalPasses);
  const eventLocations = hasEventLocations(rawEvents);

  const limitations = [
    'Wide-vs-central language is derived from crossing volume and chance profile, not full event-location tracking.',
    'Directness is inferred from long-ball share and passing mix rather than full carry/pass sequence data.',
  ];
  if (!eventLocations) {
    limitations.push('This fixture does not expose event coordinates, so heat maps, pass networks, and true lane analysis still need richer provider data.');
  }

  return {
    fixtureId: fixture?.id ?? fixture?.fixture_id ?? 'unknown',
    league: fixture?.league_name || fixture?.league?.name || fixture?.league_code || null,
    matchup: `${awayTeam} @ ${homeTeam}`,
    status: fixture?.status || fixture?.fixture_status || null,
    score: {
      home: parseNumber(fixture?.home_score),
      away: parseNumber(fixture?.away_score),
    },
    formations,
    profiles: {
      home: homeProfile,
      away: awayProfile,
    },
    comparison: {
      circulationEdge: describeComparisonEdge(
        homeTeam,
        awayTeam,
        homeProfile.circulation.passSharePct,
        awayProfile.circulation.passSharePct,
        true,
        'circulation share',
        1,
        3,
      ),
      directnessEdge: describeComparisonEdge(
        homeTeam,
        awayTeam,
        homeProfile.progression.longBallSharePct,
        awayProfile.progression.longBallSharePct,
        true,
        'directness rate',
        1,
        2,
      ),
      wideServiceEdge: describeComparisonEdge(
        homeTeam,
        awayTeam,
        homeProfile.wideService.crossesPer100Passes,
        awayProfile.wideService.crossesPer100Passes,
        true,
        'wide-service rate',
        1,
        1.2,
      ),
      boxAccessEdge: describeComparisonEdge(
        homeTeam,
        awayTeam,
        homeProfile.chanceCreation.boxShotSharePct,
        awayProfile.chanceCreation.boxShotSharePct,
        true,
        'box-access share',
        1,
        5,
      ),
      chanceCreationEdge: describeComparisonEdge(
        homeTeam,
        awayTeam,
        homeProfile.chanceCreation.xgPerShot ?? homeAttack.xg,
        awayProfile.chanceCreation.xgPerShot ?? awayAttack.xg,
        true,
        'chance quality',
        2,
        0.04,
      ),
      overallVerdict: `${homeTeam}: ${homeProfile.summary} || ${awayTeam}: ${awayProfile.summary}`,
    },
    limitations,
    dataAvailability: {
      statistics: !!homeStatsBlock || !!awayStatsBlock,
      lineups: safeArray(fixture?.lineups).length > 0,
      events: rawEvents.length > 0,
      eventLocations,
    },
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function analyzeSoccerTeamStyle(fixtures: any[], teamId: number | string, sampleSize = 6): SoccerTeamStyleReport | { error: string } {
  const requested = clamp(Math.round(Number(sampleSize) || 6), 3, 12);
  const normalizedTeamId = String(teamId);
  const completedFixtures = fixtures.filter(fixture => isCompletedStatus(fixture?.status || fixture?.fixture_status));

  const samples: TeamStyleSample[] = [];
  for (const fixture of completedFixtures) {
    const isHome = String(fixture?.home_team_id ?? '') === normalizedTeamId;
    const isAway = String(fixture?.away_team_id ?? '') === normalizedTeamId;
    if (!isHome && !isAway) continue;

    const inputs = parseMatchInputs(fixture);
    const teamName = isHome ? inputs.homeTeam : inputs.awayTeam;
    const opponent = isHome ? inputs.awayTeam : inputs.homeTeam;
    const teamAttack = isHome ? inputs.homeAttack : inputs.awayAttack;
    const teamPass = isHome ? inputs.homePass : inputs.awayPass;
    const opponentPasses = isHome ? inputs.awayPass.totalPasses : inputs.homePass.totalPasses;
    const profile = buildTeamStyleProfile(teamName, teamAttack, teamPass, opponentPasses);
    const teamGoals = isHome ? parseNumber(fixture?.home_score) : parseNumber(fixture?.away_score);
    const opponentGoals = isHome ? parseNumber(fixture?.away_score) : parseNumber(fixture?.home_score);

    samples.push({
      fixtureId: fixture?.id ?? fixture?.fixture_id ?? 'unknown',
      date: fixture?.fixture_date || fixture?.game_date || fixture?.kickoff || null,
      opponent,
      venue: isHome ? 'home' : 'away',
      result: scoreResult(teamGoals, opponentGoals),
      score: `${teamGoals ?? '?'}-${opponentGoals ?? '?'}`,
      league: fixture?.league_name || fixture?.league?.name || fixture?.league_code || null,
      profile,
    });

    if (samples.length >= requested) break;
  }

  if (samples.length === 0) {
    return { error: `No completed soccer fixtures with style data found for team ${teamId}.` };
  }

  const teamName = samples[0].profile.team;
  const league = samples[0].league;
  const overallAverages = {
    possessionPct: meanNullable(samples.map(sample => sample.profile.circulation.possessionPct)),
    totalPasses: meanNullable(samples.map(sample => sample.profile.circulation.totalPasses)),
    completionPct: meanNullable(samples.map(sample => sample.profile.circulation.completionPct)),
    longBallSharePct: meanNullable(samples.map(sample => sample.profile.progression.longBallSharePct)),
    crossesPer100Passes: meanNullable(samples.map(sample => sample.profile.wideService.crossesPer100Passes)),
    keyPasses: meanNullable(samples.map(sample => sample.profile.chanceCreation.keyPasses)),
    shots: meanNullable(samples.map(sample => sample.profile.chanceCreation.totalShots)),
    shotsOnTarget: meanNullable(samples.map(sample => sample.profile.chanceCreation.shotsOnTarget)),
    shotsInsideBoxSharePct: meanNullable(samples.map(sample => sample.profile.chanceCreation.boxShotSharePct)),
    xg: meanNullable(samples.map(sample => sample.profile.chanceCreation.xg)),
    xgPerShot: meanNullable(samples.map(sample => sample.profile.chanceCreation.xgPerShot)),
    corners: meanNullable(samples.map(sample => sample.profile.setPieces.corners)),
  };

  const circulationBand = describeCirculation(overallAverages.totalPasses, overallAverages.completionPct);
  const directnessBand = describeDirectness(overallAverages.longBallSharePct);
  const wideServiceBand = describeWideService(overallAverages.crossesPer100Passes);
  const chanceCreationBand = describeChanceCreation(
    overallAverages.shots,
    overallAverages.shotsInsideBoxSharePct != null && overallAverages.shots != null
      ? round1((overallAverages.shotsInsideBoxSharePct / 100) * overallAverages.shots)
      : null,
    overallAverages.xg,
    null,
  );

  const tagCounts = new Map<string, number>();
  for (const sample of samples) {
    for (const tag of sample.profile.styleTags) {
      tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
    }
  }
  const styleTags = Array.from(tagCounts.entries())
    .filter(([, count]) => count >= Math.max(2, Math.ceil(samples.length / 3)))
    .sort((a, b) => b[1] - a[1])
    .map(([tag]) => tag);

  const homeMatches = samples.filter(sample => sample.venue === 'home').length;
  const awayMatches = samples.length - homeMatches;

  return {
    teamId,
    team: teamName,
    league,
    matchesAnalyzed: samples.length,
    sampleSizeRequested: requested,
    sampleWindow: `Last ${samples.length} completed matches`,
    overall: {
      circulationBand,
      directnessBand,
      wideServiceBand,
      chanceCreationBand,
      styleTags,
      summary: `${teamName} project as a ${circulationBand}, ${directnessBand} side with ${wideServiceBand} and ${chanceCreationBand} across the last ${samples.length} completed matches.`,
    },
    averages: overallAverages,
    venueSplits: {
      homeMatches,
      awayMatches,
    },
    recentMatches: samples.map(sample => ({
      fixtureId: sample.fixtureId,
      date: sample.date,
      opponent: sample.opponent,
      venue: sample.venue,
      result: sample.result,
      score: sample.score,
      possessionPct: sample.profile.circulation.possessionPct,
      completionPct: sample.profile.circulation.completionPct,
      longBallSharePct: sample.profile.progression.longBallSharePct,
      crossesPer100Passes: sample.profile.wideService.crossesPer100Passes,
      xg: sample.profile.chanceCreation.xg,
      styleTags: sample.profile.styleTags,
    })),
    limitations: [
      'This is driven by recent match statistics, not tracking data or full event-coordinate models.',
      'Wide-vs-central conclusions still rely on crossing and shot-profile proxies unless richer event locations are stored.',
      'Sample quality depends on how many recent fixtures in fixtures_cache include statistics.',
    ],
  };
}

export function compareSoccerTeamStyles(
  first: SoccerTeamStyleReport,
  second: SoccerTeamStyleReport,
): SoccerTeamStyleComparison {
  const normalizeAxis = (value: number | null, cap: number): number | null => {
    if (value == null) return null;
    return Math.max(0, Math.min(100, Math.round((value / cap) * 1000) / 10));
  };

  const visualizations: ChatVisualization[] = [
    {
      id: `soccer-style-radar-${normalizeKey(first.team)}-${normalizeKey(second.team)}`,
      kind: 'radar_compare',
      title: 'Soccer Style Radar',
      subtitle: 'Normalized recent style profile across circulation, directness, service, and chance creation',
      axes: ['Possession', 'Pass Volume', 'Directness', 'Wide Service', 'Chance Volume', 'Chance Quality', 'Box Access', 'Set Pieces'],
      series: [
        {
          name: first.team,
          color: '#c4a35a',
          values: [
            first.averages.possessionPct,
            normalizeAxis(first.averages.totalPasses, 700),
            normalizeAxis(first.averages.longBallSharePct, 25),
            normalizeAxis(first.averages.crossesPer100Passes, 10),
            normalizeAxis(first.averages.shots, 20),
            normalizeAxis(first.averages.xgPerShot, 0.2),
            first.averages.shotsInsideBoxSharePct,
            normalizeAxis(first.averages.corners, 8),
          ],
          fillOpacity: 0.18,
        },
        {
          name: second.team,
          color: '#4a7bd0',
          values: [
            second.averages.possessionPct,
            normalizeAxis(second.averages.totalPasses, 700),
            normalizeAxis(second.averages.longBallSharePct, 25),
            normalizeAxis(second.averages.crossesPer100Passes, 10),
            normalizeAxis(second.averages.shots, 20),
            normalizeAxis(second.averages.xgPerShot, 0.2),
            second.averages.shotsInsideBoxSharePct,
            normalizeAxis(second.averages.corners, 8),
          ],
          fillOpacity: 0.16,
        },
      ],
      maxValue: 100,
      valueFormat: 'percent_0',
      footer: 'These are normalized style intensities from recent matches, not true league percentiles.',
    },
  ];

  const commonTags = first.overall.styleTags.filter(tag => second.overall.styleTags.includes(tag));
  const contrastTags = uniqueStrings([
    ...first.overall.styleTags.filter(tag => !second.overall.styleTags.includes(tag)).map(tag => `${first.team}: ${tag}`),
    ...second.overall.styleTags.filter(tag => !first.overall.styleTags.includes(tag)).map(tag => `${second.team}: ${tag}`),
  ]);

  const circulation = describeComparisonEdge(
    first.team,
    second.team,
    first.averages.totalPasses,
    second.averages.totalPasses,
    true,
    'circulation volume',
    1,
    25,
  );
  const directness = describeComparisonEdge(
    first.team,
    second.team,
    first.averages.longBallSharePct,
    second.averages.longBallSharePct,
    true,
    'directness rate',
    1,
    2,
  );
  const wideService = describeComparisonEdge(
    first.team,
    second.team,
    first.averages.crossesPer100Passes,
    second.averages.crossesPer100Passes,
    true,
    'wide-service rate',
    1,
    1,
  );
  const chanceVolume = describeComparisonEdge(
    first.team,
    second.team,
    first.averages.shots,
    second.averages.shots,
    true,
    'chance volume',
    1,
    1.5,
  );
  const chanceQuality = describeComparisonEdge(
    first.team,
    second.team,
    first.averages.xgPerShot,
    second.averages.xgPerShot,
    true,
    'chance quality',
    2,
    0.03,
  );
  const boxAccess = describeComparisonEdge(
    first.team,
    second.team,
    first.averages.shotsInsideBoxSharePct,
    second.averages.shotsInsideBoxSharePct,
    true,
    'box-access share',
    1,
    5,
  );
  const setPiecePressure = describeComparisonEdge(
    first.team,
    second.team,
    first.averages.corners,
    second.averages.corners,
    true,
    'set-piece pressure',
    1,
    0.8,
  );

  const clashParts: string[] = [];
  if (first.overall.directnessBand !== second.overall.directnessBand) {
    clashParts.push(`${first.team} trend ${first.overall.directnessBand}, while ${second.team} look ${second.overall.directnessBand}.`);
  }
  if (first.overall.wideServiceBand !== second.overall.wideServiceBand) {
    clashParts.push(`${first.team} show ${first.overall.wideServiceBand}; ${second.team} show ${second.overall.wideServiceBand}.`);
  }
  if (first.overall.circulationBand !== second.overall.circulationBand) {
    clashParts.push(`${first.team} profile as ${first.overall.circulationBand}, compared to ${second.team}'s ${second.overall.circulationBand}.`);
  }
  if (clashParts.length === 0 && commonTags.length > 0) {
    clashParts.push(`${first.team} and ${second.team} share a similar style base: ${commonTags.join(', ')}.`);
  }
  if (clashParts.length === 0) {
    clashParts.push(`${first.team} and ${second.team} are hard to separate stylistically from the available recent match stats.`);
  }

  return {
    teams: {
      first,
      second,
    },
    edges: {
      circulation,
      directness,
      wideService,
      chanceVolume,
      chanceQuality,
      boxAccess,
      setPiecePressure,
    },
    stylisticClash: {
      commonTags,
      contrastTags,
      verdict: clashParts.join(' '),
    },
    summary: `${first.team}: ${first.overall.summary} ${second.team}: ${second.overall.summary}`,
    limitations: uniqueStrings([
      ...first.limitations,
      ...second.limitations,
      'Comparison quality depends on recent completed fixtures with populated match statistics for both teams.',
    ]),
    visualizations,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function analyzeSoccerMatchup(
  fixture: any,
  home: SoccerTeamStyleReport,
  away: SoccerTeamStyleReport,
  simulation: PoissonMatchResult | null,
): SoccerMatchupIntelligence {
  const styleComparison = compareSoccerTeamStyles(home, away);
  const over25 = simulation?.overUnder.find(entry => entry.line === 2.5)?.over ?? null;

  return {
    fixtureId: fixture?.id ?? fixture?.fixture_id ?? 'unknown',
    league: fixture?.league_name || fixture?.league?.name || fixture?.league_code || null,
    matchup: `${away.team} @ ${home.team}`,
    kickoff: fixture?.kickoff || fixture?.fixture_date || fixture?.game_date || null,
    status: fixture?.status || fixture?.fixture_status || null,
    teams: {
      home,
      away,
    },
    styleComparison,
    simulation: {
      available: !!simulation,
      homeWinProb: simulation?.homeWinProb ?? null,
      drawProb: simulation?.drawProb ?? null,
      awayWinProb: simulation?.awayWinProb ?? null,
      mostLikelyScore: simulation?.mostLikelyScore ?? null,
      bttsYes: simulation?.bttsYes ?? null,
      over25,
      summary: simulation
        ? `${simulation.homeTeam} win ${simulation.homeWinProb}% | Draw ${simulation.drawProb}% | ${simulation.awayTeam} win ${simulation.awayWinProb}%`
        : 'Poisson simulation unavailable for this fixture.',
    },
    matchupVerdict: {
      controlOutlook: inferControlOutlook(home, away),
      scoringOutlook: inferScoringOutlook(home, away, simulation),
      tacticalClash: styleComparison.stylisticClash.verdict,
      overall: inferOverallMatchupVerdict(home, away, styleComparison, simulation),
    },
    limitations: uniqueStrings([
      ...styleComparison.limitations,
      simulation
        ? 'Scoring outlook comes from league-based Poisson rates and recent style trends, not bookmaker odds or tracking models.'
        : 'Scoring outlook falls back to style trends only because a league-level Poisson simulation was not available.',
    ]),
  };
}
