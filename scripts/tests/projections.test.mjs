// Unit tests for the pitcher projection engine (dist/projections.mjs).

import test from 'node:test';
import assert from 'node:assert/strict';
import { PitcherProjectionTracker, runPitcherBacktest } from '../../dist/projections.mjs';

function starts(pitcherId, count, { so = 6, bf = 24, outs = 18, from = 1, month = '04' } = {}) {
  return Array.from({ length: count }, (_, i) => ({
    pitcherId,
    gamePk: pitcherId * 1000 + from + i,
    date: `2026-${month}-${String(from + i).padStart(2, '0')}`,
    ipOuts: outs, so, bf, gs: 1,
  }));
}

/** League filler so the tracker's league gate opens */
function leagueFiller() {
  const rows = [];
  for (let p = 0; p < 30; p += 1) {
    rows.push(...starts(900 + p, 20, { so: 5, bf: 23, outs: 17 }));
  }
  return rows;
}

test('projection shrinks small samples toward league, not large ones', () => {
  const appearances = [
    ...leagueFiller(),
    ...starts(1, 30, { so: 9, bf: 24 }),  // established ace
    ...starts(2, 6, { so: 9, bf: 24 }),   // small-sample ace
  ];
  const tracker = new PitcherProjectionTracker(appearances, []);
  tracker.advanceTo('2026-08-01');
  const established = tracker.project(1, null);
  const smallSample = tracker.project(2, null);
  assert.ok(established.projectedK > 8, `established ace ${established.projectedK}`);
  assert.ok(smallSample.projectedK < established.projectedK,
    'small sample must sit closer to league than the established ace');
  assert.ok(smallSample.projectedK > 5.5, 'but still above league average');
});

test('relief appearances must not distort per-start workload', () => {
  const base = [...leagueFiller(), ...starts(1, 15, { so: 6, bf: 24, outs: 18 })];
  const withRelief = [
    ...base,
    // 10 short relief outings (gs=0) interleaved late
    ...Array.from({ length: 10 }, (_, i) => ({
      pitcherId: 1, gamePk: 5000 + i, date: `2026-06-${String(i + 1).padStart(2, '0')}`,
      ipOuts: 3, so: 1, bf: 4, gs: 0,
    })),
  ];
  const trackerA = new PitcherProjectionTracker(base, []);
  const trackerB = new PitcherProjectionTracker(withRelief, []);
  trackerA.advanceTo('2026-08-01');
  trackerB.advanceTo('2026-08-01');
  const a = trackerA.project(1, null);
  const b = trackerB.project(1, null);
  // Expected BF per start may not collapse because relief outings exist
  assert.ok(Math.abs(a.expectedBF - b.expectedBF) < 1.0,
    `expectedBF drifted: ${a.expectedBF} -> ${b.expectedBF}`);
});

test('over-probabilities are monotone in the line and consistent with projection', () => {
  const tracker = new PitcherProjectionTracker([...leagueFiller(), ...starts(1, 20, { so: 7 })], []);
  tracker.advanceTo('2026-08-01');
  const projection = tracker.project(1, null);
  const lines = Object.keys(projection.overProbabilities).map(Number).sort((a, b) => a - b);
  for (let i = 1; i < lines.length; i += 1) {
    assert.ok(
      projection.overProbabilities[String(lines[i])] <= projection.overProbabilities[String(lines[i - 1])],
      'P(over) must decrease as the line rises',
    );
  }
});

test('walk-forward: advanceTo is strictly-before and projections are prefix-invariant', () => {
  const appearances = [...leagueFiller(), ...starts(1, 20, { so: 7 })];
  const probables = [{
    gamePk: 99, date: '2026-07-01',
    homeTeamId: 10, awayTeamId: 20, homeProbId: 1, awayProbId: null,
  }];
  const full = new PitcherProjectionTracker(appearances, probables);
  full.advanceTo('2026-04-11');
  const early = full.project(1, 20);
  const prefixOnly = new PitcherProjectionTracker(
    appearances.filter(a => a.date < '2026-04-11'), probables);
  prefixOnly.advanceTo('2026-04-11');
  const fromPrefix = prefixOnly.project(1, 20);
  assert.deepEqual(early, fromPrefix, 'projection must depend only on prior appearances');
});

test('backtest grades and beats the league baseline on a signal-rich fixture', () => {
  // Two pitcher archetypes with stable, different K rates + league filler
  const appearances = [
    ...leagueFiller(),
    ...starts(1, 25, { so: 9, bf: 25 }),
    ...starts(2, 25, { so: 3, bf: 22 }),
  ];
  const probables = [];
  for (let i = 10; i < 24; i += 1) {
    probables.push({
      gamePk: 1000 + i, date: `2026-04-${String(i).padStart(2, '0')}`,
      homeTeamId: 1, awayTeamId: 2, homeProbId: 1, awayProbId: 2,
    });
  }
  // Ground truth rows for those probable games
  for (const p of probables) {
    appearances.push({ pitcherId: 1, gamePk: p.gamePk, date: p.date, ipOuts: 18, so: 9, bf: 25, gs: 1 });
    appearances.push({ pitcherId: 2, gamePk: p.gamePk, date: p.date, ipOuts: 18, so: 3, bf: 22, gs: 1 });
  }
  const result = runPitcherBacktest(appearances, probables, 'test');
  assert.ok(result.counts.graded > 0, 'must grade some starts');
  assert.ok(result.kMetrics.mae < result.kMetrics.leagueMae,
    `model MAE ${result.kMetrics.mae} must beat league ${result.kMetrics.leagueMae}`);
});
