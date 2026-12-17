#!/usr/bin/env node
// Walk-forward backtest of MLB starting-pitcher projections (strikeouts +
// innings) against mili_mlb_pitcher_gamelogs / mili_mlb_probables.
//
//   npm run backtest:pitchers
//
// Grades the Marcel-class projection against two baselines per start:
//   - fan baseline: the pitcher's own unshrunk season-to-date K/start
//   - league baseline: league-average K/start for everyone
// plus Poisson prop calibration (P(over 3.5..7.5 K)) and a dispersion check.
// Variant panel measures whether the opponent adjustment earns its place.

import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { createSupabaseFromEnv, fetchAllRows } from './lib/common.mjs';
import { runPitcherBacktest } from '../dist/projections.mjs';
import { DEFAULT_HOLDOUT_FROM } from './lib/holdout.mjs';

const VARIANTS = [
  // workloadShrinkStarts 10 measured as over-shrinkage (dragged established
  // pitchers ~25% to league mean and lost to the fan baseline) — panel
  // explores the properly mild constants
  { variant: 'rate*BF .97 shrink3', options: { kBiasWeight: 0, opponentAlpha: 0, workloadShrinkStarts: 3 } },
  { variant: 'rate*BF .97 shrink1', options: { kBiasWeight: 0, opponentAlpha: 0, workloadShrinkStarts: 1 } },
  { variant: 'rate*BF .97 s1 + opp dmp', options: { kBiasWeight: 0, opponentAlpha: 0.5, workloadShrinkStarts: 1 } },
  { variant: 'direct .97 shrink3', options: { kBiasWeight: 0, opponentAlpha: 0, workloadShrinkStarts: 3, directK: true } },
  { variant: 'direct .98 shrink3', options: { kBiasWeight: 0, opponentAlpha: 0, decay: 0.98, workloadShrinkStarts: 3, directK: true } },
  { variant: 'rate*BF .97 s3 + opp dmp', options: { kBiasWeight: 0, opponentAlpha: 0.5, workloadShrinkStarts: 3 } },
  { variant: 'direct .97 s3 + opp dmp', options: { kBiasWeight: 0, opponentAlpha: 0.5, workloadShrinkStarts: 3, directK: true } },
  // Walk-forward residual-mean bias correction on the default (mean projected
  // K ran ~0.2 above actual): weight grid, 0 = off
  { variant: 'default + bias .5', options: { kBiasWeight: 0.5 } },
  { variant: 'DEFAULT: s1 + opp + bias 1', options: { kBiasWeight: 1 } },
];

async function main() {
  const supabase = await createSupabaseFromEnv();

  const appearances = (await fetchAllRows(
    supabase, 'mili_mlb_pitcher_gamelogs',
    'pitcher_id, game_pk, game_date, ip_outs, so, bf, gs',
    q => q.order('game_date', { ascending: true }).order('pitcher_id', { ascending: true }).order('game_pk', { ascending: true }),
  )).map(r => ({
    pitcherId: r.pitcher_id,
    gamePk: r.game_pk,
    date: r.game_date,
    ipOuts: r.ip_outs ?? 0,
    so: r.so ?? 0,
    bf: r.bf ?? 0,
    gs: r.gs ?? 0,
  }));

  const probables = (await fetchAllRows(
    supabase, 'mili_mlb_probables',
    'game_pk, game_date, home_team_id, away_team_id, home_prob_id, away_prob_id',
    q => q.order('game_date', { ascending: true }).order('game_pk', { ascending: true }),
  )).map(r => ({
    gamePk: r.game_pk,
    date: r.game_date,
    homeTeamId: r.home_team_id,
    awayTeamId: r.away_team_id,
    homeProbId: r.home_prob_id,
    awayProbId: r.away_prob_id,
  }));

  console.error(`Appearances: ${appearances.length}, probable games: ${probables.length}. Running ${VARIANTS.length} variants...`);

  const results = VARIANTS.map(({ variant, options }) =>
    runPitcherBacktest(appearances, probables, variant, options));

  // Out-of-sample check of the Aug 2026 choice (bias weight 1): the same
  // walk-forward, graded separately before and after the selection date
  const holdoutPanel = [
    { variant: 'no bias correction', options: { kBiasWeight: 0 } },
    ...VARIANTS.slice(-2),
  ];
  const holdout = holdoutPanel.map(({ variant, options }) => ({
    variant,
    tunedOn: runPitcherBacktest(appearances, probables, variant, options, { before: DEFAULT_HOLDOUT_FROM }),
    holdout: runPitcherBacktest(appearances, probables, variant, options, { from: DEFAULT_HOLDOUT_FROM }),
  }));

  const today = new Date().toISOString().slice(0, 10);
  const lines = [
    '# MLB Pitcher Projection Backtest',
    '',
    `- Date: ${today}`,
    `- Walk-forward over ${results[0].counts.starts} announced starts; graded ${results[0].counts.graded}`,
    `  (warm-up excluded ${results[0].counts.skippedWarmup}, scratched probables ${results[0].counts.scratched}).`,
    '- MAE in strikeouts. "Fan baseline" = the pitcher\'s own season-to-date average;',
    '  the model must beat it out of sample to claim industry standard.',
    '',
    '| Variant | K MAE | K RMSE | Fan MAE | League MAE | IP MAE | Prop Brier | Mean proj K | Dispersion |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...results.map(r => [
      `| ${r.variant}`,
      r.kMetrics.mae.toFixed(3),
      r.kMetrics.rmse.toFixed(3),
      r.kMetrics.naiveMae.toFixed(3),
      r.kMetrics.leagueMae.toFixed(3),
      r.outsMae.toFixed(3),
      r.propBrier.toFixed(4),
      r.kMetrics.meanProjected.toFixed(2),
      `${r.kMetrics.dispersionRatio.toFixed(2)} |`,
    ].join(' | ')),
    '',
    `Mean actual K/start ${results[0].kMetrics.meanActual.toFixed(2)} (compare each variant's mean projected K above).`,
    'Dispersion ratio is Var/Mean of actual strikeouts: 1.0 means the Poisson prop',
    'assumption is sound; materially above 1 means over-dispersion (props would need',
    'a negative binomial).',
    '',
    '## Prop calibration (best variant by K MAE)',
    '',
  ];

  const best = results.reduce((a, b) => (b.kMetrics.mae < a.kMetrics.mae ? b : a));
  lines.push(`Variant: **${best.variant}**`, '');
  lines.push('| Forecast bin | n | Avg forecast | Observed over-rate | Gap |');
  lines.push('| --- | --- | --- | --- | --- |');
  for (const bin of best.propCalibration) {
    lines.push(`| ${(bin.range[0] * 100).toFixed(0)}%–${(bin.range[1] * 100).toFixed(0)}% | ${bin.count} | ${(bin.avgForecast * 100).toFixed(1)}% | ${(bin.observedRate * 100).toFixed(1)}% | ${(bin.gap * 100).toFixed(1)}% |`);
  }
  lines.push('');

  lines.push(`## Out-of-sample holdout (starts from ${DEFAULT_HOLDOUT_FROM})`, '');
  lines.push('The bias weight was chosen on starts before this date. Same walk-forward');
  lines.push('(the tracker learns from every prior start); only the grading window differs.', '');
  lines.push('| Variant | Window | Graded | K MAE | Fan MAE | Prop Brier | Mean proj K | Mean actual K |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const row of holdout) {
    for (const [label, r] of [['tuned-on', row.tunedOn], ['holdout', row.holdout]]) {
      lines.push(`| ${row.variant} | ${label} | ${r.counts.graded} | ${r.kMetrics.mae.toFixed(3)} | ${r.kMetrics.naiveMae.toFixed(3)} | ${r.propBrier.toFixed(4)} | ${r.kMetrics.meanProjected.toFixed(2)} | ${r.kMetrics.meanActual.toFixed(2)} |`);
    }
  }
  lines.push('');

  const outDir = path.resolve('qa/projections');
  await mkdir(outDir, { recursive: true });
  const reportPath = path.join(outDir, `pitcher-backtest-${today}.md`);
  await writeFile(reportPath, `${lines.join('\n')}\n`, 'utf8');
  await writeFile(path.join(outDir, `pitcher-backtest-${today}.json`), JSON.stringify({ results, holdout }, null, 1), 'utf8');

  console.log('');
  console.log('Variant                     | K MAE  | Fan MAE | League MAE | Prop Brier | Mean K');
  console.log('----------------------------|--------|---------|------------|------------|-------');
  for (const r of results) {
    console.log([
      r.variant.padEnd(27),
      r.kMetrics.mae.toFixed(3).padStart(6),
      r.kMetrics.naiveMae.toFixed(3).padStart(7),
      r.kMetrics.leagueMae.toFixed(3).padStart(10),
      r.propBrier.toFixed(4).padStart(10),
      r.kMetrics.meanProjected.toFixed(2).padStart(6),
    ].join(' | '));
  }
  console.log('');
  console.log(`Graded starts: ${results[0].counts.graded}; report: ${path.relative(process.cwd(), reportPath)}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
