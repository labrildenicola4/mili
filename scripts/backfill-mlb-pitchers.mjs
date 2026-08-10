#!/usr/bin/env node
// Backfill MLB probable starters + pitcher game logs from the free MLB Stats
// API (statsapi.mlb.com — no key, no cost) into backtest-only tables:
//   mili_mlb_probables        one row per MLB game with announced starters
//   mili_mlb_pitcher_gamelogs one row per pitcher appearance (IP, ER, K, BB, HR)
//
// Announced probables are used (not actual starters) because that is what a
// forecaster knows BEFORE the game — the walk-forward-honest choice.
//
//   node scripts/backfill-mlb-pitchers.mjs             # full backfill
//   node scripts/backfill-mlb-pitchers.mjs --dry-run
//
// Idempotent upserts. Rollback:
//   TRUNCATE mili_mlb_probables, mili_mlb_pitcher_gamelogs;

import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import {
  createSupabaseFromEnv, fetchAllRows, fetchJson, sleep, upsertChunks,
} from './lib/common.mjs';

const SCHEDULE_DELAY_MS = 150;
const GAMELOG_DELAY_MS = 120;
const GAMELOG_SEASONS = [2025, 2026];

/** "5.1" innings-pitched notation -> outs (5*3 + 1) */
function ipToOuts(ip) {
  if (ip == null) return null;
  const [whole, frac] = String(ip).split('.');
  const outs = Number(whole) * 3 + Number(frac || 0);
  return Number.isFinite(outs) ? outs : null;
}

async function fetchScheduleDates(supabase) {
  const rows = await fetchAllRows(
    supabase, 'espn_games_cache', 'game_date',
    q => q.eq('sport_type', 'baseball').eq('status', 'final').order('game_date', { ascending: true }),
  );
  return Array.from(new Set(rows.map(r => r.game_date))).sort();
}

function toProbableRow(game) {
  return {
    game_pk: game.gamePk,
    game_date: game.officialDate || game.gameDate?.slice(0, 10),
    game_type: game.gameType ?? null,           // R=regular, S=spring, F/D/L/W=postseason
    state: game.status?.abstractGameState ?? null,
    home_team_id: game.teams?.home?.team?.id ?? null,
    home_team_name: game.teams?.home?.team?.name ?? null,
    away_team_id: game.teams?.away?.team?.id ?? null,
    away_team_name: game.teams?.away?.team?.name ?? null,
    home_prob_id: game.teams?.home?.probablePitcher?.id ?? null,
    home_prob_name: game.teams?.home?.probablePitcher?.fullName ?? null,
    away_prob_id: game.teams?.away?.probablePitcher?.id ?? null,
    away_prob_name: game.teams?.away?.probablePitcher?.fullName ?? null,
    home_score: game.teams?.home?.score ?? null,
    away_score: game.teams?.away?.score ?? null,
  };
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const supabase = await createSupabaseFromEnv();
  const manifest = { startedAt: new Date().toISOString(), dryRun };

  // ---- 1. Probables: one schedule call per cached game date ----
  const dates = await fetchScheduleDates(supabase);
  console.error(`Cached MLB dates to fetch: ${dates.length}`);

  // Keyed by game_pk: suspended/resumed games appear under two schedule
  // dates — keep the latest occurrence so a single upsert never sees dupes.
  const probablesByPk = new Map();
  let scheduleErrors = 0;
  for (const [index, date] of dates.entries()) {
    const url = `https://statsapi.mlb.com/api/v1/schedule?sportId=1&date=${date}&hydrate=probablePitcher`;
    try {
      const payload = await fetchJson(url);
      for (const day of payload.dates || []) {
        for (const game of day.games || []) {
          const row = toProbableRow(game);
          if (row.game_pk && row.game_date) probablesByPk.set(row.game_pk, row);
        }
      }
    } catch (error) {
      scheduleErrors += 1;
      console.error(`  skip ${date}: ${error.message}`);
    }
    if ((index + 1) % 25 === 0) console.error(`  ...${index + 1}/${dates.length} dates`);
    await sleep(SCHEDULE_DELAY_MS);
  }
  const probableRows = Array.from(probablesByPk.values());
  manifest.probables = { dates: dates.length, rows: probableRows.length, errors: scheduleErrors };
  console.error(`Probable rows: ${probableRows.length} (${scheduleErrors} date errors)`);

  if (!dryRun) {
    await upsertChunks(supabase, 'mili_mlb_probables', probableRows, 'game_pk');
  }

  // ---- 2. Game logs for every pitcher who appears as a probable ----
  const pitcherIds = Array.from(new Set(
    probableRows.flatMap(r => [r.home_prob_id, r.away_prob_id]).filter(Boolean),
  )).sort((a, b) => a - b);
  console.error(`Distinct probable pitchers: ${pitcherIds.length}`);

  const logsByKey = new Map(); // `${pitcher_id}:${game_pk}` -> row
  let logErrors = 0;
  let processed = 0;
  for (const pitcherId of pitcherIds) {
    for (const season of GAMELOG_SEASONS) {
      const url = `https://statsapi.mlb.com/api/v1/people/${pitcherId}/stats?stats=gameLog&group=pitching&season=${season}`;
      try {
        const payload = await fetchJson(url);
        for (const split of payload.stats?.[0]?.splits || []) {
          const stat = split.stat || {};
          if (!split.game?.gamePk || !split.date) continue;
          logsByKey.set(`${pitcherId}:${split.game.gamePk}`, {
            pitcher_id: pitcherId,
            game_pk: split.game.gamePk,
            season,
            game_date: split.date,
            ip_outs: ipToOuts(stat.inningsPitched),
            er: stat.earnedRuns ?? null,
            so: stat.strikeOuts ?? null,
            bb: stat.baseOnBalls ?? null,
            h: stat.hits ?? null,
            hr: stat.homeRuns ?? null,
            bf: stat.battersFaced ?? null,
            gs: stat.gamesStarted ?? null,
          });
        }
      } catch (error) {
        logErrors += 1;
      }
      await sleep(GAMELOG_DELAY_MS);
    }
    processed += 1;
    if (processed % 50 === 0) console.error(`  ...${processed}/${pitcherIds.length} pitchers`);
  }
  const logRows = Array.from(logsByKey.values());
  manifest.gamelogs = { pitchers: pitcherIds.length, rows: logRows.length, errors: logErrors };
  console.error(`Game-log rows: ${logRows.length} (${logErrors} fetch errors)`);

  if (!dryRun) {
    await upsertChunks(supabase, 'mili_mlb_pitcher_gamelogs', logRows, 'pitcher_id,game_pk');
  }

  manifest.finishedAt = new Date().toISOString();
  const outDir = path.resolve('qa/backfill');
  await mkdir(outDir, { recursive: true });
  const manifestPath = path.join(outDir, `mlb-pitchers-backfill-${manifest.startedAt.slice(0, 10)}.json`);
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
  console.log(`Manifest: ${path.relative(process.cwd(), manifestPath)}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
