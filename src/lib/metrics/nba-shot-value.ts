// NBA Shot Value — Baseball-Savant-style expected points modeling
//
// Concept: every shot has an expected value based on its location. Teams that
// generate a better shot diet (more rim + 3s, less long-2) have a positive
// shotQualityIndex. Teams that make shots *above* the league FG% for the same
// locations have a positive shotMakingIndex. Together these decompose "good
// offense" into two Moneyball signals that sportsbooks rarely price correctly.
//
// Data source: stats.nba.com leaguedashteamshotlocations (public, no key).
// One call returns all 30 teams with zone-by-zone FGM/FGA/FG%.
//
// Cached aggressively (6h) — rosters don't shift shot mix fast.

/* eslint-disable @typescript-eslint/no-explicit-any */
type SupabaseClient = any;
type JsonLike = any;

import type { ChatVisualization } from '../../types';
import { ResponseCache } from '../cache';

const NBA_STATS_API = 'https://stats.nba.com/stats';
const shotValueCache = new ResponseCache(50, 6 * 60 * 60_000);

const NBA_STATS_HEADERS: Record<string, string> = {
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'en-US,en;q=0.9',
  Connection: 'keep-alive',
  Host: 'stats.nba.com',
  Origin: 'https://www.nba.com',
  Referer: 'https://www.nba.com/',
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36',
  'x-nba-stats-origin': 'stats',
  'x-nba-stats-token': 'true',
};

// ============================================================
// Zone taxonomy
// ============================================================

export interface ShotZone {
  key: string;
  label: string;
  points: 2 | 3;
}

const ZONES: ShotZone[] = [
  { key: 'restricted_area', label: 'Restricted Area', points: 2 },
  { key: 'in_paint_non_ra', label: 'In the Paint (non-RA)', points: 2 },
  { key: 'midrange', label: 'Mid-Range', points: 2 },
  { key: 'left_corner_3', label: 'Left Corner 3', points: 3 },
  { key: 'right_corner_3', label: 'Right Corner 3', points: 3 },
  { key: 'above_break_3', label: 'Above the Break 3', points: 3 },
  { key: 'backcourt', label: 'Backcourt', points: 3 },
];

// ============================================================
// Types
// ============================================================

export interface TeamZoneStats {
  zoneKey: string;
  zoneLabel: string;
  points: 2 | 3;
  fgm: number;
  fga: number;
  fgPct: number | null;         // team's make rate
  leagueFgPct: number | null;   // league average make rate in this zone
  attemptShare: number;         // share of team's total FGA (0-1)
  leagueAttemptShare: number;   // league average attempt share
  pointsPerShot: number | null; // actual PPS (make rate * point value)
  xPointsPerShot: number | null;// league-avg PPS for this zone
  // Chart-ready diffs
  shotMixEdge: number;          // attemptShare - leagueAttemptShare (positive = better diet bias)
  shotMakingEdge: number | null;// fgPct - leagueFgPct in this zone
}

export interface NBATeamShotValue {
  team: string;
  teamId: string;
  season: string;
  totals: {
    fga: number;
    fgm: number;
    fgPct: number;
  };
  // Core Moneyball indices
  actualPPS: number;            // team's actual points per shot across all zones
  expectedPPS: number;          // xPPS = sum(attemptShare * leaguePPS_zone)
  shotQualityIndex: number;     // (expectedPPS - leagueAvgPPS) * 100
  shotMakingIndex: number;      // (actualPPS - expectedPPS) * 100
  leagueAvgPPS: number;
  // Zone breakdown
  zones: TeamZoneStats[];
  // Rankings (0-100 percentiles)
  rankings: {
    shotQuality: number;
    shotMaking: number;
  };
  // Scouting summary
  summary: string;
  visualizations: ChatVisualization[];
}

interface RawZoneRow {
  teamId: string;
  teamName: string;
  teamAbbreviation: string;
  zonesFgm: number[];
  zonesFga: number[];
  zonesFgPct: (number | null)[];
}

// ============================================================
// Fetch + parse
// ============================================================

function getCurrentNBASeason(): number {
  const now = new Date();
  const month = now.getMonth() + 1;
  const year = now.getFullYear();
  return month >= 8 ? year : year - 1;
}

function formatNBASeason(seasonStart: number): string {
  return `${seasonStart}-${String(seasonStart + 1).slice(-2)}`;
}

function asNumber(value: unknown): number | null {
  if (value == null || value === '') return null;
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  return Number.isFinite(n) ? n : null;
}

async function nbaStatsFetch(url: string, cacheKey: string, ttl: number): Promise<JsonLike> {
  const cached = shotValueCache.get(cacheKey);
  if (cached) return cached;
  const res = await fetch(url, {
    headers: NBA_STATS_HEADERS,
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`NBA Stats API ${res.status}: ${res.statusText}`);
  const data = await res.json();
  shotValueCache.set(cacheKey, data, ttl);
  return data;
}

/**
 * Parses leaguedashteamshotlocations. Unlike the other stats endpoints, its
 * `resultSets` is a single object, not an array. It holds a flat rowSet
 * where columns for each zone repeat (FGM, FGA, FG_PCT x 7 zones).
 * We parse by positional index rather than header name.
 *
 * Row shape after the team columns:
 *   [FGM_z1, FGA_z1, FG_PCT_z1, FGM_z2, FGA_z2, FG_PCT_z2, ...] × 7 zones
 */
export function parseLeagueShotLocations(payload: JsonLike): RawZoneRow[] {
  const resultSet = Array.isArray(payload?.resultSets) ? payload.resultSets[0] : payload?.resultSets;
  if (!Array.isArray(resultSet?.rowSet)) return [];
  const rows = resultSet.rowSet as unknown[][];
  const headers = (resultSet.headers || []) as unknown[];
  // Resolve flat column headers — nested headers sometimes appear as the second
  // element; the last entry in the headers array is the flat column list.
  let columnHeaders: string[] | null = null;
  for (let i = headers.length - 1; i >= 0; i--) {
    const h = headers[i] as JsonLike;
    if (Array.isArray(h?.columnNames)) {
      columnHeaders = h.columnNames.map((c: unknown) => String(c));
      break;
    }
    if (Array.isArray(h)) {
      columnHeaders = h.map((c: unknown) => String(c));
      break;
    }
  }
  if (!columnHeaders) return [];

  // Find indices of meta columns
  const teamIdIdx = columnHeaders.findIndex((h) => h === 'TEAM_ID');
  const teamNameIdx = columnHeaders.findIndex((h) => h === 'TEAM_NAME');
  const teamAbbrevIdx = columnHeaders.findIndex((h) => h === 'TEAM_ABBREVIATION');
  if (teamIdIdx < 0 || teamNameIdx < 0) return [];

  // Find the first stat column (FGM) — all subsequent columns are zone stats
  const firstStatIdx = columnHeaders.findIndex((h) => h === 'FGM');
  if (firstStatIdx < 0) return [];

  const expectedStatCols = ZONES.length * 3;
  const availableStatCols = columnHeaders.length - firstStatIdx;
  if (availableStatCols < expectedStatCols) return [];

  return rows.map((row): RawZoneRow => {
    const zonesFgm: number[] = [];
    const zonesFga: number[] = [];
    const zonesFgPct: (number | null)[] = [];
    for (let z = 0; z < ZONES.length; z++) {
      const base = firstStatIdx + z * 3;
      zonesFgm.push(asNumber(row[base]) ?? 0);
      zonesFga.push(asNumber(row[base + 1]) ?? 0);
      zonesFgPct.push(asNumber(row[base + 2]));
    }
    return {
      teamId: String(row[teamIdIdx] ?? ''),
      teamName: String(row[teamNameIdx] ?? ''),
      teamAbbreviation: teamAbbrevIdx >= 0 ? String(row[teamAbbrevIdx] ?? '') : '',
      zonesFgm,
      zonesFga,
      zonesFgPct,
    };
  });
}

async function fetchLeagueShotLocations(season: string, seasonType: 'Regular Season' | 'Playoffs' = 'Regular Season'): Promise<RawZoneRow[]> {
  const params = new URLSearchParams({
    Conference: '',
    DateFrom: '',
    DateTo: '',
    Division: '',
    GameSegment: '',
    LastNGames: '0',
    LeagueID: '00',
    Location: '',
    MeasureType: 'Base',
    Month: '0',
    OpponentTeamID: '0',
    Outcome: '',
    PaceAdjust: 'N',
    PerMode: 'Totals',
    Period: '0',
    PlusMinus: 'N',
    Rank: 'N',
    Season: season,
    SeasonSegment: '',
    SeasonType: seasonType,
    ShotClockRange: '',
    TeamID: '0',
    VsConference: '',
    VsDivision: '',
    DistanceRange: 'By Zone',
  });
  const url = `${NBA_STATS_API}/leaguedashteamshotlocations?${params.toString()}`;
  const cacheKey = `nba:shot-locations:${season}:${seasonType}`;
  const raw = await nbaStatsFetch(url, cacheKey, 6 * 60 * 60_000);
  return parseLeagueShotLocations(raw);
}

// ============================================================
// Compute shot-value metrics
// ============================================================

interface LeagueAggregates {
  zoneFga: number[];
  zoneFgm: number[];
  totalFga: number;
  totalFgm: number;
  // Derived
  zoneFgPct: number[];                  // league avg FG% per zone
  zoneAttemptShare: number[];           // league avg share of attempts per zone
  zonePps: number[];                    // league avg PPS per zone
  leagueAvgPps: number;                 // league overall PPS
}

function aggregateLeague(rows: RawZoneRow[]): LeagueAggregates {
  const zoneFga = new Array(ZONES.length).fill(0);
  const zoneFgm = new Array(ZONES.length).fill(0);
  for (const row of rows) {
    for (let z = 0; z < ZONES.length; z++) {
      zoneFga[z] += row.zonesFga[z];
      zoneFgm[z] += row.zonesFgm[z];
    }
  }
  const totalFga = zoneFga.reduce((a, b) => a + b, 0);
  const totalFgm = zoneFgm.reduce((a, b) => a + b, 0);
  const zoneFgPct = zoneFga.map((fga, z) => (fga > 0 ? zoneFgm[z] / fga : 0));
  const zoneAttemptShare = zoneFga.map((fga) => (totalFga > 0 ? fga / totalFga : 0));
  const zonePps = zoneFgPct.map((pct, z) => pct * ZONES[z].points);
  // League overall PPS = total points / total FGA (points = FGM * pointValue per zone)
  const totalPoints = zoneFgm.reduce((sum, fgm, z) => sum + fgm * ZONES[z].points, 0);
  const leagueAvgPps = totalFga > 0 ? totalPoints / totalFga : 0;
  return { zoneFga, zoneFgm, totalFga, totalFgm, zoneFgPct, zoneAttemptShare, zonePps, leagueAvgPps };
}

function percentile(sorted: number[], value: number): number {
  if (!sorted.length) return 50;
  let below = 0;
  for (const v of sorted) if (v < value) below++;
  return Math.round((below / sorted.length) * 100);
}

function buildTeamShotValue(
  row: RawZoneRow,
  league: LeagueAggregates,
  season: string,
): Omit<NBATeamShotValue, 'rankings' | 'summary' | 'visualizations'> {
  const totalFga = row.zonesFga.reduce((a, b) => a + b, 0);
  const totalFgm = row.zonesFgm.reduce((a, b) => a + b, 0);
  const teamFgPct = totalFga > 0 ? totalFgm / totalFga : 0;

  const zones: TeamZoneStats[] = ZONES.map((zone, z) => {
    const fga = row.zonesFga[z];
    const fgm = row.zonesFgm[z];
    const teamPct = fga > 0 ? fgm / fga : null;
    const leaguePct = league.zoneFgPct[z];
    const attemptShare = totalFga > 0 ? fga / totalFga : 0;
    const leagueShare = league.zoneAttemptShare[z];
    const pointValue = zone.points;
    return {
      zoneKey: zone.key,
      zoneLabel: zone.label,
      points: pointValue,
      fgm,
      fga,
      fgPct: teamPct != null ? Math.round(teamPct * 1000) / 10 : null,
      leagueFgPct: Math.round(leaguePct * 1000) / 10,
      attemptShare: Math.round(attemptShare * 1000) / 10,
      leagueAttemptShare: Math.round(leagueShare * 1000) / 10,
      pointsPerShot: teamPct != null ? Math.round(teamPct * pointValue * 1000) / 1000 : null,
      xPointsPerShot: Math.round(leaguePct * pointValue * 1000) / 1000,
      shotMixEdge: Math.round((attemptShare - leagueShare) * 1000) / 10,
      shotMakingEdge: teamPct != null ? Math.round((teamPct - leaguePct) * 1000) / 10 : null,
    };
  });

  // xPPS = sum(team attempt share × league PPS for that zone)
  const expectedPPS = zones.reduce((sum, z, idx) => {
    return sum + (z.fga / Math.max(totalFga, 1)) * league.zonePps[idx];
  }, 0);
  // Actual PPS = total points from FG / total FGA
  const actualPoints = zones.reduce((sum, z) => sum + z.fgm * z.points, 0);
  const actualPPS = totalFga > 0 ? actualPoints / totalFga : 0;

  return {
    team: row.teamName,
    teamId: row.teamId,
    season,
    totals: {
      fga: totalFga,
      fgm: totalFgm,
      fgPct: Math.round(teamFgPct * 1000) / 10,
    },
    actualPPS: Math.round(actualPPS * 1000) / 1000,
    expectedPPS: Math.round(expectedPPS * 1000) / 1000,
    shotQualityIndex: Math.round((expectedPPS - league.leagueAvgPps) * 1000) / 10,
    shotMakingIndex: Math.round((actualPPS - expectedPPS) * 1000) / 10,
    leagueAvgPPS: Math.round(league.leagueAvgPps * 1000) / 1000,
    zones,
  };
}

// ============================================================
// Visualization payloads (Baseball-Savant-style)
// ============================================================

function buildVisualizations(t: NBATeamShotValue): ChatVisualization[] {
  const viz: ChatVisualization[] = [];

  // 1. Shot-mix edge bar chart (team share vs league share per zone)
  viz.push({
    id: `shot-mix-${t.teamId}`,
    kind: 'bar',
    title: `${t.team} shot diet vs league`,
    subtitle: 'Share of attempts by zone — positive = more of those shots than average',
    categories: t.zones.map((z) => z.zoneLabel),
    series: [
      {
        name: t.team,
        color: '#E5B94A',
        values: t.zones.map((z) => z.attemptShare),
      },
      {
        name: 'League avg',
        color: '#7C8BA1',
        values: t.zones.map((z) => z.leagueAttemptShare),
      },
    ],
    valueFormat: 'decimal_1',
  });

  // 2. Shot-making vs league FG% bar chart
  viz.push({
    id: `shot-making-${t.teamId}`,
    kind: 'bar',
    title: `${t.team} FG% vs league by zone`,
    subtitle: 'Gap between actual make rate and league average for the same shot',
    categories: t.zones.map((z) => z.zoneLabel),
    series: [
      {
        name: `${t.team} FG%`,
        color: '#4FC3F7',
        values: t.zones.map((z) => z.fgPct),
      },
      {
        name: 'League FG%',
        color: '#7C8BA1',
        values: t.zones.map((z) => z.leagueFgPct),
      },
    ],
    valueFormat: 'decimal_1',
  });

  // 3. xPPS vs actual PPS — Moneyball money-shot visual
  const qualityBand = t.shotQualityIndex >= 3 ? 'elite' : t.shotQualityIndex >= 1 ? 'good' : t.shotQualityIndex >= -1 ? 'average' : 'poor';
  const makingBand = t.shotMakingIndex >= 2 ? 'hot' : t.shotMakingIndex >= -2 ? 'neutral' : 'cold';
  viz.push({
    id: `pps-breakdown-${t.teamId}`,
    kind: 'radial_profile',
    title: `${t.team} Moneyball shot profile`,
    subtitle: `Quality: ${qualityBand} · Making: ${makingBand}`,
    entity: {
      name: t.team,
      subtitle: `${t.totals.fga} FGA tracked · season ${t.season}`,
      meta: [
        `Actual PPS ${t.actualPPS.toFixed(2)}`,
        `xPPS ${t.expectedPPS.toFixed(2)}`,
        `League ${t.leagueAvgPPS.toFixed(2)}`,
      ],
    },
    metrics: [
      { label: 'Shot Quality', value: t.shotQualityIndex, color: '#E5B94A' },
      { label: 'Shot Making', value: t.shotMakingIndex, color: '#4FC3F7' },
      { label: 'Rim Share %', value: t.zones[0].attemptShare, color: '#F07178' },
      { label: '3PT Share %', value:
        Math.round((t.zones[3].attemptShare + t.zones[4].attemptShare + t.zones[5].attemptShare) * 10) / 10,
        color: '#82AAFF',
      },
    ],
    footer: 'Shot Quality = expected PPS above league avg (shot diet). Shot Making = actual PPS above expected (finishing).',
  });

  return viz;
}

function buildSummary(t: NBATeamShotValue): string {
  const qualityVerdict = t.shotQualityIndex >= 2
    ? 'generates elite shot quality'
    : t.shotQualityIndex >= 0.5
      ? 'gets slightly better shots than league average'
      : t.shotQualityIndex >= -0.5
        ? 'has a league-average shot diet'
        : 'settles for worse shots than league average';
  const makingVerdict = t.shotMakingIndex >= 2
    ? 'finishes hot relative to expected'
    : t.shotMakingIndex >= 0
      ? 'finishes roughly as expected'
      : t.shotMakingIndex >= -2
        ? 'is slightly cold on finishing'
        : 'is shooting well below expected — regression candidate';
  const rimShare = t.zones[0].attemptShare;
  const threeShare = t.zones[3].attemptShare + t.zones[4].attemptShare + t.zones[5].attemptShare;
  return `${t.team} ${qualityVerdict} (xPPS ${t.expectedPPS.toFixed(2)} vs league ${t.leagueAvgPPS.toFixed(2)}) and ${makingVerdict} (actual PPS ${t.actualPPS.toFixed(2)}). Their shot diet is ${rimShare.toFixed(1)}% at the rim and ${threeShare.toFixed(1)}% from three across ${t.totals.fga} attempts.`;
}

// ============================================================
// Public API
// ============================================================

function matchTeamRow(rows: RawZoneRow[], teamName: string): RawZoneRow | null {
  const needle = teamName.toLowerCase();
  const exact = rows.find((r) => r.teamName.toLowerCase() === needle);
  if (exact) return exact;
  // ESPN says "Los Angeles Clippers" where the NBA says "LA Clippers", and
  // "nets" is inside "hornets", so compare the nickname as a whole word first
  const nickname = needle.split(/\s+/).pop();
  const byNickname = rows.filter((r) => r.teamName.toLowerCase().split(/\s+/).pop() === nickname);
  if (byNickname.length === 1) return byNickname[0];
  return (
    rows.find((r) =>
      r.teamName.toLowerCase().includes(needle) ||
      needle.includes(r.teamName.toLowerCase()) ||
      (r.teamAbbreviation && r.teamAbbreviation.toLowerCase() === needle),
    ) ?? null
  );
}

/**
 * Get shot-value analysis for a single NBA team — the Baseball Savant pull.
 */
export async function getNBAShotValue(
  _supabase: SupabaseClient,
  teamName: string,
  options?: { season?: string; seasonType?: 'Regular Season' | 'Playoffs' },
): Promise<NBATeamShotValue | { error: string }> {
  const season = options?.season || formatNBASeason(getCurrentNBASeason());
  const seasonType = options?.seasonType || 'Regular Season';
  let rows: RawZoneRow[];
  try {
    rows = await fetchLeagueShotLocations(season, seasonType);
  } catch (err) {
    return { error: `Failed to fetch NBA shot locations: ${(err as Error).message}` };
  }
  if (!rows.length) return { error: 'No NBA shot-location data returned.' };

  const target = matchTeamRow(rows, teamName);
  if (!target) return { error: `Could not find NBA team "${teamName}" in shot-location data.` };

  const league = aggregateLeague(rows);
  const base = buildTeamShotValue(target, league, season);

  // Compute rankings against all teams
  const allBase = rows.map((r) => buildTeamShotValue(r, league, season));
  const qualityValues = allBase.map((t) => t.shotQualityIndex).sort((a, b) => a - b);
  const makingValues = allBase.map((t) => t.shotMakingIndex).sort((a, b) => a - b);

  const result: NBATeamShotValue = {
    ...base,
    rankings: {
      shotQuality: percentile(qualityValues, base.shotQualityIndex),
      shotMaking: percentile(makingValues, base.shotMakingIndex),
    },
    summary: '',
    visualizations: [],
  };
  result.summary = buildSummary(result);
  result.visualizations = buildVisualizations(result);
  return result;
}

/**
 * League-wide shot-value table — ranks every team by shotQualityIndex.
 * Useful for matchup scouting and identifying regression candidates.
 */
export async function getNBALeagueShotValueTable(
  _supabase: SupabaseClient,
  options?: { season?: string; seasonType?: 'Regular Season' | 'Playoffs' },
): Promise<{
  season: string;
  leagueAvgPPS: number;
  teams: NBATeamShotValue[];
} | { error: string }> {
  const season = options?.season || formatNBASeason(getCurrentNBASeason());
  const seasonType = options?.seasonType || 'Regular Season';
  let rows: RawZoneRow[];
  try {
    rows = await fetchLeagueShotLocations(season, seasonType);
  } catch (err) {
    return { error: `Failed to fetch NBA shot locations: ${(err as Error).message}` };
  }
  if (!rows.length) return { error: 'No NBA shot-location data returned.' };

  const league = aggregateLeague(rows);
  const qualityValues: number[] = [];
  const makingValues: number[] = [];
  const base = rows.map((r) => {
    const b = buildTeamShotValue(r, league, season);
    qualityValues.push(b.shotQualityIndex);
    makingValues.push(b.shotMakingIndex);
    return b;
  });
  qualityValues.sort((a, b) => a - b);
  makingValues.sort((a, b) => a - b);

  const teams: NBATeamShotValue[] = base.map((b) => {
    const full: NBATeamShotValue = {
      ...b,
      rankings: {
        shotQuality: percentile(qualityValues, b.shotQualityIndex),
        shotMaking: percentile(makingValues, b.shotMakingIndex),
      },
      summary: '',
      visualizations: [],
    };
    full.summary = buildSummary(full);
    return full;
  });

  teams.sort((a, b) => b.shotQualityIndex - a.shotQualityIndex);

  return {
    season,
    leagueAvgPPS: Math.round(league.leagueAvgPps * 1000) / 1000,
    teams,
  };
}
