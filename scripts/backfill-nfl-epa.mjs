#!/usr/bin/env node
// Backfill per-game team EPA from nflverse (free GitHub data releases) into
// mili_nfl_team_game_epa.
//
//   node scripts/backfill-nfl-epa.mjs             # seasons 2023-2026
//   node scripts/backfill-nfl-epa.mjs --dry-run
//
// Idempotent upserts. Rollback: TRUNCATE mili_nfl_team_game_epa;
// Re-run weekly in-season (current-season file grows as weeks complete).

import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { createSupabaseFromEnv, sleep, upsertChunks } from './lib/common.mjs';

const SEASONS = [2023, 2024, 2025, 2026];
const RELEASE_BASE = 'https://github.com/nflverse/nflverse-data/releases/download/stats_team';

/** Minimal CSV parser: handles quoted fields and embedded commas */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i += 1; }
      else if (ch === '"') inQuotes = false;
      else field += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field); field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length > 0) { row.push(field); rows.push(row); }
  return rows;
}

async function fetchSeason(season) {
  const url = `${RELEASE_BASE}/stats_team_week_${season}.csv`;
  const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status} for season ${season}`);
  return response.text();
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const supabase = dryRun ? null : await createSupabaseFromEnv();
  const manifest = { startedAt: new Date().toISOString(), dryRun, seasons: {} };

  const rowsByKey = new Map();
  for (const season of SEASONS) {
    let text;
    try {
      text = await fetchSeason(season);
    } catch (error) {
      console.error(`  skip ${season}: ${error.message}`);
      manifest.seasons[season] = { error: String(error.message) };
      continue;
    }
    const parsed = parseCsv(text);
    const header = parsed[0];
    const col = name => header.indexOf(name);
    const idx = {
      season: col('season'), week: col('week'), team: col('team'),
      seasonType: col('season_type'), gameId: col('game_id'), opponent: col('opponent_team'),
      passingEpa: col('passing_epa'), rushingEpa: col('rushing_epa'),
      attempts: col('attempts'), carries: col('carries'), sacks: col('sacks_suffered'),
    };
    if (Object.values(idx).some(i => i < 0)) {
      console.error(`  skip ${season}: unexpected columns`);
      manifest.seasons[season] = { error: 'unexpected columns' };
      continue;
    }
    let count = 0;
    let skipped = 0;
    for (const fields of parsed.slice(1)) {
      if (fields.length !== header.length) { skipped += 1; continue; }
      const passing = Number(fields[idx.passingEpa]);
      const rushing = Number(fields[idx.rushingEpa]);
      const gameId = fields[idx.gameId];
      const team = fields[idx.team];
      if (!gameId || !team || !Number.isFinite(passing) || !Number.isFinite(rushing)) { skipped += 1; continue; }
      rowsByKey.set(`${gameId}|${team}`, {
        game_id: gameId,
        team,
        season: Number(fields[idx.season]),
        week: Number(fields[idx.week]),
        season_type: fields[idx.seasonType],
        opponent: fields[idx.opponent] || null,
        off_epa: passing + rushing,
        plays: (Number(fields[idx.attempts]) || 0) + (Number(fields[idx.carries]) || 0) + (Number(fields[idx.sacks]) || 0),
      });
      count += 1;
    }
    manifest.seasons[season] = { rows: count, skipped };
    console.error(`season ${season}: ${count} team-game rows${skipped ? ` (${skipped} skipped)` : ''}`);
    await sleep(400);
  }

  const rows = Array.from(rowsByKey.values());
  if (!dryRun && rows.length > 0) {
    await upsertChunks(supabase, 'mili_nfl_team_game_epa', rows, 'game_id,team');
  }
  manifest.totalRows = rows.length;
  manifest.finishedAt = new Date().toISOString();

  const outDir = path.resolve('qa/backfill');
  await mkdir(outDir, { recursive: true });
  const manifestPath = path.join(outDir, `nfl-epa-backfill-${manifest.startedAt.slice(0, 10)}.json`);
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
  console.log(`Manifest: ${path.relative(process.cwd(), manifestPath)}`);
  console.log(`Total team-game rows: ${rows.length}${dryRun ? ' (dry-run)' : ''}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
