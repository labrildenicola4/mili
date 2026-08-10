#!/usr/bin/env node
// Backfill per-match team xG from Understat (free, no key) into
// mili_soccer_xg — a backtest-only table. One request per league-season
// (~10 total), mirroring the headers src/lib/understat.ts already uses.
//
//   node scripts/backfill-understat-xg.mjs [--dry-run]
//
// Idempotent upserts. Rollback: TRUNCATE mili_soccer_xg;

import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { createSupabaseFromEnv, sleep, upsertChunks } from './lib/common.mjs';

// Understat league key -> fixtures_cache league_code
const LEAGUES = [
  { understat: 'EPL', code: 'PL' },
  { understat: 'La_liga', code: 'PD' },
  { understat: 'Bundesliga', code: 'BL1' },
  { understat: 'Serie_A', code: 'SA' },
  { understat: 'Ligue_1', code: 'FL1' },
];
// 2025 = the completed 2025-26 season; 2026 fills as the new season runs
const SEASONS = [2025, 2026];

const REQUEST_DELAY_MS = 1500; // be polite — it's a free community resource

async function fetchLeagueSeason(understatKey, season) {
  const response = await fetch(`https://understat.com/getLeagueData/${understatKey}/${season}`, {
    headers: {
      'User-Agent': 'BallKnowledge/1.0',
      'X-Requested-With': 'XMLHttpRequest',
    },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`Understat ${response.status} for ${understatKey}/${season}`);
  return response.json();
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const supabase = dryRun ? null : await createSupabaseFromEnv();
  const manifest = { startedAt: new Date().toISOString(), dryRun, leagues: {} };

  const rowsByKey = new Map(); // league|team|date -> row (dedupe across seasons)
  for (const { understat, code } of LEAGUES) {
    for (const season of SEASONS) {
      let payload;
      try {
        payload = await fetchLeagueSeason(understat, season);
      } catch (error) {
        console.error(`  skip ${understat}/${season}: ${error.message}`);
        manifest.leagues[`${code}:${season}`] = { error: String(error.message) };
        await sleep(REQUEST_DELAY_MS);
        continue;
      }
      let count = 0;
      for (const team of Object.values(payload.teams || {})) {
        for (const match of team.history || []) {
          const matchDate = String(match.date || '').slice(0, 10);
          if (!matchDate || !team.title) continue;
          rowsByKey.set(`${code}|${team.title}|${matchDate}`, {
            league_code: code,
            season,
            team_name: team.title,
            match_date: matchDate,
            h_a: match.h_a,
            xg: match.xG ?? null,
            xga: match.xGA ?? null,
            scored: match.scored ?? null,
            missed: match.missed ?? null,
          });
          count += 1;
        }
      }
      manifest.leagues[`${code}:${season}`] = { rows: count };
      console.error(`${code} season ${season}: ${count} team-match rows`);
      await sleep(REQUEST_DELAY_MS);
    }
  }

  const rows = Array.from(rowsByKey.values());
  if (!dryRun && rows.length > 0) {
    await upsertChunks(supabase, 'mili_soccer_xg', rows, 'league_code,team_name,match_date');
  }
  manifest.totalRows = rows.length;
  manifest.finishedAt = new Date().toISOString();

  const outDir = path.resolve('qa/backfill');
  await mkdir(outDir, { recursive: true });
  const manifestPath = path.join(outDir, `understat-xg-backfill-${manifest.startedAt.slice(0, 10)}.json`);
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
  console.log(`Manifest: ${path.relative(process.cwd(), manifestPath)}`);
  console.log(`Total team-match rows: ${rows.length}${dryRun ? ' (dry-run, not written)' : ''}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
