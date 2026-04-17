// MLB hitter intelligence
// Turns MLB Stats API season stats + Statcast expected stats/percentiles
// into a single contact-quality profile for chat.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type JsonLike = any;

export interface MLBHitterContactProfile {
  requestedName: string;
  player: {
    id: number | null;
    name: string;
    team: string | null;
    bats: string | null;
    age: number | null;
    active: boolean | null;
  };
  production: {
    plateAppearances: number | null;
    avg: number | null;
    obp: number | null;
    slg: number | null;
    ops: number | null;
    homeRuns: number | null;
    rbi: number | null;
    hits: number | null;
    runs: number | null;
    walks: number | null;
    strikeouts: number | null;
    stolenBases: number | null;
  };
  expected: {
    xBA: number | null;
    xSLG: number | null;
    xwOBA: number | null;
    baDiff: number | null;
    slgDiff: number | null;
    wobaDiff: number | null;
    luckAnalysis: string | null;
  };
  contactQuality: {
    score: number | null;
    band: string;
    percentiles: {
      exitVelocity: number | null;
      hardHitPct: number | null;
      barrelPct: number | null;
      maxEV: number | null;
      batSpeed: number | null;
      squaredUpRate: number | null;
    };
    verdict: string;
  };
  plateDiscipline: {
    score: number | null;
    band: string;
    percentiles: {
      walkPct: number | null;
      strikeoutPct: number | null;
      whiffPct: number | null;
      chasePct: number | null;
    };
    verdict: string;
  };
  athleticism: {
    score: number | null;
    band: string;
    sprintSpeedFtPerSec: number | null;
    sprintSpeedPct: number | null;
    oaaPct: number | null;
    competitiveRuns: number | null;
    bolts: number | null;
    homeToFirstTime: number | null;
    stolenBases: number | null;
    verdict: string;
  };
  styleTags: string[];
  summary: string;
  warnings: string[];
  alternatives: Array<{ id: number | null; name: string; team: string | null }> | [];
  dataAvailability: {
    seasonStats: boolean;
    expectedStats: boolean;
    percentiles: boolean;
    sprintSpeed: boolean;
  };
}

export interface MLBPitcherProfile {
  requestedName: string;
  player: {
    id: number | null;
    name: string;
    team: string | null;
    throws: string | null;
    age: number | null;
    active: boolean | null;
  };
  production: {
    games: number | null;
    gamesStarted: number | null;
    inningsPitched: number | null;
    era: number | null;
    whip: number | null;
    wins: number | null;
    losses: number | null;
    saves: number | null;
    holds: number | null;
    strikeouts: number | null;
    walks: number | null;
    hitsAllowed: number | null;
    homeRunsAllowed: number | null;
    earnedRuns: number | null;
    battersFaced: number | null;
    pitches: number | null;
    strikePct: number | null;
    pitchesPerInning: number | null;
  };
  expected: {
    xERA: number | null;
    xwOBA: number | null;
    xBA: number | null;
    xSLG: number | null;
    eraDiff: number | null;
    wobaDiff: number | null;
    luckAnalysis: string | null;
  };
  batMissing: {
    score: number | null;
    band: string;
    percentiles: {
      strikeoutPct: number | null;
      whiffPct: number | null;
      chasePct: number | null;
    };
    verdict: string;
  };
  contactManagement: {
    score: number | null;
    band: string;
    percentiles: {
      xERA: number | null;
      xwOBA: number | null;
      xBA: number | null;
      xSLG: number | null;
      exitVelocity: number | null;
      hardHitPct: number | null;
      barrelPct: number | null;
    };
    verdict: string;
  };
  command: {
    score: number | null;
    band: string;
    percentiles: {
      walkPct: number | null;
    };
    verdict: string;
  };
  arsenal: {
    pitchCount: number;
    primaryPitch: {
      pitch: string;
      usagePct: number | null;
      avgSpeed: number | null;
      avgSpin: number | null;
    } | null;
    pitches: Array<{
      pitch: string;
      usagePct: number | null;
      avgSpeed: number | null;
      avgSpin: number | null;
    }>;
    verdict: string;
  };
  styleTags: string[];
  summary: string;
  warnings: string[];
  alternatives: Array<{ id: number | null; name: string; team: string | null }> | [];
  dataAvailability: {
    seasonStats: boolean;
    expectedStats: boolean;
    percentiles: boolean;
    arsenal: boolean;
  };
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

function meanNullable(values: Array<number | null | undefined>): number | null {
  const nums = values.filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  if (nums.length === 0) return null;
  return round1(nums.reduce((sum, value) => sum + value, 0) / nums.length);
}

function scoreBand(score: number | null): string {
  if (score == null) return 'unknown';
  if (score >= 90) return 'elite';
  if (score >= 75) return 'strong';
  if (score >= 60) return 'above average';
  if (score >= 45) return 'average';
  if (score >= 30) return 'below average';
  return 'limited';
}

function buildStyleTags(input: {
  powerScore: number | null;
  disciplineScore: number | null;
  speedScore: number | null;
  production: MLBHitterContactProfile['production'];
  expected: MLBHitterContactProfile['expected'];
}): string[] {
  const tags: string[] = [];
  if ((input.powerScore ?? 0) >= 85) tags.push('impact contact');
  if ((input.powerScore ?? 0) >= 75 && (input.production.homeRuns ?? 0) >= 20) tags.push('plus power');
  if ((input.disciplineScore ?? 0) >= 75) tags.push('disciplined approach');
  if ((input.speedScore ?? 0) >= 70 || (input.production.stolenBases ?? 0) >= 20) tags.push('run-value athlete');
  if ((input.expected.wobaDiff ?? 0) > 0.015) tags.push('positive regression candidate');
  if ((input.expected.wobaDiff ?? 0) < -0.015) tags.push('overperforming expected line');
  if ((input.production.avg ?? 0) >= 0.3 && (input.production.obp ?? 0) >= 0.38) tags.push('high-average on-base bat');
  if ((input.production.strikeouts ?? 0) >= 140 && (input.disciplineScore ?? 0) < 50) tags.push('swing-and-miss risk');
  return tags;
}

function styleSummary(
  name: string,
  powerBand: string,
  disciplineBand: string,
  athleticBand: string,
  expected: MLBHitterContactProfile['expected'],
  tags: string[],
): string {
  const pieces = [
    `${name} profiles as a ${powerBand} contact-quality hitter`,
    disciplineBand !== 'unknown' ? `with ${disciplineBand} plate discipline` : null,
    athleticBand !== 'unknown' ? `and ${athleticBand} athleticism` : null,
  ].filter(Boolean) as string[];

  let summary = pieces.join(' ');
  if (expected.luckAnalysis) summary += `. ${expected.luckAnalysis}`;
  if (tags.length > 0) summary += ` Style tags: ${tags.join(', ')}.`;
  return summary;
}

function pitcherRegressionNote(expected: {
  xERA: number | null;
  xwOBA: number | null;
  eraDiff: number | null;
  wobaDiff: number | null;
  luckAnalysis: string | null;
}): string | null {
  if (expected.eraDiff != null) {
    if (expected.eraDiff > 0.4) return `ERA sits ${expected.eraDiff.toFixed(2)} runs above xERA, so the underlying contact/whiff profile points to positive regression.`;
    if (expected.eraDiff < -0.4) return `ERA sits ${Math.abs(expected.eraDiff).toFixed(2)} runs below xERA, so current run prevention may be beating the contact-quality baseline.`;
  }
  if (expected.wobaDiff != null) {
    if (expected.wobaDiff > 0.015) return 'Hit quality allowed is a little better than the surface line suggests, so there is some positive-regression case.';
    if (expected.wobaDiff < -0.015) return 'The surface line is outperforming the expected contact profile, so there is some regression risk.';
  }
  return expected.luckAnalysis;
}

function buildPitcherStyleTags(input: {
  batMissingScore: number | null;
  contactScore: number | null;
  commandScore: number | null;
  topVelocity: number | null;
  pitchCount: number;
  expected: MLBPitcherProfile['expected'];
}): string[] {
  const tags: string[] = [];
  if ((input.topVelocity ?? 0) >= 96) tags.push('power arm');
  if ((input.batMissingScore ?? 0) >= 80) tags.push('bat-missing weapon');
  if ((input.contactScore ?? 0) >= 75) tags.push('weak-contact suppressor');
  if ((input.commandScore ?? 0) >= 70) tags.push('plus command');
  if ((input.commandScore ?? 100) <= 35) tags.push('walk risk');
  if (input.pitchCount >= 5) tags.push('deep arsenal');
  if ((input.expected.eraDiff ?? 0) > 0.4 || (input.expected.wobaDiff ?? 0) > 0.015) tags.push('positive regression candidate');
  if ((input.expected.eraDiff ?? 0) < -0.4 || (input.expected.wobaDiff ?? 0) < -0.015) tags.push('overperforming run prevention');
  return tags;
}

function pitchArsenalVerdict(
  name: string,
  primaryPitch: MLBPitcherProfile['arsenal']['primaryPitch'],
  pitchCount: number,
): string {
  if (!primaryPitch) return `${name}'s pitch-arsenal detail is unavailable.`;
  const usageText = primaryPitch.usagePct != null ? `${primaryPitch.usagePct}% usage` : 'usage unavailable';
  const speedText = primaryPitch.avgSpeed != null ? ` at ${primaryPitch.avgSpeed} mph` : '';
  const depthText = pitchCount >= 5 ? 'deep mix' : pitchCount >= 4 ? 'starter-grade mix' : pitchCount >= 3 ? 'lean mix' : 'very small mix';
  return `${name}'s primary weapon is the ${primaryPitch.pitch} (${usageText}${speedText}), and the overall arsenal shows a ${depthText}.`;
}

function pitcherSummary(
  name: string,
  batMissingBand: string,
  contactBand: string,
  commandBand: string,
  arsenalVerdict: string,
  regressionNote: string | null,
  styleTags: string[],
): string {
  const pieces = [
    `${name} profiles as a ${batMissingBand} bat-missing pitcher`,
    contactBand !== 'unknown' ? `with ${contactBand} contact management` : null,
    commandBand !== 'unknown' ? `and ${commandBand} command` : null,
  ].filter(Boolean) as string[];

  let summary = pieces.join(' ');
  if (arsenalVerdict) summary += `. ${arsenalVerdict}`;
  if (regressionNote) summary += ` ${regressionNote}`;
  if (styleTags.length > 0) summary += ` Style tags: ${styleTags.join(', ')}.`;
  return summary;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function analyzeMLBHitterProfile(args: {
  requestedName: string;
  playerLookup: any;
  expectedStats?: any | null;
  percentiles?: any | null;
  sprintSpeed?: any | null;
}): MLBHitterContactProfile {
  const player = args.playerLookup?.player || {};
  const seasonStats = args.playerLookup?.seasonStats?.stats || {};
  const expectedStats = args.expectedStats && !args.expectedStats.error ? args.expectedStats : null;
  const percentiles = args.percentiles && !args.percentiles.error ? args.percentiles.percentiles || args.percentiles : null;
  const sprintSpeed = args.sprintSpeed && !args.sprintSpeed.error ? args.sprintSpeed : null;

  const production = {
    plateAppearances: asNumber(seasonStats.plateAppearances),
    avg: asNumber(seasonStats.avg),
    obp: asNumber(seasonStats.obp),
    slg: asNumber(seasonStats.slg),
    ops: asNumber(seasonStats.ops),
    homeRuns: asNumber(seasonStats.homeRuns),
    rbi: asNumber(seasonStats.rbi),
    hits: asNumber(seasonStats.hits),
    runs: asNumber(seasonStats.runs),
    walks: asNumber(seasonStats.baseOnBalls),
    strikeouts: asNumber(seasonStats.strikeOuts),
    stolenBases: asNumber(seasonStats.stolenBases),
  };

  const expected = {
    xBA: asNumber(expectedStats?.xBA),
    xSLG: asNumber(expectedStats?.xSLG),
    xwOBA: asNumber(expectedStats?.xwOBA),
    baDiff: asNumber(expectedStats?.baDiff),
    slgDiff: asNumber(expectedStats?.slgDiff),
    wobaDiff: asNumber(expectedStats?.wobaDiff),
    luckAnalysis: expectedStats?.luckAnalysis ? String(expectedStats.luckAnalysis) : null,
  };

  const contactPercentiles = {
    exitVelocity: asNumber(percentiles?.exitVelocity),
    hardHitPct: asNumber(percentiles?.hardHitPct),
    barrelPct: asNumber(percentiles?.barrelPct),
    maxEV: asNumber(percentiles?.maxEV),
    batSpeed: asNumber(percentiles?.batSpeed),
    squaredUpRate: asNumber(percentiles?.squaredUpRate),
  };

  const disciplinePercentiles = {
    walkPct: asNumber(percentiles?.bbPct),
    strikeoutPct: asNumber(percentiles?.kPct),
    whiffPct: asNumber(percentiles?.whiffPct),
    chasePct: asNumber(percentiles?.chasePct),
  };

  const powerScore = meanNullable([
    contactPercentiles.exitVelocity,
    contactPercentiles.hardHitPct,
    contactPercentiles.barrelPct,
    contactPercentiles.maxEV,
    contactPercentiles.batSpeed,
    contactPercentiles.squaredUpRate,
    asNumber(percentiles?.xwOBA),
    asNumber(percentiles?.xSLG),
  ]);

  const disciplineScore = meanNullable([
    disciplinePercentiles.walkPct,
    disciplinePercentiles.strikeoutPct,
    disciplinePercentiles.whiffPct,
    disciplinePercentiles.chasePct,
  ]);

  const speedScore = meanNullable([
    asNumber(percentiles?.sprintSpeed),
    asNumber(percentiles?.oaa),
  ]);

  const powerBand = scoreBand(powerScore);
  const disciplineBand = scoreBand(disciplineScore);
  const athleticBand = scoreBand(speedScore);

  const styleTags = buildStyleTags({
    powerScore,
    disciplineScore,
    speedScore,
    production,
    expected,
  });

  const warnings = [
    args.playerLookup?.warning ? String(args.playerLookup.warning) : null,
    args.expectedStats?.error ? `Expected stats unavailable: ${args.expectedStats.error}` : null,
    args.percentiles?.error ? `Percentile data unavailable: ${args.percentiles.error}` : null,
    args.sprintSpeed?.error ? `Sprint-speed data unavailable: ${args.sprintSpeed.error}` : null,
  ].filter(Boolean) as string[];

  const alternatives = Array.isArray(args.playerLookup?.alternatives)
    ? args.playerLookup.alternatives.map((alt: JsonLike) => ({
        id: asNumber(alt?.id),
        name: String(alt?.name || 'Unknown player'),
        team: alt?.team ? String(alt.team) : null,
      }))
    : [];

  return {
    requestedName: args.requestedName,
    player: {
      id: asNumber(player?.id),
      name: String(player?.name || args.requestedName),
      team: player?.team ? String(player.team) : null,
      bats: player?.bats ? String(player.bats) : null,
      age: asNumber(player?.age),
      active: typeof player?.active === 'boolean' ? player.active : null,
    },
    production,
    expected,
    contactQuality: {
      score: powerScore,
      band: powerBand,
      percentiles: contactPercentiles,
      verdict: `${String(player?.name || args.requestedName)} shows ${powerBand} contact quality based on Statcast power and batted-ball percentiles.`,
    },
    plateDiscipline: {
      score: disciplineScore,
      band: disciplineBand,
      percentiles: disciplinePercentiles,
      verdict: `${String(player?.name || args.requestedName)} projects with ${disciplineBand} plate discipline from walk, strikeout, whiff, and chase indicators.`,
    },
    athleticism: {
      score: speedScore,
      band: athleticBand,
      sprintSpeedFtPerSec: asNumber(sprintSpeed?.sprintSpeed),
      sprintSpeedPct: asNumber(percentiles?.sprintSpeed),
      oaaPct: asNumber(percentiles?.oaa),
      competitiveRuns: asNumber(sprintSpeed?.competitiveRuns),
      bolts: asNumber(sprintSpeed?.bolts),
      homeToFirstTime: asNumber(sprintSpeed?.hpTo1b),
      stolenBases: production.stolenBases,
      verdict: `${String(player?.name || args.requestedName)} brings ${athleticBand} athletic value from sprint-speed indicators, home-to-first burst, defensive range, and stolen-base output.`,
    },
    styleTags,
    summary: styleSummary(
      String(player?.name || args.requestedName),
      powerBand,
      disciplineBand,
      athleticBand,
      expected,
      styleTags,
    ),
    warnings,
    alternatives,
    dataAvailability: {
      seasonStats: !!args.playerLookup?.seasonStats?.stats,
      expectedStats: !!expectedStats,
      percentiles: !!percentiles,
      sprintSpeed: !!sprintSpeed,
    },
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function analyzeMLBPitcherProfile(args: {
  requestedName: string;
  playerLookup: any;
  expectedStats?: any | null;
  percentiles?: any | null;
  arsenal?: any | null;
}): MLBPitcherProfile {
  const player = args.playerLookup?.player || {};
  const seasonStats = args.playerLookup?.seasonStats?.stats || {};
  const expectedStats = args.expectedStats && !args.expectedStats.error ? args.expectedStats : null;
  const percentiles = args.percentiles && !args.percentiles.error ? args.percentiles.percentiles || args.percentiles : null;
  const arsenalData = args.arsenal && !args.arsenal.error ? args.arsenal : null;

  const production = {
    games: asNumber(seasonStats.gamesPlayed),
    gamesStarted: asNumber(seasonStats.gamesStarted),
    inningsPitched: asNumber(seasonStats.inningsPitched),
    era: asNumber(seasonStats.earnedRunAverage),
    whip: asNumber(seasonStats.whip),
    wins: asNumber(seasonStats.wins),
    losses: asNumber(seasonStats.losses),
    saves: asNumber(seasonStats.saves),
    holds: asNumber(seasonStats.holds),
    strikeouts: asNumber(seasonStats.strikeOuts),
    walks: asNumber(seasonStats.baseOnBalls),
    hitsAllowed: asNumber(seasonStats.hits),
    homeRunsAllowed: asNumber(seasonStats.homeRuns),
    earnedRuns: asNumber(seasonStats.earnedRuns),
    battersFaced: asNumber(seasonStats.battersFaced),
    pitches: asNumber(seasonStats.numberOfPitches),
    strikePct: asNumber(seasonStats.strikePercentage),
    pitchesPerInning: asNumber(seasonStats.pitchesPerInning),
  };

  const expected = {
    xERA: asNumber(expectedStats?.xERA),
    xwOBA: asNumber(expectedStats?.xwOBA),
    xBA: asNumber(expectedStats?.xBA),
    xSLG: asNumber(expectedStats?.xSLG),
    eraDiff: asNumber(expectedStats?.eraDiff),
    wobaDiff: asNumber(expectedStats?.wobaDiff),
    luckAnalysis: expectedStats?.luckAnalysis ? String(expectedStats.luckAnalysis) : null,
  };

  const batMissingPercentiles = {
    strikeoutPct: asNumber(percentiles?.kPct),
    whiffPct: asNumber(percentiles?.whiffPct),
    chasePct: asNumber(percentiles?.chasePct),
  };

  const contactManagementPercentiles = {
    xERA: asNumber(percentiles?.xERA),
    xwOBA: asNumber(percentiles?.xwOBA),
    xBA: asNumber(percentiles?.xBA),
    xSLG: asNumber(percentiles?.xSLG),
    exitVelocity: asNumber(percentiles?.exitVelocity),
    hardHitPct: asNumber(percentiles?.hardHitPct),
    barrelPct: asNumber(percentiles?.barrelPct),
  };

  const commandPercentiles = {
    walkPct: asNumber(percentiles?.bbPct),
  };

  const arsenalPitches: MLBPitcherProfile['arsenal']['pitches'] = Array.isArray(arsenalData?.arsenal)
    ? arsenalData.arsenal
      .map((pitch: any) => ({
        pitch: String(pitch?.pitch || 'Unknown'),
        usagePct: asNumber(pitch?.usagePct),
        avgSpeed: asNumber(pitch?.avgSpeed),
        avgSpin: asNumber(pitch?.avgSpin),
      }))
      .filter((pitch: { usagePct: number | null; avgSpeed: number | null; avgSpin: number | null }) =>
        pitch.usagePct != null || pitch.avgSpeed != null || pitch.avgSpin != null,
      )
    : [];

  const primaryPitch = [...arsenalPitches].sort((a, b) => (b.usagePct ?? -1) - (a.usagePct ?? -1))[0] || null;
  const topVelocity = arsenalPitches
    .map((pitch: MLBPitcherProfile['arsenal']['pitches'][number]) => pitch.avgSpeed)
    .filter((value): value is number => value != null)
    .sort((a: number, b: number) => b - a)[0] ?? null;

  const batMissingScore = meanNullable([
    batMissingPercentiles.strikeoutPct,
    batMissingPercentiles.whiffPct,
    batMissingPercentiles.chasePct,
  ]);
  const contactManagementScore = meanNullable([
    contactManagementPercentiles.xERA,
    contactManagementPercentiles.xwOBA,
    contactManagementPercentiles.xBA,
    contactManagementPercentiles.xSLG,
    contactManagementPercentiles.exitVelocity,
    contactManagementPercentiles.hardHitPct,
    contactManagementPercentiles.barrelPct,
  ]);
  const commandScore = meanNullable([commandPercentiles.walkPct]);

  const batMissingBand = scoreBand(batMissingScore);
  const contactBand = scoreBand(contactManagementScore);
  const commandBand = scoreBand(commandScore);
  const regressionNote = pitcherRegressionNote(expected);
  const arsenalVerdict = pitchArsenalVerdict(
    String(player?.name || args.requestedName),
    primaryPitch,
    arsenalPitches.length,
  );

  const styleTags = buildPitcherStyleTags({
    batMissingScore,
    contactScore: contactManagementScore,
    commandScore,
    topVelocity,
    pitchCount: arsenalPitches.length,
    expected,
  });

  const warnings = [
    args.playerLookup?.warning ? String(args.playerLookup.warning) : null,
    args.expectedStats?.error ? `Expected stats unavailable: ${args.expectedStats.error}` : null,
    args.percentiles?.error ? `Percentile data unavailable: ${args.percentiles.error}` : null,
    args.arsenal?.error ? `Pitch arsenal unavailable: ${args.arsenal.error}` : null,
  ].filter(Boolean) as string[];

  const alternatives = Array.isArray(args.playerLookup?.alternatives)
    ? args.playerLookup.alternatives.map((alt: any) => ({
        id: asNumber(alt?.id),
        name: String(alt?.name || 'Unknown player'),
        team: alt?.team ? String(alt.team) : null,
      }))
    : [];

  return {
    requestedName: args.requestedName,
    player: {
      id: asNumber(player?.id),
      name: String(player?.name || args.requestedName),
      team: player?.team ? String(player.team) : null,
      throws: player?.throws ? String(player.throws) : null,
      age: asNumber(player?.age),
      active: typeof player?.active === 'boolean' ? player.active : null,
    },
    production,
    expected: {
      ...expected,
      luckAnalysis: regressionNote,
    },
    batMissing: {
      score: batMissingScore,
      band: batMissingBand,
      percentiles: batMissingPercentiles,
      verdict: `${String(player?.name || args.requestedName)} shows ${batMissingBand} bat-missing indicators from strikeout, whiff, and chase percentiles.`,
    },
    contactManagement: {
      score: contactManagementScore,
      band: contactBand,
      percentiles: contactManagementPercentiles,
      verdict: `${String(player?.name || args.requestedName)} projects with ${contactBand} run-prevention and contact-management quality based on expected outcomes and contact suppression.`,
    },
    command: {
      score: commandScore,
      band: commandBand,
      percentiles: commandPercentiles,
      verdict: `${String(player?.name || args.requestedName)} grades out with ${commandBand} command from walk-rate percentile alone, so treat this as a narrower command proxy.`,
    },
    arsenal: {
      pitchCount: arsenalPitches.length,
      primaryPitch: primaryPitch || null,
      pitches: arsenalPitches,
      verdict: arsenalVerdict,
    },
    styleTags,
    summary: pitcherSummary(
      String(player?.name || args.requestedName),
      batMissingBand,
      contactBand,
      commandBand,
      arsenalVerdict,
      regressionNote,
      styleTags,
    ),
    warnings,
    alternatives,
    dataAvailability: {
      seasonStats: !!args.playerLookup?.seasonStats?.stats,
      expectedStats: !!expectedStats,
      percentiles: !!percentiles,
      arsenal: !!arsenalData && arsenalPitches.length > 0,
    },
  };
}
