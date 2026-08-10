// Engine regression snapshots.
//
// Both engines are fully deterministic, so on these LCG fixtures every metric
// is an exact number. If a change moves any value, this test fails — which is
// the point: model-math changes must be deliberate, re-measured (npm run
// backtest), and these snapshots updated in the same commit.

import test from 'node:test';
import assert from 'node:assert/strict';
import { runWalkForwardBacktest, runSoccerBacktest } from '../../dist/backtest.mjs';
import { usFixture, soccerFixture } from './fixtures.mjs';

function approx(actual, expected, tolerance = 1e-12) {
  assert.ok(Math.abs(actual - expected) <= tolerance,
    `expected ${expected}, got ${actual}`);
}

test('US engine snapshot: 160-game NBA-shaped fixture', () => {
  const result = runWalkForwardBacktest('nba', usFixture());
  const ensemble = result.sources.ensemble;

  assert.equal(ensemble.n, 138);
  assert.equal(ensemble.correct, 112);
  approx(ensemble.brier, 0.14470873913043478);
  approx(ensemble.logLoss, 0.45861635883569174);
  assert.equal(result.regressionInfo.refits, 2);
  assert.equal(result.finalRatings[0].elo, 1754);
  assert.equal(result.finalRatings[0].name, 't7');
});

test('Soccer engine snapshot: 6-team round-robin fixture', () => {
  const result = runSoccerBacktest('TEST', soccerFixture());
  const model = result.model;

  assert.equal(model.n, 90);
  approx(model.accuracy, 0.5333333333333333);
  approx(model.rps, 0.16074627456024243);
  approx(model.logLoss, 1.0376974339285763);
  approx(model.brier, 0.6019532172644868);
});
