#!/usr/bin/env node
// Daily injury-report snapshot (free ESPN API) into mili_injury_snapshots.
//   30 9 * * *  cd /path/to/mili && node scripts/snapshot-injuries.mjs
//
// Injury-aware models can only ever be backtested against injury history
// that was captured before the games were played — this script is how that
// history starts existing. Idempotent per day (upsert on the daily key).

import process from 'node:process';
import { createSupabaseFromEnv, fetchJson, sleep, upsertChunks } from './lib/common.mjs';

const SOURCES = [
  { sport: 'nfl', path: 'football/nfl' },
  { sport: 'nba', path: 'basketball/nba' },
  { sport: 'mlb', path: 'baseball/mlb' },
  { sport: 'nhl', path: 'hockey/nhl' },
];

async function main() {
  const supabase = await createSupabaseFromEnv();
  const snapshotDate = new Date().toISOString().slice(0, 10);
  const rows = [];

  for (const { sport, path } of SOURCES) {
    let payload;
    try {
      payload = await fetchJson(`https://site.api.espn.com/apis/site/v2/sports/${path}/injuries`);
    } catch (error) {
      console.error(`  ${sport}: ${error.message}`);
      continue;
    }
    let count = 0;
    for (const team of payload.injuries || []) {
      for (const injury of team.injuries || []) {
        const player = injury.athlete?.displayName;
        if (!player) continue;
        rows.push({
          snapshot_date: snapshotDate,
          sport,
          team: team.displayName || 'Unknown',
          player,
          position: injury.athlete?.position?.abbreviation ?? null,
          status: injury.status ?? null,
          detail: injury.details?.type ?? null,
          raw: { date: injury.date ?? null },
        });
        count += 1;
      }
    }
    console.error(`  ${sport}: ${count} player rows`);
    await sleep(300);
  }

  if (rows.length > 0) {
    // Duplicate players within a team feed (rare) — keep the last occurrence
    const byKey = new Map();
    for (const row of rows) byKey.set(`${row.sport}|${row.team}|${row.player}`, row);
    await upsertChunks(supabase, 'mili_injury_snapshots',
      Array.from(byKey.values()), 'snapshot_date,sport,team,player');
  }
  console.log(`Injury snapshot ${snapshotDate}: ${rows.length} rows.`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
