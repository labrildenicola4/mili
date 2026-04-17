import type { ChatVisualization } from '../types';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type JsonLike = any;

interface ComparisonStat {
  key: string;
  label: string;
  first: number | null;
  second: number | null;
  higherIsBetter: boolean;
  better: 'first' | 'second' | 'even' | 'unclear';
}

interface ResolvedPlayer {
  id: string | null;
  name: string;
  team: string | null;
  position: string | null;
}

export interface NBAPlayerComparisonResult {
  requested: {
    first: string;
    second: string;
    firstSeason: number | null;
    secondSeason: number | null;
  };
  players: {
    first: ResolvedPlayer;
    second: ResolvedPlayer;
  };
  chartsAvailable: boolean;
  summary: string;
  stats: ComparisonStat[];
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

function betterValue(first: number | null, second: number | null, higherIsBetter: boolean): ComparisonStat['better'] {
  if (first == null || second == null) return 'unclear';
  if (Math.abs(first - second) < 0.0001) return 'even';
  if (higherIsBetter) return first > second ? 'first' : 'second';
  return first < second ? 'first' : 'second';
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
  stats: ComparisonStat[],
  scoringWinner: 'first' | 'second' | 'even' | 'unclear',
  creationWinner: 'first' | 'second' | 'even' | 'unclear',
  defenseWinner: 'first' | 'second' | 'even' | 'unclear',
): string {
  const firstWins = stats.filter(stat => stat.better === 'first').length;
  const secondWins = stats.filter(stat => stat.better === 'second').length;
  const even = stats.filter(stat => stat.better === 'even').length;

  const leadSentence = firstWins === secondWins
    ? `${firstName} and ${secondName} are close overall, splitting the compared categories ${firstWins}-${secondWins}${even > 0 ? ` with ${even} even` : ''}.`
    : firstWins > secondWins
      ? `${firstName} leads ${secondName} in ${firstWins} of the compared NBA categories${even > 0 ? `, with ${even} basically even` : ''}.`
      : `${secondName} leads ${firstName} in ${secondWins} of the compared NBA categories${even > 0 ? `, with ${even} basically even` : ''}.`;

  const angleParts: string[] = [];
  if (scoringWinner === 'first') angleParts.push(`${firstName} carries the stronger scoring load.`);
  if (scoringWinner === 'second') angleParts.push(`${secondName} carries the stronger scoring load.`);
  if (creationWinner === 'first') angleParts.push(`${firstName} brings more playmaking creation.`);
  if (creationWinner === 'second') angleParts.push(`${secondName} brings more playmaking creation.`);
  if (defenseWinner === 'first') angleParts.push(`${firstName} shows the better steal-block defensive shape.`);
  if (defenseWinner === 'second') angleParts.push(`${secondName} shows the better steal-block defensive shape.`);

  return angleParts.length > 0 ? `${leadSentence} ${angleParts.join(' ')}` : leadSentence;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function analyzeNBAPlayerComparison(args: {
  firstRequested: string;
  secondRequested: string;
  firstLookup: any;
  secondLookup: any;
  firstSeason?: number | null;
  secondSeason?: number | null;
}): NBAPlayerComparisonResult {
  const colors = {
    first: '#c4a35a',
    second: '#4a7bd0',
  };

  const firstStats = args.firstLookup?.seasonStats?.stats || {};
  const secondStats = args.secondLookup?.seasonStats?.stats || {};
  const firstSeason = asNumber(args.firstSeason) ?? asNumber(args.firstLookup?.seasonStats?.season);
  const secondSeason = asNumber(args.secondSeason) ?? asNumber(args.secondLookup?.seasonStats?.season);

  const firstResolved: ResolvedPlayer = {
    id: args.firstLookup?.player?.id ? String(args.firstLookup.player.id) : null,
    name: String(args.firstLookup?.player?.name || args.firstRequested),
    team: args.firstLookup?.player?.team ? String(args.firstLookup.player.team) : null,
    position: args.firstLookup?.player?.position ? String(args.firstLookup.player.position) : null,
  };

  const secondResolved: ResolvedPlayer = {
    id: args.secondLookup?.player?.id ? String(args.secondLookup.player.id) : null,
    name: String(args.secondLookup?.player?.name || args.secondRequested),
    team: args.secondLookup?.player?.team ? String(args.secondLookup.player.team) : null,
    position: args.secondLookup?.player?.position ? String(args.secondLookup.player.position) : null,
  };

  const firstDisplayName = formatPlayerLabel(firstResolved.name, firstSeason);
  const secondDisplayName = formatPlayerLabel(secondResolved.name, secondSeason);

  const rawStats: Array<[string, string, number | null, number | null, boolean]> = [
    ['points', 'PTS', asNumber(firstStats.points), asNumber(secondStats.points), true],
    ['rebounds', 'REB', asNumber(firstStats.rebounds), asNumber(secondStats.rebounds), true],
    ['assists', 'AST', asNumber(firstStats.assists), asNumber(secondStats.assists), true],
    ['steals', 'STL', asNumber(firstStats.steals), asNumber(secondStats.steals), true],
    ['blocks', 'BLK', asNumber(firstStats.blocks), asNumber(secondStats.blocks), true],
    ['turnovers', 'TOV', asNumber(firstStats.turnovers), asNumber(secondStats.turnovers), false],
    ['minutes', 'MIN', asNumber(firstStats.minutes), asNumber(secondStats.minutes), true],
    ['threePointersMade', '3PM', asNumber(firstStats.threePointersMade), asNumber(secondStats.threePointersMade), true],
    ['fieldGoalPct', 'FG%', asNumber(firstStats.fieldGoalPct), asNumber(secondStats.fieldGoalPct), true],
    ['threePointPct', '3P%', asNumber(firstStats.threePointPct), asNumber(secondStats.threePointPct), true],
    ['freeThrowPct', 'FT%', asNumber(firstStats.freeThrowPct), asNumber(secondStats.freeThrowPct), true],
  ];

  const stats: ComparisonStat[] = rawStats.map(([key, label, first, second, higherIsBetter]) => ({
    key,
    label,
    first,
    second,
    higherIsBetter,
    better: betterValue(first, second, higherIsBetter),
  }));

  const scoringWinner = compareGroup(
    [asNumber(firstStats.points), asNumber(firstStats.threePointersMade), asNumber(firstStats.fieldGoalPct), asNumber(firstStats.threePointPct)],
    [asNumber(secondStats.points), asNumber(secondStats.threePointersMade), asNumber(secondStats.fieldGoalPct), asNumber(secondStats.threePointPct)],
  );
  const creationWinner = compareGroup(
    [asNumber(firstStats.assists), asNumber(firstStats.minutes)],
    [asNumber(secondStats.assists), asNumber(secondStats.minutes)],
  );
  const defenseWinner = compareGroup(
    [asNumber(firstStats.steals), asNumber(firstStats.blocks), asNumber(firstStats.rebounds)],
    [asNumber(secondStats.steals), asNumber(secondStats.blocks), asNumber(secondStats.rebounds)],
  );

  const radarAxesRaw = [
    { label: 'PTS', first: asNumber(firstStats.points), second: asNumber(secondStats.points) },
    { label: 'REB', first: asNumber(firstStats.rebounds), second: asNumber(secondStats.rebounds) },
    { label: 'AST', first: asNumber(firstStats.assists), second: asNumber(secondStats.assists) },
    { label: 'STL', first: asNumber(firstStats.steals), second: asNumber(secondStats.steals) },
    { label: 'BLK', first: asNumber(firstStats.blocks), second: asNumber(secondStats.blocks) },
    { label: '3PM', first: asNumber(firstStats.threePointersMade), second: asNumber(secondStats.threePointersMade) },
    { label: 'MIN', first: asNumber(firstStats.minutes), second: asNumber(secondStats.minutes) },
  ];

  const radarAxes = radarAxesRaw
    .map(axis => {
      const [first, second] = normalizePair(axis.first, axis.second);
      return { label: axis.label, first, second };
    })
    .filter(axis => axis.first != null || axis.second != null);

  const visualizations: ChatVisualization[] = [];

  if (radarAxes.length >= 4) {
    visualizations.push({
      id: `nba-player-radar-${firstResolved.name}-${secondResolved.name}`,
      kind: 'radar_compare',
      title: 'NBA Skill Profile',
      subtitle: 'Normalized box-score shape across scoring, creation, and activity',
      axes: radarAxes.map(axis => axis.label),
      series: [
        { name: firstDisplayName, color: colors.first, values: radarAxes.map(axis => axis.first), fillOpacity: 0.18 },
        { name: secondDisplayName, color: colors.second, values: radarAxes.map(axis => axis.second), fillOpacity: 0.16 },
      ],
      maxValue: 100,
      valueFormat: 'percent_0',
      footer: 'Axes are normalized to the better of the two compared seasons, not league percentiles.',
    });
  }

  const production = filterChartCategories(
    ['PTS', 'REB', 'AST', 'STL', 'BLK', '3PM'],
    [
      asNumber(firstStats.points),
      asNumber(firstStats.rebounds),
      asNumber(firstStats.assists),
      asNumber(firstStats.steals),
      asNumber(firstStats.blocks),
      asNumber(firstStats.threePointersMade),
    ],
    [
      asNumber(secondStats.points),
      asNumber(secondStats.rebounds),
      asNumber(secondStats.assists),
      asNumber(secondStats.steals),
      asNumber(secondStats.blocks),
      asNumber(secondStats.threePointersMade),
    ],
  );
  if (production.labels.length > 0) {
    visualizations.push({
      id: `nba-player-production-${firstResolved.name}-${secondResolved.name}`,
      kind: 'bar',
      title: 'Per-Game Production Comparison',
      subtitle: 'Core box-score output',
      categories: production.labels,
      series: [
        { name: firstDisplayName, color: colors.first, values: production.firstValues },
        { name: secondDisplayName, color: colors.second, values: production.secondValues },
      ],
      valueFormat: 'decimal_1',
    });
  }

  const efficiency = filterChartCategories(
    ['FG%', '3P%', 'FT%'],
    [asNumber(firstStats.fieldGoalPct), asNumber(firstStats.threePointPct), asNumber(firstStats.freeThrowPct)],
    [asNumber(secondStats.fieldGoalPct), asNumber(secondStats.threePointPct), asNumber(secondStats.freeThrowPct)],
  );
  if (efficiency.labels.length > 0) {
    visualizations.push({
      id: `nba-player-efficiency-${firstResolved.name}-${secondResolved.name}`,
      kind: 'bar',
      title: 'Shooting Efficiency Comparison',
      subtitle: 'Season percentages',
      categories: efficiency.labels,
      series: [
        { name: firstDisplayName, color: colors.first, values: efficiency.firstValues },
        { name: secondDisplayName, color: colors.second, values: efficiency.secondValues },
      ],
      valueFormat: 'percent_0',
    });
  }

  const workload = filterChartCategories(
    ['MIN', 'TOV'],
    [asNumber(firstStats.minutes), asNumber(firstStats.turnovers)],
    [asNumber(secondStats.minutes), asNumber(secondStats.turnovers)],
  );
  if (workload.labels.length > 0) {
    visualizations.push({
      id: `nba-player-workload-${firstResolved.name}-${secondResolved.name}`,
      kind: 'bar',
      title: 'Load and Possession Cost',
      subtitle: 'Minutes are higher-better context; turnovers are raw volume',
      categories: workload.labels,
      series: [
        { name: firstDisplayName, color: colors.first, values: workload.firstValues },
        { name: secondDisplayName, color: colors.second, values: workload.secondValues },
      ],
      valueFormat: 'decimal_1',
    });
  }

  const warnings = [
    args.firstLookup?.resolution?.warning ? String(args.firstLookup.resolution.warning) : null,
    args.secondLookup?.resolution?.warning ? String(args.secondLookup.resolution.warning) : null,
    args.firstLookup?.warning ? `${firstDisplayName}: ${args.firstLookup.warning}` : null,
    args.secondLookup?.warning ? `${secondDisplayName}: ${args.secondLookup.warning}` : null,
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
    summary: buildSummary(firstDisplayName, secondDisplayName, stats, scoringWinner, creationWinner, defenseWinner),
    stats,
    visualizations,
    warnings,
  };
}
