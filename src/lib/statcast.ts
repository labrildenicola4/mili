// Statcast / Baseball Savant Client
// Public CSV endpoints — no auth required
// Provides advanced metrics not available in MLB Stats API:
//   exit velocity, barrel rate, xBA, xSLG, xwOBA, sprint speed,
//   pitch arsenal, percentile rankings, fielding (OAA)

import { ResponseCache } from './cache';

const SAVANT = 'https://baseballsavant.mlb.com/leaderboard';

const statcastCache = new ResponseCache(100, 30 * 60 * 1000); // 30min default

const TTL = {
  LEADERBOARD: 30 * 60_000,   // 30min
  PLAYER: 15 * 60_000,        // 15min
} as const;

// ============================================================
// CSV parser — lightweight, no dependencies
// ============================================================

function parseCSV(csv: string): Record<string, string>[] {
  const lines = csv.trim().split('\n');
  if (lines.length < 2) return [];

  const headers = parseCSVLine(lines[0]);
  const rows: Record<string, string>[] = [];

  for (let i = 1; i < lines.length; i++) {
    const values = parseCSVLine(lines[i]);
    if (values.length !== headers.length) continue;
    const row: Record<string, string> = {};
    for (let j = 0; j < headers.length; j++) {
      row[headers[j].trim()] = values[j]?.trim() || '';
    }
    rows.push(row);
  }
  return rows;
}

function parseCSVLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current);
  return result;
}

// ============================================================
// Internal fetch helper
// ============================================================

async function savantFetch(url: string, cacheKey: string, ttl: number): Promise<Record<string, string>[]> {
  const cached = statcastCache.get(cacheKey) as Record<string, string>[] | null;
  if (cached) return cached;

  const res = await fetch(url, {
    headers: {
      Accept: 'text/csv',
      'User-Agent': 'BallKnowledge/1.0',
    },
    signal: AbortSignal.timeout(15_000),
  });

  if (!res.ok) throw new Error(`Savant ${res.status}: ${res.statusText}`);

  const csv = await res.text();
  const rows = parseCSV(csv);
  if (rows.length > 0) {
    statcastCache.set(cacheKey, rows, ttl);
  }
  return rows;
}

// ============================================================
// Expected Statistics — xBA, xSLG, xwOBA
// ============================================================

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchExpectedStats(type: 'batter' | 'pitcher' = 'batter', year?: number): Promise<any> {
  const season = year || new Date().getFullYear();
  const url = `${SAVANT}/expected_statistics?type=${type}&year=${season}&position=&team=&min=q&csv=true`;
  const rows = await savantFetch(url, `xstats:${type}:${season}`, TTL.LEADERBOARD);

  return rows.slice(0, 30).map(r => ({
    name: `${r.first_name} ${r.last_name}`.trim(),
    playerId: r.player_id,
    pa: num(r.pa),
    ba: num(r.ba),
    xBA: num(r.est_ba),
    baDiff: num(r.est_ba_minus_ba_diff),
    slg: num(r.slg),
    xSLG: num(r.est_slg),
    slgDiff: num(r.est_slg_minus_slg_diff),
    woba: num(r.woba),
    xwOBA: num(r.est_woba),
    wobaDiff: num(r.est_woba_minus_woba_diff),
    ...(type === 'pitcher' ? { era: num(r.era), xERA: num(r.xera) } : {}),
  }));
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchPlayerExpectedStats(playerName: string, type: 'batter' | 'pitcher' = 'batter', year?: number): Promise<any> {
  const season = year || new Date().getFullYear();
  const url = `${SAVANT}/expected_statistics?type=${type}&year=${season}&position=&team=&min=1&csv=true`;
  const rows = await savantFetch(url, `xstats-all:${type}:${season}`, TTL.PLAYER);

  const q = playerName.toLowerCase();
  const match = rows.find(r =>
    `${r.first_name} ${r.last_name}`.toLowerCase().includes(q) ||
    `${r.last_name}`.toLowerCase().includes(q),
  );

  if (!match) return { error: `No Statcast expected stats found for "${playerName}".` };

  return {
    name: `${match.first_name} ${match.last_name}`.trim(),
    playerId: match.player_id,
    season,
    type,
    pa: num(match.pa),
    battedBalls: num(match.bip),
    ba: num(match.ba),
    xBA: num(match.est_ba),
    baDiff: num(match.est_ba_minus_ba_diff),
    slg: num(match.slg),
    xSLG: num(match.est_slg),
    slgDiff: num(match.est_slg_minus_slg_diff),
    woba: num(match.woba),
    xwOBA: num(match.est_woba),
    wobaDiff: num(match.est_woba_minus_woba_diff),
    ...(type === 'pitcher' ? { era: num(match.era), xERA: num(match.xera), eraDiff: num(match.era_minus_xera_diff) } : {}),
    luckAnalysis: getLuckAnalysis(num(match.est_ba_minus_ba_diff), num(match.est_woba_minus_woba_diff)),
  };
}

function getLuckAnalysis(baDiff: number | null, wobaDiff: number | null): string {
  const values = [baDiff, wobaDiff].filter((value): value is number => typeof value === 'number');
  if (values.length === 0) return 'Insufficient expected-stat data to judge regression risk.';
  const avg = values.reduce((sum, value) => sum + value, 0) / values.length;
  if (avg > 0.020) return 'Significantly underperforming expected stats — likely to improve (positive regression candidate)';
  if (avg > 0.010) return 'Slightly underperforming expected stats — some room for positive regression';
  if (avg < -0.020) return 'Significantly overperforming expected stats — likely to regress (negative regression candidate)';
  if (avg < -0.010) return 'Slightly overperforming expected stats — minor regression risk';
  return 'Performing in line with expected stats — sustainable production';
}

// ============================================================
// Statcast Leaderboard — exit velocity, barrel rate
// ============================================================

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchStatcastLeaders(type: 'batter' | 'pitcher' = 'batter', year?: number): Promise<any> {
  const season = year || new Date().getFullYear();
  const url = `${SAVANT}/statcast?type=${type}&year=${season}&position=&team=&min=q&csv=true`;
  const rows = await savantFetch(url, `statcast:${type}:${season}`, TTL.LEADERBOARD);

  return rows.slice(0, 30).map(r => ({
    name: `${r.first_name} ${r.last_name}`.trim() || r.last_name,
    playerId: r.player_id,
    avgExitVelo: num(r.avg_hit_speed),
    maxExitVelo: num(r.max_hit_speed),
    ev95plus: num(r.ev95plus),
    ev95pct: num(r.ev95percent),
    avgLaunchAngle: num(r.avg_hit_angle),
    sweetSpotPct: num(r.anglesweetspotpercent),
    barrels: num(r.barrels),
    barrelPct: num(r.brl_percent),
    barrelPA: num(r.brl_pa),
    avgDistance: num(r.avg_distance),
    maxDistance: num(r.max_distance),
    avgHRDistance: num(r.avg_hr_distance),
  }));
}

// ============================================================
// Percentile Rankings — composite player profile
// ============================================================

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchPercentileRankings(type: 'batter' | 'pitcher' = 'batter', year?: number): Promise<any> {
  const season = year || new Date().getFullYear();
  const url = `${SAVANT}/percentile-rankings?type=${type}&year=${season}&csv=true`;
  const rows = await savantFetch(url, `percentiles:${type}:${season}`, TTL.LEADERBOARD);

  return rows.slice(0, 30).map(r => ({
    name: r.player_name,
    playerId: r.player_id,
    xERA: num(r.xera),
    xwOBA: num(r.xwoba),
    xBA: num(r.xba),
    xSLG: num(r.xslg),
    exitVelocity: num(r.exit_velocity),
    maxEV: num(r.max_ev),
    hardHitPct: num(r.hard_hit_percent),
    barrelPct: num(r.brl_percent),
    kPct: num(r.k_percent),
    bbPct: num(r.bb_percent),
    whiffPct: num(r.whiff_percent),
    chasePct: num(r.chase_percent),
    sprintSpeed: num(r.sprint_speed),
    oaa: num(r.oaa),
    batSpeed: num(r.bat_speed),
    squaredUpRate: num(r.squared_up_rate),
  }));
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchPlayerPercentiles(playerName: string, type: 'batter' | 'pitcher' = 'batter', year?: number): Promise<any> {
  const season = year || new Date().getFullYear();
  const url = `${SAVANT}/percentile-rankings?type=${type}&year=${season}&csv=true`;
  const rows = await savantFetch(url, `percentiles:${type}:${season}`, TTL.PLAYER);

  const q = playerName.toLowerCase();
  const match = rows.find(r => (r.player_name || '').toLowerCase().includes(q));

  if (!match) return { error: `No Statcast percentile data found for "${playerName}".` };

  return {
    name: match.player_name,
    playerId: match.player_id,
    season,
    type,
    percentiles: {
      xERA: num(match.xera),
      xwOBA: num(match.xwoba),
      xBA: num(match.xba),
      xSLG: num(match.xslg),
      exitVelocity: num(match.exit_velocity),
      maxEV: num(match.max_ev),
      hardHitPct: num(match.hard_hit_percent),
      barrelPct: num(match.brl_percent),
      kPct: num(match.k_percent),
      bbPct: num(match.bb_percent),
      whiffPct: num(match.whiff_percent),
      chasePct: num(match.chase_percent),
      sprintSpeed: num(match.sprint_speed),
      oaa: num(match.oaa),
      batSpeed: num(match.bat_speed),
      squaredUpRate: num(match.squared_up_rate),
    },
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchPlayerSprintSpeed(playerName: string, year?: number): Promise<any> {
  const season = year || new Date().getFullYear();
  const url = `${SAVANT}/sprint_speed?min_opp=1&year=${season}&csv=true`;
  const rows = await savantFetch(url, `sprint-all:${season}`, TTL.PLAYER);

  const q = normalizeName(playerName);
  const match = rows.find(r => normalizeName(`${r.first_name} ${r.last_name}`) === q)
    || rows.find(r => normalizeName(`${r.first_name} ${r.last_name}`).includes(q))
    || rows.find(r => normalizeName(r.last_name || '') === q);

  if (!match) return { error: `No sprint-speed data found for "${playerName}".` };

  return {
    name: `${match.first_name} ${match.last_name}`.trim(),
    playerId: match.player_id,
    team: match.team || null,
    position: match.position || null,
    season,
    sprintSpeed: num(match.sprint_speed),
    competitiveRuns: num(match.competitive_runs),
    bolts: num(match.bolts),
    hpTo1b: num(match.hp_to_1b),
  };
}

// ============================================================
// Sprint Speed
// ============================================================

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchSprintSpeed(year?: number): Promise<any> {
  const season = year || new Date().getFullYear();
  const url = `${SAVANT}/sprint_speed?min_opp=10&year=${season}&csv=true`;
  const rows = await savantFetch(url, `sprint:${season}`, TTL.LEADERBOARD);

  return rows.slice(0, 30).map(r => ({
    name: `${r.first_name} ${r.last_name}`.trim(),
    playerId: r.player_id,
    team: r.team,
    position: r.position,
    sprintSpeed: num(r.sprint_speed),
    competitiveRuns: num(r.competitive_runs),
    bolts: num(r.bolts),
    hpTo1b: num(r.hp_to_1b),
  }));
}

// ============================================================
// Pitch Arsenal — spin, velocity, usage, run value
// ============================================================

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchPitchArsenal(pitcherName: string, year?: number): Promise<any> {
  const season = year || new Date().getFullYear();

  // Fetch all 3 useful sub-types in parallel
  const [speedRows, spinRows, usageRows] = await Promise.all([
    savantFetch(
      `${SAVANT}/pitch-arsenals?year=${season}&min=50&type=avg_speed&csv=true`,
      `arsenal-speed:${season}`, TTL.LEADERBOARD,
    ),
    savantFetch(
      `${SAVANT}/pitch-arsenals?year=${season}&min=50&type=avg_spin&csv=true`,
      `arsenal-spin:${season}`, TTL.LEADERBOARD,
    ),
    savantFetch(
      `${SAVANT}/pitch-arsenals?year=${season}&min=50&type=n_pitch_type_percent&csv=true`,
      `arsenal-usage:${season}`, TTL.LEADERBOARD,
    ),
  ]);

  const q = pitcherName.toLowerCase();
  const findRow = (rows: Record<string, string>[]) =>
    rows.find(r =>
      `${r.first_name} ${r.last_name}`.toLowerCase().includes(q) ||
      (r.last_name || '').toLowerCase().includes(q),
    );

  const speedMatch = findRow(speedRows);
  const spinMatch = findRow(spinRows);
  const usageMatch = findRow(usageRows);

  if (!speedMatch && !spinMatch && !usageMatch) {
    return { error: `No pitch arsenal data found for "${pitcherName}".` };
  }

  const pitchTypes = ['ff', 'si', 'fc', 'sl', 'ch', 'cu', 'fs', 'st', 'sv', 'kn'];
  const pitchNames: Record<string, string> = {
    ff: '4-Seam', si: 'Sinker', fc: 'Cutter', sl: 'Slider',
    ch: 'Changeup', cu: 'Curveball', fs: 'Splitter',
    st: 'Sweeper', sv: 'Slurve', kn: 'Knuckleball',
  };

  const arsenal = pitchTypes
    .filter(pt => {
      const usage = usageMatch ? (num(usageMatch[`n_${pt}_formatted`]) ?? 0) : 0;
      const speed = speedMatch ? (num(speedMatch[`${pt}_avg_speed`]) ?? 0) : 0;
      return usage > 0 || speed > 0;
    })
    .map(pt => ({
      pitch: pitchNames[pt] || pt.toUpperCase(),
      avgSpeed: speedMatch ? num(speedMatch[`${pt}_avg_speed`]) : null,
      avgSpin: spinMatch ? num(spinMatch[`${pt}_avg_spin`]) : null,
      usagePct: usageMatch ? num(usageMatch[`n_${pt}_formatted`]) : null,
    }))
    .filter(p => p.avgSpeed != null || p.avgSpin != null || p.usagePct != null);

  const ref = speedMatch || spinMatch || usageMatch;
  return {
    name: `${ref?.first_name} ${ref?.last_name}`.trim(),
    playerId: ref?.pitcher || ref?.player_id,
    season,
    arsenal,
  };
}

// ============================================================
// Helpers
// ============================================================

function num(val: string | undefined | null): number | null {
  if (!val || val === '') return null;
  const n = parseFloat(val);
  return isNaN(n) ? null : Math.round(n * 1000) / 1000;
}

function normalizeName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}
