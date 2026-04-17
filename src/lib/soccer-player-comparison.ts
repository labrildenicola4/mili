import type { ChatVisualization } from '../types';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type JsonLike = any;

interface SoccerPlayerComparisonStat {
  key: string;
  label: string;
  first: number | null;
  second: number | null;
  higherIsBetter: boolean;
  better: 'first' | 'second' | 'even' | 'unclear';
}

interface ResolvedSoccerPlayer {
  id: string | null;
  name: string;
  team: string | null;
  position: string | null;
  season: number | null;
  matches: number | null;
  minutes: number | null;
}

export interface SoccerPlayerComparisonResult {
  requested: {
    first: string;
    second: string;
    firstSeason: number | null;
    secondSeason: number | null;
  };
  players: {
    first: ResolvedSoccerPlayer;
    second: ResolvedSoccerPlayer;
  };
  chartsAvailable: boolean;
  summary: string;
  stats: SoccerPlayerComparisonStat[];
  visualizations: ChatVisualization[];
  warnings: string[];
}

function asNumber(value: JsonLike): number | null {
  if (value == null || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function per90(total: number | null, minutes: number | null): number | null {
  if (total == null || minutes == null || minutes <= 0) return null;
  return round2((total / minutes) * 90);
}

function betterValue(
  first: number | null,
  second: number | null,
  higherIsBetter: boolean,
): SoccerPlayerComparisonStat['better'] {
  if (first == null || second == null) return 'unclear';
  if (Math.abs(first - second) < 0.0001) return 'even';
  if (higherIsBetter) return first > second ? 'first' : 'second';
  return first < second ? 'first' : 'second';
}

function filterChartCategories(
  labels: string[],
  firstValues: Array<number | null>,
  secondValues: Array<number | null>,
): { labels: string[]; firstValues: Array<number | null>; secondValues: Array<number | null> } {
  const filtered = labels
    .map((label, index) => ({
      label,
      first: firstValues[index] ?? null,
      second: secondValues[index] ?? null,
    }))
    .filter(item => item.first != null || item.second != null);

  return {
    labels: filtered.map(item => item.label),
    firstValues: filtered.map(item => item.first),
    secondValues: filtered.map(item => item.second),
  };
}

function normalizePair(first: number | null, second: number | null): [number | null, number | null] {
  if (first == null && second == null) return [null, null];
  const maxValue = Math.max(first ?? 0, second ?? 0);
  if (maxValue <= 0) return [0, 0];
  return [
    first == null ? null : round1((first / maxValue) * 100),
    second == null ? null : round1((second / maxValue) * 100),
  ];
}

function formatPlayerLabel(name: string, season: number | null): string {
  return season ? `${name} (${season})` : name;
}

function compareGroup(firstValues: Array<number | null>, secondValues: Array<number | null>): 'first' | 'second' | 'even' | 'unclear' {
  let firstWins = 0;
  let secondWins = 0;

  for (let index = 0; index < firstValues.length; index += 1) {
    const result = betterValue(firstValues[index], secondValues[index], true);
    if (result === 'first') firstWins += 1;
    if (result === 'second') secondWins += 1;
  }

  if (firstWins === 0 && secondWins === 0) return 'unclear';
  if (firstWins === secondWins) return 'even';
  return firstWins > secondWins ? 'first' : 'second';
}

function buildSummary(
  firstName: string,
  secondName: string,
  stats: SoccerPlayerComparisonStat[],
  threatWinner: 'first' | 'second' | 'even' | 'unclear',
  creationWinner: 'first' | 'second' | 'even' | 'unclear',
  involvementWinner: 'first' | 'second' | 'even' | 'unclear',
): string {
  const firstWins = stats.filter(stat => stat.better === 'first').length;
  const secondWins = stats.filter(stat => stat.better === 'second').length;
  const even = stats.filter(stat => stat.better === 'even').length;

  const leadSentence = firstWins === secondWins
    ? `${firstName} and ${secondName} are tightly matched, splitting the compared categories ${firstWins}-${secondWins}${even > 0 ? ` with ${even} even` : ''}.`
    : firstWins > secondWins
      ? `${firstName} leads ${secondName} in ${firstWins} of the compared categories${even > 0 ? `, with ${even} basically even` : ''}.`
      : `${secondName} leads ${firstName} in ${secondWins} of the compared categories${even > 0 ? `, with ${even} basically even` : ''}.`;

  const angleParts: string[] = [];
  if (threatWinner === 'first') angleParts.push(`${firstName} carries more direct goal threat.`);
  if (threatWinner === 'second') angleParts.push(`${secondName} carries more direct goal threat.`);
  if (creationWinner === 'first') angleParts.push(`${firstName} offers the stronger chance-creation profile.`);
  if (creationWinner === 'second') angleParts.push(`${secondName} offers the stronger chance-creation profile.`);
  if (involvementWinner === 'first') angleParts.push(`${firstName} is more involved in buildup and attacking chains.`);
  if (involvementWinner === 'second') angleParts.push(`${secondName} is more involved in buildup and attacking chains.`);

  return angleParts.length > 0 ? `${leadSentence} ${angleParts.join(' ')}` : leadSentence;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function analyzeSoccerPlayerComparison(args: {
  firstRequested: string;
  secondRequested: string;
  firstProfile: any;
  secondProfile: any;
  firstSeason?: number | null;
  secondSeason?: number | null;
}): SoccerPlayerComparisonResult {
  const colors = {
    first: '#c4a35a',
    second: '#4a7bd0',
  };

  const firstStats = args.firstProfile?.seasonStats || {};
  const secondStats = args.secondProfile?.seasonStats || {};

  const firstMinutes = asNumber(args.firstProfile?.minutes);
  const secondMinutes = asNumber(args.secondProfile?.minutes);
  const firstMatches = asNumber(args.firstProfile?.matches);
  const secondMatches = asNumber(args.secondProfile?.matches);
  const firstSeason = asNumber(args.firstSeason) ?? asNumber(args.firstProfile?.season);
  const secondSeason = asNumber(args.secondSeason) ?? asNumber(args.secondProfile?.season);

  const firstResolved: ResolvedSoccerPlayer = {
    id: args.firstProfile?.player?.id ? String(args.firstProfile.player.id) : null,
    name: String(args.firstProfile?.player?.name || args.firstRequested),
    team: args.firstProfile?.player?.team ? String(args.firstProfile.player.team) : null,
    position: args.firstProfile?.player?.position ? String(args.firstProfile.player.position) : null,
    season: firstSeason,
    matches: firstMatches,
    minutes: firstMinutes,
  };

  const secondResolved: ResolvedSoccerPlayer = {
    id: args.secondProfile?.player?.id ? String(args.secondProfile.player.id) : null,
    name: String(args.secondProfile?.player?.name || args.secondRequested),
    team: args.secondProfile?.player?.team ? String(args.secondProfile.player.team) : null,
    position: args.secondProfile?.player?.position ? String(args.secondProfile.player.position) : null,
    season: secondSeason,
    matches: secondMatches,
    minutes: secondMinutes,
  };

  const firstDisplayName = formatPlayerLabel(firstResolved.name, firstResolved.season);
  const secondDisplayName = formatPlayerLabel(secondResolved.name, secondResolved.season);

  const metrics = {
    first: {
      goals: asNumber(firstStats.goals),
      xG: asNumber(firstStats.xG),
      assists: asNumber(firstStats.assists),
      xA: asNumber(firstStats.xA),
      shots: asNumber(firstStats.shots),
      keyPasses: asNumber(firstStats.keyPasses),
      xGChain: asNumber(firstStats.xGChain),
      xGBuildup: asNumber(firstStats.xGBuildup),
      xGPer90: asNumber(firstStats.xGPer90),
      xAPer90: asNumber(firstStats.xAPer90),
      shotsPer90: per90(asNumber(firstStats.shots), firstMinutes),
      keyPassesPer90: per90(asNumber(firstStats.keyPasses), firstMinutes),
      xGChainPer90: per90(asNumber(firstStats.xGChain), firstMinutes),
      xGBuildupPer90: per90(asNumber(firstStats.xGBuildup), firstMinutes),
    },
    second: {
      goals: asNumber(secondStats.goals),
      xG: asNumber(secondStats.xG),
      assists: asNumber(secondStats.assists),
      xA: asNumber(secondStats.xA),
      shots: asNumber(secondStats.shots),
      keyPasses: asNumber(secondStats.keyPasses),
      xGChain: asNumber(secondStats.xGChain),
      xGBuildup: asNumber(secondStats.xGBuildup),
      xGPer90: asNumber(secondStats.xGPer90),
      xAPer90: asNumber(secondStats.xAPer90),
      shotsPer90: per90(asNumber(secondStats.shots), secondMinutes),
      keyPassesPer90: per90(asNumber(secondStats.keyPasses), secondMinutes),
      xGChainPer90: per90(asNumber(secondStats.xGChain), secondMinutes),
      xGBuildupPer90: per90(asNumber(secondStats.xGBuildup), secondMinutes),
    },
  };

  const rawStats: Array<[string, string, number | null, number | null, boolean]> = [
    ['goals', 'Goals', metrics.first.goals, metrics.second.goals, true],
    ['xG', 'xG', metrics.first.xG, metrics.second.xG, true],
    ['assists', 'Assists', metrics.first.assists, metrics.second.assists, true],
    ['xA', 'xA', metrics.first.xA, metrics.second.xA, true],
    ['shots', 'Shots', metrics.first.shots, metrics.second.shots, true],
    ['keyPasses', 'Key Passes', metrics.first.keyPasses, metrics.second.keyPasses, true],
    ['xGPer90', 'xG/90', metrics.first.xGPer90, metrics.second.xGPer90, true],
    ['xAPer90', 'xA/90', metrics.first.xAPer90, metrics.second.xAPer90, true],
    ['shotsPer90', 'Shots/90', metrics.first.shotsPer90, metrics.second.shotsPer90, true],
    ['keyPassesPer90', 'Key Passes/90', metrics.first.keyPassesPer90, metrics.second.keyPassesPer90, true],
    ['xGChainPer90', 'xGChain/90', metrics.first.xGChainPer90, metrics.second.xGChainPer90, true],
    ['xGBuildupPer90', 'xGBuildup/90', metrics.first.xGBuildupPer90, metrics.second.xGBuildupPer90, true],
  ];

  const stats: SoccerPlayerComparisonStat[] = rawStats.map(([key, label, first, second, higherIsBetter]) => ({
    key,
    label,
    first,
    second,
    higherIsBetter,
    better: betterValue(first, second, higherIsBetter),
  }));

  const threatWinner = compareGroup(
    [metrics.first.goals, metrics.first.xG, metrics.first.xGPer90, metrics.first.shotsPer90],
    [metrics.second.goals, metrics.second.xG, metrics.second.xGPer90, metrics.second.shotsPer90],
  );
  const creationWinner = compareGroup(
    [metrics.first.assists, metrics.first.xA, metrics.first.xAPer90, metrics.first.keyPassesPer90],
    [metrics.second.assists, metrics.second.xA, metrics.second.xAPer90, metrics.second.keyPassesPer90],
  );
  const involvementWinner = compareGroup(
    [metrics.first.xGChainPer90, metrics.first.xGBuildupPer90],
    [metrics.second.xGChainPer90, metrics.second.xGBuildupPer90],
  );

  const radarAxes = [
    { label: 'xG/90', first: metrics.first.xGPer90, second: metrics.second.xGPer90 },
    { label: 'xA/90', first: metrics.first.xAPer90, second: metrics.second.xAPer90 },
    { label: 'Shots/90', first: metrics.first.shotsPer90, second: metrics.second.shotsPer90 },
    { label: 'Key Passes/90', first: metrics.first.keyPassesPer90, second: metrics.second.keyPassesPer90 },
    { label: 'xGChain/90', first: metrics.first.xGChainPer90, second: metrics.second.xGChainPer90 },
    { label: 'xGBuildup/90', first: metrics.first.xGBuildupPer90, second: metrics.second.xGBuildupPer90 },
  ];

  const normalizedRadar = radarAxes
    .map(axis => {
      const [first, second] = normalizePair(axis.first, axis.second);
      return { label: axis.label, first, second };
    })
    .filter(axis => axis.first != null || axis.second != null);

  const visualizations: ChatVisualization[] = [];

  if (normalizedRadar.length >= 3) {
    visualizations.push({
      id: `soccer-player-radar-${firstResolved.name}-${secondResolved.name}`,
      kind: 'radar_compare',
      title: 'Per-90 Profile Comparison',
      subtitle: 'Normalized attacking, creation, and buildup shape',
      axes: normalizedRadar.map(axis => axis.label),
      series: [
        {
          name: firstDisplayName,
          color: colors.first,
          values: normalizedRadar.map(axis => axis.first),
          fillOpacity: 0.18,
        },
        {
          name: secondDisplayName,
          color: colors.second,
          values: normalizedRadar.map(axis => axis.second),
          fillOpacity: 0.16,
        },
      ],
      maxValue: 100,
      valueFormat: 'percent_0',
      footer: 'Axes are normalized to the better of the two compared seasons, not league percentiles.',
    });
  }

  const expectedOutput = filterChartCategories(
    ['xG', 'xA', 'xG/90', 'xA/90'],
    [metrics.first.xG, metrics.first.xA, metrics.first.xGPer90, metrics.first.xAPer90],
    [metrics.second.xG, metrics.second.xA, metrics.second.xGPer90, metrics.second.xAPer90],
  );
  if (expectedOutput.labels.length > 0) {
    visualizations.push({
      id: `soccer-player-expected-${firstResolved.name}-${secondResolved.name}`,
      kind: 'bar',
      title: 'Expected Output Comparison',
      subtitle: 'Chance threat and creation',
      categories: expectedOutput.labels,
      series: [
        { name: firstDisplayName, color: colors.first, values: expectedOutput.firstValues },
        { name: secondDisplayName, color: colors.second, values: expectedOutput.secondValues },
      ],
      valueFormat: 'decimal_2',
    });
  }

  const counting = filterChartCategories(
    ['Goals', 'Assists', 'Shots', 'Key Passes'],
    [metrics.first.goals, metrics.first.assists, metrics.first.shots, metrics.first.keyPasses],
    [metrics.second.goals, metrics.second.assists, metrics.second.shots, metrics.second.keyPasses],
  );
  if (counting.labels.length > 0) {
    visualizations.push({
      id: `soccer-player-counting-${firstResolved.name}-${secondResolved.name}`,
      kind: 'bar',
      title: 'Season Volume Comparison',
      subtitle: 'Raw attacking output',
      categories: counting.labels,
      series: [
        { name: firstDisplayName, color: colors.first, values: counting.firstValues },
        { name: secondDisplayName, color: colors.second, values: counting.secondValues },
      ],
      valueFormat: 'integer',
    });
  }

  const buildup = filterChartCategories(
    ['Shots/90', 'Key Passes/90', 'xGChain/90', 'xGBuildup/90'],
    [metrics.first.shotsPer90, metrics.first.keyPassesPer90, metrics.first.xGChainPer90, metrics.first.xGBuildupPer90],
    [metrics.second.shotsPer90, metrics.second.keyPassesPer90, metrics.second.xGChainPer90, metrics.second.xGBuildupPer90],
  );
  if (buildup.labels.length > 0) {
    visualizations.push({
      id: `soccer-player-buildup-${firstResolved.name}-${secondResolved.name}`,
      kind: 'bar',
      title: 'Per-90 Involvement Comparison',
      subtitle: 'Volume adjusted for minutes played',
      categories: buildup.labels,
      series: [
        { name: firstDisplayName, color: colors.first, values: buildup.firstValues },
        { name: secondDisplayName, color: colors.second, values: buildup.secondValues },
      ],
      valueFormat: 'decimal_2',
    });
  }

  const warnings = [
    args.firstProfile?.resolution?.warning ? String(args.firstProfile.resolution.warning) : null,
    args.secondProfile?.resolution?.warning ? String(args.secondProfile.resolution.warning) : null,
    firstMinutes != null && firstMinutes < 600 ? `${firstDisplayName} sample is only ${Math.round(firstMinutes)} minutes, so per-90 comparisons need extra caution.` : null,
    secondMinutes != null && secondMinutes < 600 ? `${secondDisplayName} sample is only ${Math.round(secondMinutes)} minutes, so per-90 comparisons need extra caution.` : null,
  ].filter(Boolean) as string[];

  return {
    requested: {
      first: args.firstRequested,
      second: args.secondRequested,
      firstSeason,
      secondSeason,
    },
    players: {
      first: firstResolved,
      second: secondResolved,
    },
    chartsAvailable: visualizations.length > 0,
    summary: buildSummary(firstDisplayName, secondDisplayName, stats, threatWinner, creationWinner, involvementWinner),
    stats,
    visualizations,
    warnings,
  };
}
