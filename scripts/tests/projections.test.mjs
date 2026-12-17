// Unit tests for the pitcher projection engine (dist/projections.mjs).

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PitcherProjectionTracker, runPitcherBacktest,
  HitterProjectionTracker,
} from '../../dist/projections.mjs';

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

// ---- Hitter engine ----

function hitterGames(batterId, count, { hits = 1, tb = 2, hr = 0, pa = 4, teamId = 5, gamePkBase = null } = {}) {
  return Array.from({ length: count }, (_, i) => ({
    batterId,
    gamePk: (gamePkBase ?? batterId * 10000) + i,
    date: `2026-${String(4 + Math.floor(i / 28)).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`,
    teamId,
    pa,
    hits,
    singles: Math.max(0, hits - hr),
    totalBases: tb,
    homeRuns: hr,
  }));
}

function hitterLeagueFiller() {
  const rows = [];
  for (let b = 0; b < 40; b += 1) {
    rows.push(...hitterGames(800 + b, 40, { hits: 1, tb: 1.6, hr: 0.12, pa: 4.1, teamId: 50 + (b % 10) }));
  }
  return rows;
}

test('hitter: platoon split shifts the projection by opposing hand', () => {
  // Batter 1 faces L starters (gamePks 1..30, all vs pitcher 71 who throws L)
  // with big numbers, and R starters (pitcher 72) with weak numbers
  const probables = [];
  const appearances = [...hitterLeagueFiller()];
  for (let i = 0; i < 30; i += 1) {
    const vsLeft = i % 2 === 0;
    const gamePk = 70000 + i;
    probables.push({
      gamePk, date: `2026-${String(4 + Math.floor(i / 28)).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`,
      homeTeamId: 9, awayTeamId: 5,
      homeProbId: vsLeft ? 71 : 72, awayProbId: 99,
    });
    appearances.push({
      batterId: 1, gamePk,
      date: `2026-${String(4 + Math.floor(i / 28)).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`,
      teamId: 5, pa: 4,
      hits: vsLeft ? 3 : 0,
      singles: vsLeft ? 2 : 0,
      totalBases: vsLeft ? 5 : 0,
      homeRuns: vsLeft ? 1 : 0,
    });
  }
  const hands = new Map([[71, 'L'], [72, 'R'], [99, 'R']]);
  const tracker = new HitterProjectionTracker(appearances, probables, hands, { platoonShrinkPA: 30 });
  tracker.advanceTo('2026-08-01');
  const vsL = tracker.project(1, 71);
  const vsR = tracker.project(1, 72);
  assert.equal(vsL.vsHand, 'L');
  assert.equal(vsR.vsHand, 'R');
  assert.ok(vsL.projectedHits > vsR.projectedHits + 0.5,
    `platoon must separate: vsL ${vsL.projectedHits} vsR ${vsR.projectedHits}`);
});

test('hitter: small samples shrink toward league', () => {
  const appearances = [
    ...hitterLeagueFiller(),
    ...hitterGames(1, 40, { hits: 2.5, tb: 4, pa: 4.2 }),  // established star
    ...hitterGames(2, 16, { hits: 2.5, tb: 4, pa: 4.2 }),  // hot small sample
  ];
  const tracker = new HitterProjectionTracker(appearances, [], new Map());
  tracker.advanceTo('2026-09-01');
  const star = tracker.project(1, null);
  const hot = tracker.project(2, null);
  assert.ok(star.projectedHits > hot.projectedHits, 'longer track record earns more of its own rate');
  assert.ok(hot.projectedHits > 1.05, 'but the hot start still moves the projection above league');
});

test('hitter: over-probabilities are internally consistent', () => {
  const tracker = new HitterProjectionTracker(
    [...hitterLeagueFiller(), ...hitterGames(1, 30, { hits: 1.4, tb: 2.4, hr: 0.2 })],
    [], new Map());
  tracker.advanceTo('2026-09-01');
  const projection = tracker.project(1, null);
  assert.ok(projection.overProbabilities.hits_1_5 < projection.overProbabilities.hits_0_5);
  assert.ok(projection.overProbabilities.homeRun < projection.overProbabilities.hits_0_5);
  // Compound TB: 2+ total bases requires at least one hit
  assert.ok(projection.overProbabilities.totalBases_1_5 <= projection.overProbabilities.hits_0_5);
  for (const p of Object.values(projection.overProbabilities)) {
    assert.ok(p >= 0 && p <= 1, `probability out of range: ${p}`);
  }
});

test('hitter: count-model mixture orders Poisson < blend < binomial on P(hit)', () => {
  const appearances = [...hitterLeagueFiller(), ...hitterGames(1, 30, { hits: 1.4, tb: 2.4 })];
  const at = (binomialWeight) => {
    const tracker = new HitterProjectionTracker(appearances, [], new Map(), { binomialWeight });
    tracker.advanceTo('2026-09-01');
    return tracker.project(1, null).overProbabilities.hits_0_5;
  };
  const poisson = at(0);
  const blend = at(0.375);
  const binomial = at(1);
  // Binomial puts less mass at zero than Poisson at the same mean, so
  // P(>=1 hit) rises monotonically with the binomial weight
  assert.ok(poisson < blend && blend < binomial,
    `expected monotone in weight: ${poisson} < ${blend} < ${binomial}`);
  approx(blend, poisson + 0.375 * (binomial - poisson));
});

function approx(actual, expected, tolerance = 1e-9) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `expected ${expected}, got ${actual}`);
}

test('hitter: prefix invariance (projection uses only prior games)', () => {
  const appearances = [...hitterLeagueFiller(), ...hitterGames(1, 30)];
  const full = new HitterProjectionTracker(appearances, [], new Map());
  full.advanceTo('2026-04-20');
  const early = full.project(1, null);
  const prefix = new HitterProjectionTracker(
    appearances.filter(a => a.date < '2026-04-20'), [], new Map());
  prefix.advanceTo('2026-04-20');
  assert.deepEqual(early, prefix.project(1, null));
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
