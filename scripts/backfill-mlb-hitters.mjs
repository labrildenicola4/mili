#!/usr/bin/env node
// Backfill MLB hitter game logs + player handedness from the free MLB Stats
// API into mili_mlb_hitter_gamelogs / mili_mlb_players (backtest-only).
//
//   node scripts/backfill-mlb-hitters.mjs             # seasons 2025-2026
//   node scripts/backfill-mlb-hitters.mjs --dry-run
//
// Scope: every hitter with >= 50 PA in a season (~450/season). Handedness is
// fetched for those hitters AND all probable pitchers (platoon splits need
// the opposing starter's throwing hand). Idempotent upserts. Rollback:
//   TRUNCATE mili_mlb_hitter_gamelogs, mili_mlb_players;

import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { createSupabaseFromEnv, fetchAllRows, fetchJson, sleep, upsertChunks } from './lib/common.mjs';

const SEASONS = [2025, 2026];
const MIN_SEASON_PA = 50;
const GAMELOG_DELAY_MS = 120;
const MLB_API = 'https://statsapi.mlb.com/api/v1';

async function enumerateHitters(season) {
  const url = `${MLB_API}/stats?stats=season&group=hitting&season=${season}&playerPool=ALL&limit=3000`;
  const payload = await fetchJson(url);
  const hitters = [];
  for (const split of payload.stats?.[0]?.splits || []) {
    const pa = Number(split.stat?.plateAppearances) || 0;
    if (split.player?.id && pa >= MIN_SEASON_PA) {
      hitters.push({ id: split.player.id, name: split.player.fullName || null });
    }
  }
  return hitters;
}

async function fetchHandedness(playerIds) {
  const rows = [];
  for (let i = 0; i < playerIds.length; i += 100) {
    const chunk = playerIds.slice(i, i + 100);
    try {
      const payload = await fetchJson(`${MLB_API}/people?personIds=${chunk.join(',')}`);
      for (const person of payload.people || []) {
        rows.push({
          player_id: person.id,
          full_name: person.fullName ?? null,
          bat_side: person.batSide?.code ?? null,
          pitch_hand: person.pitchHand?.code ?? null,
        });
      }
    } catch (error) {
      console.error(`  people chunk ${i}: ${error.message}`);
    }
    await sleep(200);
  }
  return rows;
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const supabase = await createSupabaseFromEnv();
  const manifest = { startedAt: new Date().toISOString(), dryRun, seasons: {} };

  // 1. Enumerate hitters per season
  const hitterSeasons = new Map(); // id -> {name, seasons: []}
  for (const season of SEASONS) {
    const hitters = await enumerateHitters(season);
    manifest.seasons[season] = { hitters: hitters.length };
    for (const hitter of hitters) {
      const entry = hitterSeasons.get(hitter.id) || { name: hitter.name, seasons: [] };
      entry.seasons.push(season);
      hitterSeasons.set(hitter.id, entry);
    }
    console.error(`season ${season}: ${hitters.length} hitters with >= ${MIN_SEASON_PA} PA`);
    await sleep(300);
  }

  // 2. Game logs per hitter-season
  const logsByKey = new Map();
  let processed = 0;
  let logErrors = 0;
  for (const [batterId, { seasons }] of hitterSeasons) {
    for (const season of seasons) {
      const url = `${MLB_API}/people/${batterId}/stats?stats=gameLog&group=hitting&season=${season}`;
      try {
        const payload = await fetchJson(url);
        for (const split of payload.stats?.[0]?.splits || []) {
          const stat = split.stat || {};
          if (!split.game?.gamePk || !split.date) continue;
          logsByKey.set(`${batterId}:${split.game.gamePk}`, {
            batter_id: batterId,
            game_pk: split.game.gamePk,
            season,
            game_date: split.date,
            team_id: split.team?.id ?? null,
            opponent_id: split.opponent?.id ?? null,
            pa: stat.plateAppearances ?? null,
            ab: stat.atBats ?? null,
            h: stat.hits ?? null,
            doubles: stat.doubles ?? null,
            triples: stat.triples ?? null,
            hr: stat.homeRuns ?? null,
            bb: stat.baseOnBalls ?? null,
            so: stat.strikeOuts ?? null,
          });
        }
      } catch {
        logErrors += 1;
      }
      await sleep(GAMELOG_DELAY_MS);
    }
    processed += 1;
    if (processed % 50 === 0) console.error(`  ...${processed}/${hitterSeasons.size} hitters`);
  }
  const logRows = Array.from(logsByKey.values());
  manifest.gamelogs = { hitters: hitterSeasons.size, rows: logRows.length, errors: logErrors };
  console.error(`Game-log rows: ${logRows.length} (${logErrors} errors)`);

  // 3. Handedness: hitters + all probable pitchers already in the DB
  const probables = await fetchAllRows(
    supabase, 'mili_mlb_probables', 'home_prob_id, away_prob_id',
    q => q.order('game_pk', { ascending: true }),
  );
  const pitcherIds = new Set();
  for (const row of probables) {
    if (row.home_prob_id) pitcherIds.add(row.home_prob_id);
    if (row.away_prob_id) pitcherIds.add(row.away_prob_id);
  }
  const allIds = Array.from(new Set([...hitterSeasons.keys(), ...pitcherIds]));
  const playerRows = await fetchHandedness(allIds);
  manifest.players = { total: playerRows.length };
  console.error(`Player handedness rows: ${playerRows.length}`);

  if (!dryRun) {
    await upsertChunks(supabase, 'mili_mlb_hitter_gamelogs', logRows, 'batter_id,game_pk');
    await upsertChunks(supabase, 'mili_mlb_players', playerRows, 'player_id');
  }

  manifest.finishedAt = new Date().toISOString();
  const outDir = path.resolve('qa/backfill');
  await mkdir(outDir, { recursive: true });
  const manifestPath = path.join(outDir, `mlb-hitters-backfill-${manifest.startedAt.slice(0, 10)}.json`);
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
  console.log(`Manifest: ${path.relative(process.cwd(), manifestPath)}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
