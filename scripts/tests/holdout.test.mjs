// Holdout scoring (scripts/lib/holdout.mjs) — hand-computed expectations.

import test from 'node:test';
import assert from 'node:assert/strict';
import { binarySplit, soccerSplit, wilson90 } from '../lib/holdout.mjs';

function approx(actual, expected, tolerance = 1e-9) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `expected ${expected}, got ${actual}`);
}

const game = (date, pEnsemble, homeWon, extra = {}) => ({
  date, pEnsemble, pElo: pEnsemble, pHomeBase: 0.5, homeWon, tie: false, graded: true, ...extra,
});

test('binarySplit: cutoff is inclusive and ungraded/tie games are excluded', () => {
  const split = binarySplit([
    game('2026-08-10', 0.7, true),
    game('2026-08-11', 0.8, true),
    game('2026-08-12', 0.6, false),
    game('2026-08-13', 0.9, true, { graded: false }),
    game('2026-08-14', 0.9, true, { tie: true }),
  ], '2026-08-11');
  assert.equal(split.tunedOn.n, 1);
  assert.equal(split.holdout.n, 2);
  approx(split.holdout.accuracy, 0.5);                       // 0.8 home ✓, 0.6 home ✗
  approx(split.holdout.brier, ((0.8 - 1) ** 2 + 0.6 ** 2) / 2); // 0.2
  approx(split.holdout.homeBaseBrier, 0.25);
  approx(split.holdout.brierSkill, 1 - 0.2 / 0.25);
});

test('binarySplit: empty side is null, not a fake zero', () => {
  const split = binarySplit([game('2026-01-01', 0.6, true)], '2026-08-11');
  assert.equal(split.holdout, null);
  assert.equal(split.tunedOn.n, 1);
});

test('soccerSplit: RPS hand-computed and baseline is walk-forward', () => {
  const league = {
    predictions: [
      // First fixture: baseline is Laplace uniform (1/3 each); not graded (warm-up)
      { date: '2026-08-01', pHome: 0.4, pDraw: 0.3, pAway: 0.3, outcome: 'home', graded: false },
      // Second: baseline has seen one home win -> [2/4, 1/4, 1/4]
      { date: '2026-08-20', pHome: 0.5, pDraw: 0.3, pAway: 0.2, outcome: 'home', graded: true },
    ],
  };
  const split = soccerSplit([league], '2026-08-11');
  assert.equal(split.tunedOn, null);
  assert.equal(split.holdout.n, 1);
  // Model RPS: cum (0.5-1, 0.8-1) -> (0.25 + 0.04) / 2 = 0.145
  approx(split.holdout.rps, 0.145);
  // Baseline RPS: cum (0.5-1, 0.75-1) -> (0.25 + 0.0625) / 2 = 0.15625
  approx(split.holdout.baselineRps, 0.15625);
  approx(split.holdout.accuracy, 1);
});

test('wilson90: brackets the point estimate and handles n = 0', () => {
  const ci = wilson90(60, 100);
  assert.ok(ci.lower < 0.6 && ci.upper > 0.6);
  assert.ok(ci.upper - ci.lower < 0.17 && ci.upper - ci.lower > 0.15);
  assert.deepEqual(wilson90(0, 0), { lower: 0, upper: 0 });
});
