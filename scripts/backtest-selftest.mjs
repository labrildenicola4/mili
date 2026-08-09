#!/usr/bin/env node
// Backtest engine selftest — deterministic fixtures, no network, no env.
//
// What it proves:
//   1. Elo replication: a hand-computed 3-game chain (win, tie, next matchup)
//      matches getEloRatings math exactly — expected-score formula, MOV
//      multiplier, integer rounding, tie-as-zero actual, home advantage.
//   2. No lookahead: running on games[0..k] produces byte-identical prediction
//      records to running on the full list (prefix invariance), including
//      after regression refits start.
//   3. Warm-up gating, tie/neutral handling, ensemble weight math, metrics.
//   4. Determinism: two full runs are identical.
//
// Run: npm run backtest:selftest

import { runWalkForwardBacktest, computeSourceMetrics } from '../dist/backtest.mjs';

let failures = 0;
function check(label, condition, detail = '') {
  if (condition) {
    console.log(`  ok  ${label}`);
  } else {
    failures += 1;
    console.error(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

function approxEqual(a, b, tolerance = 1e-9) {
  return Math.abs(a - b) <= tolerance;
}

function game(overrides) {
  return {
    gameId: overrides.gameId,
    date: overrides.date,
    kickoff: null,
    homeTeamId: overrides.homeTeamId,
    awayTeamId: overrides.awayTeamId,
    homeTeamName: overrides.homeTeamName ?? overrides.homeTeamId,
    awayTeamName: overrides.awayTeamName ?? overrides.awayTeamId,
    homeScore: overrides.homeScore,
    awayScore: overrides.awayScore,
    neutralSite: overrides.neutralSite ?? false,
  };
}

// ---------------------------------------------------------------
// 1. Hand-computed Elo chain (NBA: K=20, home advantage 65)
// ---------------------------------------------------------------
// Game 1: fresh 1500s, H at home → expected 0.592466 (pElo 0.592).
//         H wins by 10 → MOV = ln(11)*0.7+0.6 = 2.278527,
//         change = round(20*2.278527*0.407534) = 19 → H 1519, A 1481.
// Game 2: pElo = 1/(1+10^((1481-1584)/400)) = 0.644033 → 0.644.
//         Tie 100-100 → MOV = ln(2)*0.7+0.6 = 1.085203,
//         change = round(20*1.085203*(0-0.644033)) = -14 → H 1505, A 1495.
// Game 3: pElo = 1/(1+10^((1495-1570)/400)) = 0.606289 → 0.606.
console.log('Elo replication chain:');
{
  const games = [
    game({ gameId: 'g1', date: '2025-11-01', homeTeamId: 'H', awayTeamId: 'A', homeScore: 110, awayScore: 100 }),
    game({ gameId: 'g2', date: '2025-11-03', homeTeamId: 'H', awayTeamId: 'A', homeScore: 100, awayScore: 100 }),
    game({ gameId: 'g3', date: '2025-11-05', homeTeamId: 'H', awayTeamId: 'A', homeScore: 90, awayScore: 95 }),
  ];
  const result = runWalkForwardBacktest('nba', games);
  const [p1, p2, p3] = result.predictions;
  check('game 1 pElo = 0.592', p1.pElo === 0.592, `got ${p1.pElo}`);
  check('game 2 pElo = 0.644 (post-win state 1519/1481)', p2.pElo === 0.644, `got ${p2.pElo}`);
  check('game 3 pElo = 0.606 (post-tie state 1505/1495)', p3.pElo === 0.606, `got ${p3.pElo}`);
  check('tie counted and never graded', result.counts.ties === 1 && !p2.graded);
  check('warm-up: no games graded with < 5 priors', result.counts.graded === 0 && result.counts.skippedWarmup === 2);
}

// ---------------------------------------------------------------
// 2. Neutral site: fresh teams, no home bonus → exactly 0.5
// ---------------------------------------------------------------
console.log('Neutral site:');
{
  const result = runWalkForwardBacktest('ncaab', [
    game({ gameId: 'n1', date: '2025-03-20', homeTeamId: 'X', awayTeamId: 'Y', homeScore: 70, awayScore: 60, neutralSite: true }),
  ]);
  check('neutral fresh matchup pElo = 0.5', result.predictions[0].pElo === 0.5, `got ${result.predictions[0].pElo}`);
}

// ---------------------------------------------------------------
// 3. Warm-up gate boundary: two teams, 6th game is the first graded
// ---------------------------------------------------------------
console.log('Warm-up gate:');
{
  const games = [];
  for (let i = 0; i < 8; i += 1) {
    games.push(game({
      gameId: `w${i}`,
      date: `2025-11-${String(i + 1).padStart(2, '0')}`,
      homeTeamId: 'H', awayTeamId: 'A',
      homeScore: 100 + (i % 3), awayScore: 95,
    }));
  }
  const result = runWalkForwardBacktest('nba', games);
  const gradedFlags = result.predictions.map(p => p.graded);
  check('games 1-5 ungraded, 6-8 graded',
    JSON.stringify(gradedFlags) === JSON.stringify([false, false, false, false, false, true, true, true]),
    `got ${JSON.stringify(gradedFlags)}`);
  check('graded/warm-up counts add up',
    result.counts.graded === 3 && result.counts.skippedWarmup === 5 && result.counts.replayed === 8);
}

// ---------------------------------------------------------------
// 4. Larger deterministic fixture: prefix invariance + regression + ensemble
// ---------------------------------------------------------------
console.log('Prefix invariance (no lookahead):');

function buildFixture() {
  // LCG so the fixture is identical on every run
  let seed = 42;
  function rand() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const teams = ['t0', 't1', 't2', 't3', 't4', 't5', 't6', 't7'];
  const strength = { t0: 0, t1: 2, t2: 4, t3: 6, t4: 8, t5: 10, t6: 12, t7: 14 };
  const games = [];
  for (let i = 0; i < 160; i += 1) {
    const homeIndex = i % 8;
    let awayIndex = (i * 3 + 1) % 8;
    if (awayIndex === homeIndex) awayIndex = (awayIndex + 1) % 8;
    const home = teams[homeIndex];
    const away = teams[awayIndex];
    let homeScore = Math.round(104 + strength[home] + rand() * 14);
    const awayScore = Math.round(100 + strength[away] + rand() * 14);
    if (homeScore === awayScore) homeScore += 1;
    const month = 11 + Math.floor(i / 60);
    const day = 1 + (i % 28);
    games.push(game({
      gameId: `f${i}`,
      date: `2025-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      homeTeamId: home, awayTeamId: away,
      homeScore, awayScore,
    }));
  }
  return games;
}

{
  const fixture = buildFixture();
  const full = runWalkForwardBacktest('nba', fixture);

  let prefixHolds = true;
  let firstBreak = null;
  for (const k of [40, 80, 120, 159]) {
    const prefix = runWalkForwardBacktest('nba', fixture.slice(0, k + 1));
    const fromFull = JSON.stringify(full.predictions[k]);
    const fromPrefix = JSON.stringify(prefix.predictions[k]);
    if (fromFull !== fromPrefix) {
      prefixHolds = false;
      firstBreak = k;
      break;
    }
  }
  check('prediction k identical for prefix [0..k] vs full run', prefixHolds,
    firstBreak != null ? `diverged at game ${firstBreak}` : '');

  check('regression activated (refits >= 1, coverage > 0)',
    full.regressionInfo.refits >= 1 && full.regressionInfo.coverage > 0,
    `refits=${full.regressionInfo.refits} coverage=${full.regressionInfo.coverage}`);

  const ensembleConsistent = full.predictions.every(p => {
    if (p.pReg == null) return p.pEnsemble === p.pElo;
    const expected = Math.round(((p.pElo * 0.4 + p.pReg * 0.35) / 0.75) * 1000) / 1000;
    return approxEqual(p.pEnsemble, expected, 5e-4);
  });
  check('ensemble = renormalized 0.4/0.35 blend everywhere', ensembleConsistent);

  const strongTeam = full.finalRatings[0];
  check('strongest engineered team tops final Elo above 1500',
    strongTeam.name === 't7' && strongTeam.elo > 1500,
    `top=${strongTeam.name}@${strongTeam.elo}`);

  const rerun = runWalkForwardBacktest('nba', fixture);
  check('determinism: identical output on rerun',
    JSON.stringify(full) === JSON.stringify(rerun));
}

// ---------------------------------------------------------------
// 5. Metrics math on a known array
// ---------------------------------------------------------------
console.log('Metrics:');
{
  const metrics = computeSourceMetrics([
    { p: 0.8, won: 1 },
    { p: 0.7, won: 1 },
    { p: 0.6, won: 0 },
    { p: 0.4, won: 0 },
  ]);
  check('accuracy 3/4', metrics.n === 4 && metrics.correct === 3 && approxEqual(metrics.accuracy, 0.75));
  check('Brier 0.1625', approxEqual(metrics.brier, 0.1625), `got ${metrics.brier}`);
  const expectedLogLoss = -(Math.log(0.8) + Math.log(0.7) + Math.log(0.4) + Math.log(0.6)) / 4;
  check('log loss matches', approxEqual(metrics.logLoss, expectedLogLoss, 1e-6), `got ${metrics.logLoss}`);
  check('empty input returns null', computeSourceMetrics([]) === null);
}

console.log('');
if (failures > 0) {
  console.error(`${failures} check(s) FAILED`);
  process.exit(1);
}
console.log('All backtest selftest checks passed.');
