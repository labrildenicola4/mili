// Markdown report for per-sport backtest results.
// The renderer is deterministic given results + meta (no Date.now inside).

import type { SourceMetrics, SportBacktestResult } from './types';

export interface ReportMeta {
  generatedAt: string;       // ISO date, supplied by the caller
  datasetDescription: string;
}

const SPORT_LABELS: Record<string, string> = {
  nba: 'NBA', mlb: 'MLB', nhl: 'NHL', ncaab: 'NCAA Basketball',
  cfb: 'College Football', nfl: 'NFL',
};

function pct(value: number | null | undefined, digits = 1): string {
  if (value == null || !Number.isFinite(value)) return '—';
  return `${(value * 100).toFixed(digits)}%`;
}

function num(value: number | null | undefined, digits = 4): string {
  if (value == null || !Number.isFinite(value)) return '—';
  return value.toFixed(digits);
}

function brierRating(brier: number): string {
  return brier < 0.15 ? 'excellent' : brier < 0.20 ? 'good' : brier < 0.25 ? 'acceptable' : 'poor';
}

function sourceRow(label: string, m: SourceMetrics | null): string {
  if (!m) return `| ${label} | — | — | — | — | — | — | — |`;
  return [
    `| ${label}`,
    `${m.n}`,
    `${pct(m.accuracy)} (${m.correct}-${m.n - m.correct})`,
    `${pct(m.accuracyCI.lower, 1)}–${pct(m.accuracyCI.upper, 1)}`,
    `${num(m.brier)}`,
    `${num(m.brierSkill, 3)}`,
    `${num(m.logLoss)}`,
    `${pct(m.ece, 2)} |`,
  ].join(' | ');
}

export function renderBacktestReport(results: SportBacktestResult[], meta: ReportMeta): string {
  const lines: string[] = [];

  lines.push('# Per-Sport Backtest Report');
  lines.push('');
  lines.push(`- Generated: ${meta.generatedAt}`);
  lines.push(`- Dataset: ${meta.datasetDescription}`);
  lines.push('- Method: walk-forward replay. Each game is predicted from state built only from');
  lines.push('  earlier games (incremental Elo + periodically refit logistic regression), then the');
  lines.push('  result updates state. No lookahead; see `scripts/backtest-selftest.mjs` for the');
  lines.push('  prefix-invariance check that enforces this.');
  lines.push('- Model under test: the production ensemble from `src/lib/model/predictor.ts`');
  lines.push('  (Elo 0.4 + logistic regression 0.35, renormalized). The market-odds source never');
  lines.push('  activates because historical odds were not captured — these numbers measure the');
  lines.push('  model alone.');
  lines.push('');

  // ---- Cross-sport summary ----
  lines.push('## Summary: how good is the model at each sport?');
  lines.push('');
  lines.push('| Sport | Graded games | Model accuracy | Home-pick baseline | Edge | Brier | Brier skill | Rating |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');

  for (const result of results) {
    const ens = result.sources.ensemble;
    const label = SPORT_LABELS[result.sport] || result.sport.toUpperCase();
    if (!ens) {
      lines.push(`| ${label} | 0 | — | — | — | — | — | insufficient data |`);
      continue;
    }
    const homeAcc = result.homeWinRate;
    const edge = ens.accuracy - homeAcc;
    lines.push([
      `| ${label}`,
      `${ens.n}`,
      `${pct(ens.accuracy)}`,
      `${pct(homeAcc)}`,
      `${edge >= 0 ? '+' : ''}${(edge * 100).toFixed(1)} pts`,
      `${num(ens.brier)}`,
      `${num(ens.brierSkill, 3)}`,
      `${brierRating(ens.brier)} |`,
    ].join(' | '));
  }
  lines.push('');
  lines.push('*Home-pick baseline = the home team\'s win rate over the graded games (what "always');
  lines.push('pick home" scores). Brier: 0 is perfect, 0.25 is a coin flip. Brier skill > 0 beats');
  lines.push('always predicting the base rate. Ratings use the thresholds in `src/lib/math/statistics.ts`.*');
  lines.push('');

  // ---- Per-sport detail ----
  for (const result of results) {
    const label = SPORT_LABELS[result.sport] || result.sport.toUpperCase();
    lines.push(`## ${label}`);
    lines.push('');

    const c = result.counts;
    lines.push(`- Games in dataset: ${c.totalGames} (replayed ${c.replayed}, skipped ${c.skippedNoScore} score-less)`);
    lines.push(`- Graded: ${c.graded} — warm-up excluded ${c.skippedWarmup} (either team under ${result.options.minPriorGames} prior games)` +
      (c.ties > 0 ? `, tied finals excluded ${c.ties}` : ''));
    lines.push(`- Home win rate (graded window basis): ${pct(result.homeWinRate)}`);
    const reg = result.regressionInfo;
    lines.push(`- Regression: ${reg.refits} refits over ${reg.trainingRows} training rows; active for ${reg.coverage}/${c.graded} graded games`);
    lines.push('');

    if (!result.sources.ensemble) {
      lines.push('Not enough graded games to score this sport.');
      lines.push('');
      continue;
    }

    lines.push('| Source | n | Accuracy | 90% CI | Brier | Brier skill | Log loss | ECE |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
    lines.push(sourceRow('Elo', result.sources.elo));
    lines.push(sourceRow('Regression', result.sources.regression));
    lines.push(sourceRow('**Ensemble**', result.sources.ensemble));
    lines.push(sourceRow('Home-rate baseline', result.sources.homeBaseline));
    lines.push('');

    const ens = result.sources.ensemble;
    if (ens.calibration.length > 0) {
      lines.push('### Calibration (ensemble)');
      lines.push('');
      lines.push('| Forecast bin | n | Avg forecast | Observed home-win rate | Gap |');
      lines.push('| --- | --- | --- | --- | --- |');
      for (const bin of ens.calibration) {
        lines.push(`| ${pct(bin.range[0], 0)}–${pct(bin.range[1], 0)} | ${bin.count} | ${pct(bin.avgForecast)} | ${pct(bin.observedRate)} | ${pct(bin.gap)} |`);
      }
      lines.push('');
    }

    lines.push('### Accuracy by pick confidence (ensemble)');
    lines.push('');
    lines.push('| Confidence | n | Accuracy | Avg confidence |');
    lines.push('| --- | --- | --- | --- |');
    for (const band of ens.confidenceBands) {
      const rangeLabel = `${pct(band.range[0], 0)}–${pct(band.range[1], 0)}`;
      lines.push(`| ${rangeLabel} | ${band.n} | ${pct(band.accuracy)} | ${pct(band.avgConfidence)} |`);
    }
    lines.push('');

    if (result.monthly.length > 1) {
      lines.push('### By month (ensemble)');
      lines.push('');
      lines.push('| Month | n | Accuracy | Brier |');
      lines.push('| --- | --- | --- | --- |');
      for (const slice of result.monthly) {
        lines.push(`| ${slice.month} | ${slice.n} | ${pct(slice.accuracy)} | ${num(slice.brier)} |`);
      }
      lines.push('');
    }
  }

  // ---- Honest limitations ----
  lines.push('## Limitations');
  lines.push('');
  lines.push('- The cache holds roughly one season per sport (less for NFL/CFB), so small-sample');
  lines.push('  sports have wide confidence intervals — read the CI column, not just the point estimate.');
  lines.push('- Cache coverage is thin before January 2026, so graded games concentrate in the');
  lines.push('  2026 portion of each season — treat these as current-season measurements, not');
  lines.push('  multi-season averages.');
  lines.push('- Elo carries across the season boundary inside the cache window, and the earliest');
  lines.push('  weeks lean on the warm-up gate rather than mature ratings.');
  lines.push('- No injuries, lineups, travel, or market odds: this is the pure statistical core.');
  lines.push('- Neutral-site games get no home-Elo bonus here (matches the Elo updater; the live');
  lines.push('  `predictGame` currently always adds the bonus — a known discrepancy this backtest sidesteps).');
  lines.push('- Teams are keyed by ESPN id, so the live fuzzy team-name matching layer is not measured here.');
  lines.push('');

  return `${lines.join('\n')}\n`;
}
