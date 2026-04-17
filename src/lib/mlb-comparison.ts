import type { ChatVisualization } from '../types';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type JsonLike = any;

type ComparisonGroup = 'hitting' | 'pitching';

interface ResolvedPlayer {
  id: number | null;
  name: string;
  team: string | null;
}

interface ComparisonStat {
  key: string;
  label: string;
  first: number | null;
  second: number | null;
  higherIsBetter: boolean;
  better: 'first' | 'second' | 'even' | 'unclear';
}

export interface MLBPlayerComparisonResult {
  requested: {
    first: string;
    second: string;
    group: ComparisonGroup;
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

function buildSummary(
  firstName: string,
  secondName: string,
  stats: ComparisonStat[],
): string {
  const firstWins = stats.filter(stat => stat.better === 'first').length;
  const secondWins = stats.filter(stat => stat.better === 'second').length;
  const even = stats.filter(stat => stat.better === 'even').length;

  if (firstWins === 0 && secondWins === 0) {
    return `${firstName} and ${secondName} do not have enough overlapping stat coverage for a strong numeric comparison yet.`;
  }

  if (firstWins > secondWins) {
    return `${firstName} leads ${secondName} in ${firstWins} compared categories${even > 0 ? `, with ${even} essentially even` : ''}.`;
  }

  if (secondWins > firstWins) {
    return `${secondName} leads ${firstName} in ${secondWins} compared categories${even > 0 ? `, with ${even} essentially even` : ''}.`;
  }

  return `${firstName} and ${secondName} are tightly matched, splitting the compared categories ${firstWins}-${secondWins}${even > 0 ? ` with ${even} even` : ''}.`;
}

function formatPlayerLabel(name: string, season: number | null): string {
  return season ? `${name} (${season})` : name;
}

function choosePieMetric(
  stats: ComparisonStat[],
  preferredKeys: string[],
): ComparisonStat | null {
  for (const key of preferredKeys) {
    const match = stats.find(stat => stat.key === key && (stat.first ?? 0) + (stat.second ?? 0) > 0);
    if (match) return match;
  }
  return null;
}

function buildPieVisualization(args: {
  id: string;
  title: string;
  subtitle?: string;
  firstName: string;
  firstColor: string;
  firstValue: number;
  secondName: string;
  secondColor: string;
  secondValue: number;
  valueFormat: 'integer' | 'decimal_1' | 'decimal_2' | 'decimal_3' | 'number';
}): ChatVisualization {
  return {
    id: args.id,
    kind: 'pie',
    title: args.title,
    subtitle: args.subtitle,
    slices: [
      { label: args.firstName, value: args.firstValue, color: args.firstColor },
      { label: args.secondName, value: args.secondValue, color: args.secondColor },
    ],
    valueFormat: args.valueFormat,
  };
}

function formatPieChartTitle(label: string): string {
  switch (label) {
    case 'HR':
      return 'Home Run Share';
    case 'RBI':
      return 'RBI Share';
    case 'Runs':
      return 'Runs Share';
    case 'K':
      return 'Strikeout Share';
    case 'IP':
      return 'Innings Share';
    case 'SV':
      return 'Save Share';
    default:
      return `${label} Share`;
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function analyzeMLBPlayerComparison(args: {
  firstRequested: string;
  secondRequested: string;
  group: ComparisonGroup;
  firstLookup: any;
  secondLookup: any;
  firstExpectedStats?: any | null;
  secondExpectedStats?: any | null;
  firstPercentiles?: any | null;
  secondPercentiles?: any | null;
  firstSeason?: number | null;
  secondSeason?: number | null;
}): MLBPlayerComparisonResult {
  const colors = {
    first: '#c4a35a',
    second: '#4a7bd0',
  };

  const firstPlayer = args.firstLookup?.player || {};
  const secondPlayer = args.secondLookup?.player || {};
  const firstStats = args.firstLookup?.seasonStats?.stats || {};
  const secondStats = args.secondLookup?.seasonStats?.stats || {};
  const firstExpected = args.firstExpectedStats && !args.firstExpectedStats.error ? args.firstExpectedStats : null;
  const secondExpected = args.secondExpectedStats && !args.secondExpectedStats.error ? args.secondExpectedStats : null;
  const firstPercentiles = args.firstPercentiles && !args.firstPercentiles.error
    ? args.firstPercentiles.percentiles || args.firstPercentiles
    : null;
  const secondPercentiles = args.secondPercentiles && !args.secondPercentiles.error
    ? args.secondPercentiles.percentiles || args.secondPercentiles
    : null;
  const firstSeason = asNumber(args.firstSeason)
    ?? asNumber(args.firstLookup?.seasonStats?.season)
    ?? asNumber(firstExpected?.season)
    ?? asNumber(args.firstPercentiles?.season);
  const secondSeason = asNumber(args.secondSeason)
    ?? asNumber(args.secondLookup?.seasonStats?.season)
    ?? asNumber(secondExpected?.season)
    ?? asNumber(args.secondPercentiles?.season);

  const firstResolved: ResolvedPlayer = {
    id: asNumber(firstPlayer?.id),
    name: String(firstPlayer?.name || args.firstRequested),
    team: firstPlayer?.team ? String(firstPlayer.team) : null,
  };

  const secondResolved: ResolvedPlayer = {
    id: asNumber(secondPlayer?.id),
    name: String(secondPlayer?.name || args.secondRequested),
    team: secondPlayer?.team ? String(secondPlayer.team) : null,
  };
  const firstDisplayName = formatPlayerLabel(firstResolved.name, firstSeason);
  const secondDisplayName = formatPlayerLabel(secondResolved.name, secondSeason);

  const rawStats: Array<[string, string, number | null, number | null, boolean]> = args.group === 'hitting'
    ? [
        ['avg', 'AVG', asNumber(firstStats.avg), asNumber(secondStats.avg), true],
        ['obp', 'OBP', asNumber(firstStats.obp), asNumber(secondStats.obp), true],
        ['slg', 'SLG', asNumber(firstStats.slg), asNumber(secondStats.slg), true],
        ['ops', 'OPS', asNumber(firstStats.ops), asNumber(secondStats.ops), true],
        ['xBA', 'xBA', asNumber(firstExpected?.xBA), asNumber(secondExpected?.xBA), true],
        ['xSLG', 'xSLG', asNumber(firstExpected?.xSLG), asNumber(secondExpected?.xSLG), true],
        ['xwOBA', 'xwOBA', asNumber(firstExpected?.xwOBA), asNumber(secondExpected?.xwOBA), true],
        ['homeRuns', 'HR', asNumber(firstStats.homeRuns), asNumber(secondStats.homeRuns), true],
        ['rbi', 'RBI', asNumber(firstStats.rbi), asNumber(secondStats.rbi), true],
        ['runs', 'Runs', asNumber(firstStats.runs), asNumber(secondStats.runs), true],
        ['stolenBases', 'SB', asNumber(firstStats.stolenBases), asNumber(secondStats.stolenBases), true],
      ]
    : [
        ['earnedRunAverage', 'ERA', asNumber(firstStats.earnedRunAverage), asNumber(secondStats.earnedRunAverage), false],
        ['whip', 'WHIP', asNumber(firstStats.whip), asNumber(secondStats.whip), false],
        ['xERA', 'xERA', asNumber(firstExpected?.xERA), asNumber(secondExpected?.xERA), false],
        ['xwOBA', 'xwOBA', asNumber(firstExpected?.xwOBA), asNumber(secondExpected?.xwOBA), false],
        ['xBA', 'xBA', asNumber(firstExpected?.xBA), asNumber(secondExpected?.xBA), false],
        ['xSLG', 'xSLG', asNumber(firstExpected?.xSLG), asNumber(secondExpected?.xSLG), false],
        ['strikeOuts', 'K', asNumber(firstStats.strikeOuts), asNumber(secondStats.strikeOuts), true],
        ['inningsPitched', 'IP', asNumber(firstStats.inningsPitched), asNumber(secondStats.inningsPitched), true],
        ['saves', 'SV', asNumber(firstStats.saves), asNumber(secondStats.saves), true],
      ];

  const stats: ComparisonStat[] = rawStats.map(([key, label, first, second, higherIsBetter]) => ({
    key,
    label,
    first,
    second,
    higherIsBetter,
    better: betterValue(first, second, higherIsBetter),
  }));

  const visualizations: ChatVisualization[] = [];

  if (args.group === 'hitting') {
    const percentileRadar = filterChartCategories(
      ['xwOBA', 'xBA', 'xSLG', 'Hard Hit', 'Barrel', 'Bat Speed', 'Sprint'],
      [
        asNumber(firstPercentiles?.xwOBA),
        asNumber(firstPercentiles?.xBA),
        asNumber(firstPercentiles?.xSLG),
        asNumber(firstPercentiles?.hardHitPct),
        asNumber(firstPercentiles?.barrelPct),
        asNumber(firstPercentiles?.batSpeed),
        asNumber(firstPercentiles?.sprintSpeed),
      ],
      [
        asNumber(secondPercentiles?.xwOBA),
        asNumber(secondPercentiles?.xBA),
        asNumber(secondPercentiles?.xSLG),
        asNumber(secondPercentiles?.hardHitPct),
        asNumber(secondPercentiles?.barrelPct),
        asNumber(secondPercentiles?.batSpeed),
        asNumber(secondPercentiles?.sprintSpeed),
      ],
    );
    if (percentileRadar.labels.length >= 3) {
      visualizations.push({
        id: `mlb-hitting-radar-${firstResolved.name}-${secondResolved.name}`,
        kind: 'radar_compare',
        title: 'Statcast Percentile Radar',
        subtitle: 'League-relative quality-of-contact and athletic profile',
        axes: percentileRadar.labels,
        series: [
          { name: firstDisplayName, color: colors.first, values: percentileRadar.firstValues, fillOpacity: 0.18 },
          { name: secondDisplayName, color: colors.second, values: percentileRadar.secondValues, fillOpacity: 0.16 },
        ],
        maxValue: 100,
        valueFormat: 'percent_0',
        footer: 'Percentile values are pulled from Baseball Savant Statcast leaderboards.',
      });
    } else {
      const fallbackRadar = [
        { label: 'AVG', first: asNumber(firstStats.avg), second: asNumber(secondStats.avg) },
        { label: 'OBP', first: asNumber(firstStats.obp), second: asNumber(secondStats.obp) },
        { label: 'SLG', first: asNumber(firstStats.slg), second: asNumber(secondStats.slg) },
        { label: 'OPS', first: asNumber(firstStats.ops), second: asNumber(secondStats.ops) },
        { label: 'xBA', first: asNumber(firstExpected?.xBA), second: asNumber(secondExpected?.xBA) },
        { label: 'xwOBA', first: asNumber(firstExpected?.xwOBA), second: asNumber(secondExpected?.xwOBA) },
      ]
        .map(axis => {
          const [first, second] = normalizePair(axis.first, axis.second);
          return { label: axis.label, first, second };
        })
        .filter(axis => axis.first != null || axis.second != null);

      if (fallbackRadar.length >= 3) {
        visualizations.push({
          id: `mlb-hitting-radar-fallback-${firstResolved.name}-${secondResolved.name}`,
          kind: 'radar_compare',
          title: 'Hitting Profile Radar',
          subtitle: 'Normalized offensive shape from current-season production and expected quality',
          axes: fallbackRadar.map(axis => axis.label),
          series: [
            { name: firstDisplayName, color: colors.first, values: fallbackRadar.map(axis => axis.first), fillOpacity: 0.18 },
            { name: secondDisplayName, color: colors.second, values: fallbackRadar.map(axis => axis.second), fillOpacity: 0.16 },
          ],
          maxValue: 100,
          valueFormat: 'percent_0',
          footer: 'Axes are normalized to the stronger of the two compared hitters when full percentile data is unavailable.',
        });
      }
    }

    const slash = filterChartCategories(
      ['AVG', 'OBP', 'SLG', 'OPS'],
      [asNumber(firstStats.avg), asNumber(firstStats.obp), asNumber(firstStats.slg), asNumber(firstStats.ops)],
      [asNumber(secondStats.avg), asNumber(secondStats.obp), asNumber(secondStats.slg), asNumber(secondStats.ops)],
    );
    if (slash.labels.length > 0) {
      visualizations.push({
        id: `mlb-hitting-slash-${firstResolved.name}-${secondResolved.name}`,
        kind: 'bar',
        title: 'Slash Line Comparison',
        subtitle: `${firstDisplayName} vs ${secondDisplayName}`,
        categories: slash.labels,
        series: [
          { name: firstDisplayName, color: colors.first, values: slash.firstValues },
          { name: secondDisplayName, color: colors.second, values: slash.secondValues },
        ],
        valueFormat: 'decimal_3',
      });
    }

    const expected = filterChartCategories(
      ['xBA', 'xSLG', 'xwOBA'],
      [asNumber(firstExpected?.xBA), asNumber(firstExpected?.xSLG), asNumber(firstExpected?.xwOBA)],
      [asNumber(secondExpected?.xBA), asNumber(secondExpected?.xSLG), asNumber(secondExpected?.xwOBA)],
    );
    if (expected.labels.length > 0) {
      visualizations.push({
        id: `mlb-hitting-expected-${firstResolved.name}-${secondResolved.name}`,
        kind: 'bar',
        title: 'Expected Quality Comparison',
        subtitle: 'Statcast expected outcomes',
        categories: expected.labels,
        series: [
          { name: firstDisplayName, color: colors.first, values: expected.firstValues },
          { name: secondDisplayName, color: colors.second, values: expected.secondValues },
        ],
        valueFormat: 'decimal_3',
      });
    }

    const pieMetric = choosePieMetric(stats, ['homeRuns', 'rbi', 'runs']);
    if (pieMetric && pieMetric.first != null && pieMetric.second != null) {
      visualizations.push(buildPieVisualization({
        id: `mlb-hitting-share-${pieMetric.key}-${firstResolved.name}-${secondResolved.name}`,
        title: formatPieChartTitle(pieMetric.label),
        subtitle: `Share of combined ${pieMetric.label.toLowerCase()} between the two hitters`,
        firstName: firstDisplayName,
        firstColor: colors.first,
        firstValue: pieMetric.first,
        secondName: secondDisplayName,
        secondColor: colors.second,
        secondValue: pieMetric.second,
        valueFormat: 'integer',
      }));
    }

  } else {
    const radar = filterChartCategories(
      ['xERA', 'xwOBA', 'xBA', 'xSLG', 'Whiff', 'Chase', 'K Rate', 'Command'],
      [
        asNumber(firstPercentiles?.xERA),
        asNumber(firstPercentiles?.xwOBA),
        asNumber(firstPercentiles?.xBA),
        asNumber(firstPercentiles?.xSLG),
        asNumber(firstPercentiles?.whiffPct),
        asNumber(firstPercentiles?.chasePct),
        asNumber(firstPercentiles?.kPct),
        asNumber(firstPercentiles?.bbPct),
      ],
      [
        asNumber(secondPercentiles?.xERA),
        asNumber(secondPercentiles?.xwOBA),
        asNumber(secondPercentiles?.xBA),
        asNumber(secondPercentiles?.xSLG),
        asNumber(secondPercentiles?.whiffPct),
        asNumber(secondPercentiles?.chasePct),
        asNumber(secondPercentiles?.kPct),
        asNumber(secondPercentiles?.bbPct),
      ],
    );
    if (radar.labels.length >= 3) {
      visualizations.push({
        id: `mlb-pitching-radar-${firstResolved.name}-${secondResolved.name}`,
        kind: 'radar_compare',
        title: 'Pitching Percentile Radar',
        subtitle: 'League-relative run-prevention, bat-missing, and command shape',
        axes: radar.labels,
        series: [
          { name: firstDisplayName, color: colors.first, values: radar.firstValues, fillOpacity: 0.18 },
          { name: secondDisplayName, color: colors.second, values: radar.secondValues, fillOpacity: 0.16 },
        ],
        maxValue: 100,
        valueFormat: 'percent_0',
        footer: 'Percentile values are pulled from Baseball Savant Statcast leaderboards.',
      });
    }

    const prevention = filterChartCategories(
      ['ERA', 'WHIP', 'xERA'],
      [asNumber(firstStats.earnedRunAverage), asNumber(firstStats.whip), asNumber(firstExpected?.xERA)],
      [asNumber(secondStats.earnedRunAverage), asNumber(secondStats.whip), asNumber(secondExpected?.xERA)],
    );
    if (prevention.labels.length > 0) {
      visualizations.push({
        id: `mlb-pitching-prevention-${firstResolved.name}-${secondResolved.name}`,
        kind: 'bar',
        title: 'Run Prevention Comparison',
        subtitle: 'Lower is better',
        categories: prevention.labels,
        series: [
          { name: firstDisplayName, color: colors.first, values: prevention.firstValues },
          { name: secondDisplayName, color: colors.second, values: prevention.secondValues },
        ],
        valueFormat: 'decimal_2',
      });
    }

    const contact = filterChartCategories(
      ['xwOBA', 'xBA', 'xSLG'],
      [asNumber(firstExpected?.xwOBA), asNumber(firstExpected?.xBA), asNumber(firstExpected?.xSLG)],
      [asNumber(secondExpected?.xwOBA), asNumber(secondExpected?.xBA), asNumber(secondExpected?.xSLG)],
    );
    if (contact.labels.length > 0) {
      visualizations.push({
        id: `mlb-pitching-contact-${firstResolved.name}-${secondResolved.name}`,
        kind: 'bar',
        title: 'Expected Contact Suppression',
        subtitle: 'Lower is better',
        categories: contact.labels,
        series: [
          { name: firstDisplayName, color: colors.first, values: contact.firstValues },
          { name: secondDisplayName, color: colors.second, values: contact.secondValues },
        ],
        valueFormat: 'decimal_3',
      });
    }

    const pieMetric = choosePieMetric(stats, ['strikeOuts', 'inningsPitched', 'saves']);
    if (pieMetric && pieMetric.first != null && pieMetric.second != null) {
      visualizations.push(buildPieVisualization({
        id: `mlb-pitching-share-${pieMetric.key}-${firstResolved.name}-${secondResolved.name}`,
        title: formatPieChartTitle(pieMetric.label),
        subtitle: `Share of combined ${pieMetric.label.toLowerCase()} between the two pitchers`,
        firstName: firstDisplayName,
        firstColor: colors.first,
        firstValue: pieMetric.first,
        secondName: secondDisplayName,
        secondColor: colors.second,
        secondValue: pieMetric.second,
        valueFormat: pieMetric.key === 'inningsPitched' ? 'decimal_1' : 'integer',
      }));
    }

    const volume = filterChartCategories(
      ['K', 'IP', 'SV'],
      [asNumber(firstStats.strikeOuts), asNumber(firstStats.inningsPitched), asNumber(firstStats.saves)],
      [asNumber(secondStats.strikeOuts), asNumber(secondStats.inningsPitched), asNumber(secondStats.saves)],
    );
    if (volume.labels.length > 0) {
      visualizations.push({
        id: `mlb-pitching-volume-${firstResolved.name}-${secondResolved.name}`,
        kind: 'bar',
        title: 'Workload and Results',
        subtitle: 'Season totals',
        categories: volume.labels,
        series: [
          { name: firstDisplayName, color: colors.first, values: volume.firstValues },
          { name: secondDisplayName, color: colors.second, values: volume.secondValues },
        ],
        valueFormat: 'integer',
      });
    }
  }

  const warnings = [
    args.firstLookup?.warning ? String(args.firstLookup.warning) : null,
    args.secondLookup?.warning ? String(args.secondLookup.warning) : null,
    args.firstExpectedStats?.error ? `${firstResolved.name} expected stats unavailable: ${args.firstExpectedStats.error}` : null,
    args.secondExpectedStats?.error ? `${secondResolved.name} expected stats unavailable: ${args.secondExpectedStats.error}` : null,
    args.firstPercentiles?.error ? `${firstResolved.name} percentile data unavailable: ${args.firstPercentiles.error}` : null,
    args.secondPercentiles?.error ? `${secondResolved.name} percentile data unavailable: ${args.secondPercentiles.error}` : null,
  ].filter(Boolean) as string[];

  return {
    requested: {
      first: args.firstRequested,
      second: args.secondRequested,
      group: args.group,
      firstSeason,
      secondSeason,
    },
    players: {
      first: firstResolved,
      second: secondResolved,
    },
    chartsAvailable: visualizations.length > 0,
    summary: buildSummary(firstDisplayName, secondDisplayName, stats),
    stats,
    visualizations,
    warnings,
  };
}
