#!/usr/bin/env node
// Walk-forward backtest of MLB hitter projections (hits, total bases, HR)
// against mili_mlb_hitter_gamelogs, with platoon variants.
//
//   npm run backtest:hitters

import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { createSupabaseFromEnv, fetchAllRows } from './lib/common.mjs';
import { runHitterBacktest } from '../dist/projections.mjs';

const VARIANTS = [
  { variant: 'base (no platoon)', options: { usePlatoon: false } },
  { variant: 'platoon shrink120', options: { usePlatoon: true, platoonShrinkPA: 120 } },
  { variant: 'platoon shrink60', options: { usePlatoon: true, platoonShrinkPA: 60 } },
  { variant: 'base decay .99', options: { usePlatoon: false, decay: 0.99 } },
  { variant: 'platoon120 decay .99', options: { usePlatoon: true, platoonShrinkPA: 120, decay: 0.99 } },
];

async function main() {
  const supabase = await createSupabaseFromEnv();

  const appearances = (await fetchAllRows(
    supabase, 'mili_mlb_hitter_gamelogs',
    'batter_id, game_pk, game_date, team_id, pa, h, doubles, triples, hr',
    q => q.order('game_date', { ascending: true }).order('batter_id', { ascending: true }).order('game_pk', { ascending: true }),
  )).map(r => ({
    batterId: r.batter_id,
    gamePk: r.game_pk,
    date: r.game_date,
    teamId: r.team_id,
    pa: r.pa ?? 0,
    hits: r.h ?? 0,
    totalBases: (r.h ?? 0) + (r.doubles ?? 0) + 2 * (r.triples ?? 0) + 3 * (r.hr ?? 0),
    homeRuns: r.hr ?? 0,
  }));

  const probables = (await fetchAllRows(
    supabase, 'mili_mlb_probables',
    'game_pk, game_date, home_team_id, away_team_id, home_prob_id, away_prob_id',
    q => q.order('game_date', { ascending: true }).order('game_pk', { ascending: true }),
  )).map(r => ({
    gamePk: r.game_pk, date: r.game_date,
    homeTeamId: r.home_team_id, awayTeamId: r.away_team_id,
    homeProbId: r.home_prob_id, awayProbId: r.away_prob_id,
  }));

  const pitcherHand = new Map(
    (await fetchAllRows(
      supabase, 'mili_mlb_players', 'player_id, pitch_hand',
      q => q.order('player_id', { ascending: true }),
    )).filter(r => r.pitch_hand).map(r => [r.player_id, r.pitch_hand]),
  );

  console.error(`Appearances: ${appearances.length}, probables: ${probables.length}, hands: ${pitcherHand.size}. Running ${VARIANTS.length} variants...`);

  const results = VARIANTS.map(({ variant, options }) =>
    runHitterBacktest(appearances, probables, pitcherHand, variant, options));

  const today = new Date().toISOString().slice(0, 10);
  const lines = [
    '# MLB Hitter Projection Backtest',
    '',
    `- Date: ${today}`,
    `- Graded ${results[0].counts.graded} hitter-games (warm-up excluded ${results[0].counts.skippedWarmup});`,
    `  opposing-starter hand known for ${results[0].counts.platoonKnown} of them.`,
    '- Fan baseline = the hitter\'s own season-to-date per-game averages.',
    '',
    '| Variant | Hits MAE | Fan | League | TB MAE | Fan | HR MAE | Fan | Prop Brier |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...results.map(r => [
      `| ${r.variant}`,
      r.hits.mae.toFixed(4), r.hits.naiveMae.toFixed(4), r.hits.leagueMae.toFixed(4),
      r.totalBases.mae.toFixed(4), r.totalBases.naiveMae.toFixed(4),
      r.homeRuns.mae.toFixed(4), r.homeRuns.naiveMae.toFixed(4),
      `${r.propBrier.toFixed(4)} |`,
    ].join(' | ')),
    '',
    `Hits dispersion ratio (Var/Mean): ${results[0].hitsDispersionRatio.toFixed(2)} — 1.0 is Poisson-consistent.`,
    '',
    '## Prop calibration (best variant by hits MAE)',
    '',
  ];
  const best = results.reduce((a, b) => (b.hits.mae < a.hits.mae ? b : a));
  lines.push(`Variant: **${best.variant}**`, '');
  lines.push('| Forecast bin | n | Avg forecast | Observed | Gap |');
  lines.push('| --- | --- | --- | --- | --- |');
  for (const bin of best.propCalibration) {
    lines.push(`| ${(bin.range[0] * 100).toFixed(0)}%–${(bin.range[1] * 100).toFixed(0)}% | ${bin.count} | ${(bin.avgForecast * 100).toFixed(1)}% | ${(bin.observedRate * 100).toFixed(1)}% | ${(bin.gap * 100).toFixed(1)}% |`);
  }
  lines.push('');

  const outDir = path.resolve('qa/projections');
  await mkdir(outDir, { recursive: true });
  const reportPath = path.join(outDir, `hitter-backtest-${today}.md`);
  await writeFile(reportPath, `${lines.join('\n')}\n`, 'utf8');
  await writeFile(path.join(outDir, `hitter-backtest-${today}.json`), JSON.stringify(results, null, 1), 'utf8');

  console.log('');
  console.log('Variant              | Hits MAE | Fan    | TB MAE | Fan    | HR MAE | Fan    | PropBrier');
  console.log('---------------------|----------|--------|--------|--------|--------|--------|----------');
  for (const r of results) {
    console.log([
      r.variant.padEnd(20),
      r.hits.mae.toFixed(4).padStart(8),
      r.hits.naiveMae.toFixed(4).padStart(6),
      r.totalBases.mae.toFixed(4).padStart(6),
      r.totalBases.naiveMae.toFixed(4).padStart(6),
      r.homeRuns.mae.toFixed(4).padStart(6),
      r.homeRuns.naiveMae.toFixed(4).padStart(6),
      r.propBrier.toFixed(4).padStart(9),
    ].join(' | '));
  }
  console.log('');
  console.log(`Graded: ${results[0].counts.graded}; report: ${path.relative(process.cwd(), reportPath)}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
