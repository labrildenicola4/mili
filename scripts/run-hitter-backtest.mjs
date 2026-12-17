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
import { DEFAULT_HOLDOUT_FROM } from './lib/holdout.mjs';

// Every variant pins the count-model knobs explicitly so the panel stays
// comparable as DEFAULT_HITTER_OPTIONS moves with adopted winners.
const POISSON = { binomialWeight: 0, tbCompound: false };
const VARIANTS = [
  { variant: 'base (no platoon)', options: { usePlatoon: false, ...POISSON } },
  { variant: 'platoon shrink120', options: { usePlatoon: true, platoonShrinkPA: 120, ...POISSON } },
  { variant: 'platoon shrink60', options: { usePlatoon: true, platoonShrinkPA: 60, ...POISSON } },
  // Count-model grid for prop probabilities: 0 = pure Poisson, 1 = pure
  // binomial(PA, rate); dispersion-matching (Var/Mean 0.91) predicts ~0.375.
  { variant: 'platoon120 binom .25', options: { usePlatoon: true, platoonShrinkPA: 120, binomialWeight: 0.25, tbCompound: false } },
  { variant: 'platoon120 binom .375', options: { usePlatoon: true, platoonShrinkPA: 120, binomialWeight: 0.375, tbCompound: false } },
  { variant: 'platoon120 binom .5', options: { usePlatoon: true, platoonShrinkPA: 120, binomialWeight: 0.5, tbCompound: false } },
  { variant: 'platoon120 binom 1.0', options: { usePlatoon: true, platoonShrinkPA: 120, binomialWeight: 1, tbCompound: false } },
  // Compound TB O1.5 (hit-count model + singles-per-hit), alone and combined
  { variant: 'platoon120 tbCompound', options: { usePlatoon: true, platoonShrinkPA: 120, binomialWeight: 0, tbCompound: true } },
  { variant: 'DEFAULT: binom .375 tbC', options: { usePlatoon: true, platoonShrinkPA: 120, binomialWeight: 0.375, tbCompound: true } },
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
    singles: Math.max(0, (r.h ?? 0) - (r.doubles ?? 0) - (r.triples ?? 0) - (r.hr ?? 0)),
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
    `  opposing-starter hand known for ${Math.max(...results.map(r => r.counts.platoonKnown))} of them.`,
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
    '## Prop Brier by prop type',
    '',
    '| Variant | Hits O0.5 | Hits O1.5 | TB O1.5 | HR |',
    '| --- | --- | --- | --- | --- |',
    ...results.map(r => `| ${r.variant} | ${r.propBrierByType.hits_0_5.toFixed(4)} | ${r.propBrierByType.hits_1_5.toFixed(4)} | ${r.propBrierByType.totalBases_1_5.toFixed(4)} | ${r.propBrierByType.homeRun.toFixed(4)} |`),
    '',
  ];
  const calibrationTable = (result) => {
    lines.push(`Variant: **${result.variant}** (prop Brier ${result.propBrier.toFixed(4)})`, '');
    lines.push('| Forecast bin | n | Avg forecast | Observed | Gap |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const bin of result.propCalibration) {
      lines.push(`| ${(bin.range[0] * 100).toFixed(0)}%–${(bin.range[1] * 100).toFixed(0)}% | ${bin.count} | ${(bin.avgForecast * 100).toFixed(1)}% | ${(bin.observedRate * 100).toFixed(1)}% | ${(bin.gap * 100).toFixed(1)}% |`);
    }
    lines.push('');
  };
  lines.push('## Prop calibration (pure Poisson baseline)', '');
  const poisson = results.find(r => (r.options.binomialWeight ?? 0) === 0 && !r.options.tbCompound) ?? results[0];
  calibrationTable(poisson);
  const countModels = results.filter(r => (r.options.binomialWeight ?? 0) > 0 || r.options.tbCompound);
  if (countModels.length) {
    const bestCount = countModels.reduce((a, b) => (b.propBrier < a.propBrier ? b : a));
    lines.push(`## Prop calibration (best count model: binomialWeight ${bestCount.options.binomialWeight}, tbCompound ${bestCount.options.tbCompound})`, '');
    calibrationTable(bestCount);
  }

  // Out-of-sample check of the Aug 2026 count-model choice
  const holdoutPanel = [VARIANTS.find(v => v.variant === 'platoon shrink120'), VARIANTS.at(-1)];
  const holdout = holdoutPanel.map(({ variant, options }) => ({
    variant,
    tunedOn: runHitterBacktest(appearances, probables, pitcherHand, variant, options, { before: DEFAULT_HOLDOUT_FROM }),
    holdout: runHitterBacktest(appearances, probables, pitcherHand, variant, options, { from: DEFAULT_HOLDOUT_FROM }),
  }));
  lines.push(`## Out-of-sample holdout (games from ${DEFAULT_HOLDOUT_FROM})`, '');
  lines.push('The count model was chosen on games before this date. Same walk-forward;');
  lines.push('only the grading window differs.', '');
  lines.push('| Variant | Window | Graded | Hits MAE | Fan hits MAE | TB MAE | Prop Brier | TB O1.5 Brier |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const row of holdout) {
    for (const [label, r] of [['tuned-on', row.tunedOn], ['holdout', row.holdout]]) {
      lines.push(`| ${row.variant} | ${label} | ${r.counts.graded} | ${r.hits.mae.toFixed(3)} | ${r.hits.naiveMae.toFixed(3)} | ${r.totalBases.mae.toFixed(3)} | ${r.propBrier.toFixed(4)} | ${r.propBrierByType.totalBases_1_5.toFixed(4)} |`);
    }
  }
  lines.push('');

  const outDir = path.resolve('qa/projections');
  await mkdir(outDir, { recursive: true });
  const reportPath = path.join(outDir, `hitter-backtest-${today}.md`);
  await writeFile(reportPath, `${lines.join('\n')}\n`, 'utf8');
  await writeFile(path.join(outDir, `hitter-backtest-${today}.json`), JSON.stringify({ results, holdout }, null, 1), 'utf8');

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
