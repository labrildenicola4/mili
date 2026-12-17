// Unit tests for the zero-dependency math core (src/lib/math/), run against
// the built bundle: `npm test` (tsup && node --test scripts/tests/).
// Every expected value is hand-computed — no golden files, no tolerance creep.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  brierScore, brierSkillScore, calibrationCurve,
  mean, variance, stdDev, proportionConfidenceInterval,
  normalCDF, normalInverseCDF,
  fitLogistic, predictLogistic,
  poissonPMF, poissonMatchGrid,
  binomialPMF, binomialAtLeast, binomialAtLeastFractionalN,
  americanToImplied, americanToDecimal, removeVig, kellyCriterion,
} from '../../dist/math.mjs';

function approx(actual, expected, tolerance = 1e-9) {
  assert.ok(Math.abs(actual - expected) <= tolerance,
    `expected ${expected}, got ${actual} (tol ${tolerance})`);
}

test('descriptive statistics: mean/variance/stdDev', () => {
  approx(mean([2, 4, 6]), 4);
  approx(variance([2, 4, 6]), 4);           // sample variance, n-1
  approx(stdDev([2, 4, 6]), 2);
  assert.equal(mean([]), 0);
  assert.equal(variance([5]), 0);
});

test('brierScore: hand-computed and boundary cases', () => {
  // ((0.8-1)^2 + (0.3-0)^2) / 2 = (0.04 + 0.09)/2 = 0.065
  approx(brierScore([0.8, 0.3], [1, 0]), 0.065);
  approx(brierScore([0.5, 0.5], [1, 0]), 0.25);   // coin flip
  approx(brierScore([1, 0], [1, 0]), 0);          // perfect
  assert.equal(brierScore([], []), 0);
});

test('brierSkillScore: 0 vs own base rate, positive when sharper', () => {
  // Predicting the base rate exactly scores BSS 0
  approx(brierSkillScore([0.5, 0.5], [1, 0]), 0);
  // Better-than-base-rate forecasts score positive
  assert.ok(brierSkillScore([0.9, 0.1], [1, 0]) > 0.5);
});

test('calibrationCurve: bucket counts and observed rates', () => {
  const forecasts = [0.05, 0.15, 0.15, 0.85, 0.85, 0.85];
  const outcomes = [0, 0, 1, 1, 1, 0];
  const curve = calibrationCurve(forecasts, outcomes, 10);
  const bucket10 = curve.find(b => b.binRange[0] === 0.1);
  const bucket80 = curve.find(b => b.binRange[0] === 0.8);
  assert.equal(bucket10.count, 2);
  approx(bucket10.observedRate, 0.5);
  assert.equal(bucket80.count, 3);
  approx(bucket80.observedRate, 2 / 3);
});

test('proportionConfidenceInterval: symmetric around p, tightens with n', () => {
  const narrow = proportionConfidenceInterval(60, 100, 0.90);
  const wide = proportionConfidenceInterval(6, 10, 0.90);
  approx(narrow.pointEstimate, 0.6);
  assert.ok(narrow.upper - narrow.lower < wide.upper - wide.lower);
  assert.ok(narrow.lower > 0.5 && narrow.upper < 0.7);
});

test('normalCDF: symmetry and known values', () => {
  approx(normalCDF(0), 0.5, 1e-7);
  approx(normalCDF(1.96) - normalCDF(-1.96), 0.95, 1e-3);
  approx(normalCDF(3) + normalCDF(-3), 1, 1e-7);
});

test('normalInverseCDF: round-trips through normalCDF', () => {
  for (const p of [0.05, 0.25, 0.5, 0.75, 0.95]) {
    approx(normalCDF(normalInverseCDF(p)), p, 1e-4);
  }
});

test('fitLogistic/predictLogistic: learns a separable boundary', () => {
  // 1-D feature: negative -> class 0, positive -> class 1 (some overlap)
  const X = [[-3], [-2], [-1.5], [-1], [-0.5], [0.5], [1], [1.5], [2], [3]];
  const y = [0, 0, 0, 0, 1, 0, 1, 1, 1, 1];
  const model = fitLogistic(X, y, { featureNames: ['x'] });
  const low = predictLogistic(model, [-2.5]).probability;
  const high = predictLogistic(model, [2.5]).probability;
  assert.ok(low < 0.2, `low-side prob ${low}`);
  assert.ok(high > 0.8, `high-side prob ${high}`);
  assert.ok(model.coefficients[1] > 0, 'slope must be positive');
});

test('poissonPMF: sums to ~1 and matches e^-lambda at k=0', () => {
  const lambda = 1.7;
  approx(poissonPMF(0, lambda), Math.exp(-lambda), 1e-12);
  let sum = 0;
  for (let k = 0; k <= 30; k++) sum += poissonPMF(k, lambda);
  approx(sum, 1, 1e-9);
});

test('poissonMatchGrid: symmetric lambdas -> symmetric outcome probs', () => {
  const grid = poissonMatchGrid(1.3, 1.3, 10);
  approx(grid.homeWin, grid.awayWin, 1e-9);
  approx(grid.homeWin + grid.draw + grid.awayWin, 1, 1e-6);
  // Higher home lambda must raise home-win probability
  const tilted = poissonMatchGrid(2.0, 1.0, 10);
  assert.ok(tilted.homeWin > grid.homeWin);
});

test('binomialPMF: hand-computed values, sums to 1', () => {
  approx(binomialPMF(2, 4, 0.5), 6 / 16);                  // C(4,2)/2^4
  approx(binomialPMF(0, 4, 0.25), 0.75 ** 4);
  approx(binomialPMF(4, 4, 0.25), 0.25 ** 4);
  let total = 0;
  for (let k = 0; k <= 6; k++) total += binomialPMF(k, 6, 0.3);
  approx(total, 1);
  assert.equal(binomialPMF(5, 4, 0.5), 0);                 // k > n impossible
  assert.equal(binomialPMF(0, 3, 0), 1);                   // degenerate p
});

test('binomialAtLeast: complements and boundaries', () => {
  approx(binomialAtLeast(1, 4, 0.25), 1 - 0.75 ** 4);
  approx(binomialAtLeast(2, 4, 0.25), 1 - 0.75 ** 4 - 4 * 0.25 * 0.75 ** 3);
  assert.equal(binomialAtLeast(0, 4, 0.25), 1);
  assert.equal(binomialAtLeast(5, 4, 0.25), 0);
});

test('binomialAtLeastFractionalN: interpolates between whole trial counts', () => {
  const lo = binomialAtLeast(1, 4, 0.2);
  const hi = binomialAtLeast(1, 5, 0.2);
  approx(binomialAtLeastFractionalN(1, 4.5, 0.2), (lo + hi) / 2);
  approx(binomialAtLeastFractionalN(1, 4, 0.2), lo);       // integer n passthrough
  const quarter = binomialAtLeastFractionalN(1, 4.25, 0.2);
  assert.ok(quarter > lo && quarter < hi);
});

test('odds conversion: implied probabilities and vig removal', () => {
  approx(americanToImplied(-110), 110 / 210, 1e-9);
  approx(americanToDecimal(+150), 2.5, 1e-9);
  // -110/-110 two-way market: fair probabilities are 50/50 after vig removal
  const fair = removeVig(americanToImplied(-110), americanToImplied(-110));
  approx(fair.fairA, 0.5, 1e-9);
  approx(fair.fairB, 0.5, 1e-9);
  approx(fair.vig, 4.76, 0.01); // 2×(110/210) − 1 ≈ 4.76% vig
});

test('kellyCriterion: hand-computed stake', () => {
  // p=0.55 at decimal 2.0 (even money): kelly = (bp - q)/b = 0.10
  const kelly = kellyCriterion(0.55, 2.0);
  approx(kelly.fullKelly, 0.10, 1e-9);
});
