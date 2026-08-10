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

import {
  runWalkForwardBacktest, computeSourceMetrics,
  runSoccerBacktest, computeThreeWayMetrics, PitcherQualityTracker,
  buildPitcherFeatureProvider,
} from '../dist/backtest.mjs';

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

// ---------------------------------------------------------------
// 6. Three-way metrics: hand-computed single point
//    p=[0.5,0.3,0.2], home wins: logloss=-ln(0.5), brier=0.25+0.09+0.04,
//    RPS = ((0.5-1)^2 + (0.8-1)^2)/2 = 0.145
// ---------------------------------------------------------------
console.log('Soccer 3-way metrics:');
{
  const metrics = computeThreeWayMetrics([{ p: [0.5, 0.3, 0.2], outcome: 'home' }]);
  check('accuracy 1.0 (argmax home)', metrics.accuracy === 1);
  check('log loss = -ln(0.5)', approxEqual(metrics.logLoss, Math.log(2), 1e-9), `got ${metrics.logLoss}`);
  check('multiclass Brier 0.38', approxEqual(metrics.brier, 0.38, 1e-9), `got ${metrics.brier}`);
  check('RPS 0.145', approxEqual(metrics.rps, 0.145, 1e-9), `got ${metrics.rps}`);
  check('empty input returns null', computeThreeWayMetrics([]) === null);
}

// ---------------------------------------------------------------
// 7. Soccer engine: probabilities, warm-up, prefix invariance, determinism
// ---------------------------------------------------------------
console.log('Soccer engine:');
{
  // 6 teams, deterministic scores: strong teams score more (LCG noise)
  let seed = 7;
  function rand() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const strength = [0.7, 0.95, 1.1, 1.2, 1.45, 1.75]; // attack multipliers
  const fixtures = [];
  let index = 0;
  for (let round = 0; round < 8; round += 1) {
    for (let a = 0; a < 6; a += 1) {
      for (let b = 0; b < 6; b += 1) {
        if (a === b || (a + b + round) % 2 === 0) continue;
        const month = 8 + Math.floor(index / 60);
        const day = 1 + (index % 28);
        fixtures.push({
          fixtureId: `s${index}`,
          date: `2025-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
          leagueCode: 'TEST',
          homeTeamId: `t${a}`, awayTeamId: `t${b}`,
          homeTeamName: `t${a}`, awayTeamName: `t${b}`,
          homeScore: Math.round(1.5 * strength[a] + rand()),
          awayScore: Math.round(1.2 * strength[b] + rand()),
        });
        index += 1;
      }
    }
  }
  fixtures.sort((x, y) => x.date.localeCompare(y.date) || x.fixtureId.localeCompare(y.fixtureId));

  const full = runSoccerBacktest('TEST', fixtures);
  check('probabilities sum to 1 on every prediction',
    full.predictions.every(p => Math.abs(p.pHome + p.pDraw + p.pAway - 1) < 2e-3));
  check('graded + warm-up = replayed',
    full.counts.graded + full.counts.skippedWarmup === full.counts.replayed);
  check('warm-up respected (first matches ungraded)', full.predictions[0].graded === false);

  const k = fixtures.length - 1;
  const prefix = runSoccerBacktest('TEST', fixtures.slice(0, k + 1));
  check('prefix invariance (no lookahead)',
    JSON.stringify(full.predictions[k]) === JSON.stringify(prefix.predictions[k]));

  const rerun = runSoccerBacktest('TEST', fixtures);
  check('determinism', JSON.stringify(full) === JSON.stringify(rerun));

  // Strong home attack vs weak away: home prob should clearly exceed away
  const late = full.predictions.filter(p => p.graded && p.homeTeam === 't5' && p.awayTeam === 't0');
  check('engineered strong team favored at home',
    late.length > 0 && late.every(p => p.pHome > p.pAway),
    `matches=${late.length}`);

  const uniform = full.uniformBaseline;
  check('uniform baseline Brier = 2/3', uniform && approxEqual(uniform.brier, 2 / 3, 1e-9),
    uniform ? `got ${uniform.brier}` : 'null');
}

// ---------------------------------------------------------------
// 8. Pitcher quality tracker: property checks
// ---------------------------------------------------------------
console.log('Pitcher tracker:');
{
  // League filler so the min-league-innings gate opens; pitcher 1 is an ace
  // (high K, no HR), pitcher 2 is bad (HRs, walks), pitcher 3 is an ace with
  // few innings (shrinkage should mute them vs pitcher 1).
  const logs = [];
  for (let i = 0; i < 40; i += 1) {
    logs.push({ pitcherId: 900 + (i % 10), date: '2026-04-05', ipOuts: 18, hr: 1, bb: 2, so: 5, er: 3 });
  }
  for (let i = 0; i < 8; i += 1) {
    logs.push({ pitcherId: 1, date: '2026-04-10', ipOuts: 18, hr: 0, bb: 1, so: 9, er: 1 });
    logs.push({ pitcherId: 2, date: '2026-04-10', ipOuts: 15, hr: 2, bb: 4, so: 2, er: 5 });
  }
  logs.push({ pitcherId: 3, date: '2026-04-10', ipOuts: 18, hr: 0, bb: 1, so: 9, er: 1 });

  const tracker = new PitcherQualityTracker(logs);
  tracker.advanceTo('2026-04-01');
  check('quality 0 before any appearances consumed', tracker.quality(1) === 0);

  tracker.advanceTo('2026-05-01');
  const ace = tracker.quality(1);
  const bad = tracker.quality(2);
  const shortAce = tracker.quality(3);
  check('ace positive, bad pitcher negative', ace > 0 && bad < 0, `ace=${ace.toFixed(3)} bad=${bad.toFixed(3)}`);
  check('shrinkage: short-sample ace muted vs full-sample ace',
    shortAce > 0 && shortAce < ace, `short=${shortAce.toFixed(3)} full=${ace.toFixed(3)}`);
  check('unknown pitcher reads 0', tracker.quality(777) === 0 && tracker.quality(null) === 0);
}

// ---------------------------------------------------------------
// 9. Season-boundary Elo regression (hand-computed)
//    Game 1 (Nov 1): H beats A 110-100 -> 1519/1481 (verified above).
//    Game 2 after a 111-day gap with retain 0.75:
//    H' = 0.75*1519 + 0.25*1500 = 1514.25, A' = 1485.75
//    pElo = 1/(1+10^((1485.75-(1514.25+65))/400)) = 0.6314 -> 0.631
// ---------------------------------------------------------------
console.log('Season-boundary Elo regression:');
{
  const games = [
    game({ gameId: 'r1', date: '2025-11-01', homeTeamId: 'H', awayTeamId: 'A', homeScore: 110, awayScore: 100 }),
    game({ gameId: 'r2', date: '2026-02-20', homeTeamId: 'H', awayTeamId: 'A', homeScore: 100, awayScore: 99 }),
  ];
  const plain = runWalkForwardBacktest('nba', games);
  const regressed = runWalkForwardBacktest('nba', games, {
    seasonRegression: { enabled: true, gapDays: 60, retain: 0.75 },
  });
  check('without option: game 2 pElo unchanged (0.644)', plain.predictions[1].pElo === 0.644,
    `got ${plain.predictions[1].pElo}`);
  check('with regression: game 2 pElo = 0.631 (both teams pulled toward 1500)',
    regressed.predictions[1].pElo === 0.631, `got ${regressed.predictions[1].pElo}`);
  const short = runWalkForwardBacktest('nba', [
    games[0],
    game({ gameId: 'r3', date: '2025-11-20', homeTeamId: 'H', awayTeamId: 'A', homeScore: 100, awayScore: 99 }),
  ], { seasonRegression: { enabled: true, gapDays: 60, retain: 0.75 } });
  check('gap under threshold: no regression applied', short.predictions[1].pElo === 0.644,
    `got ${short.predictions[1].pElo}`);
}

// ---------------------------------------------------------------
// 10. Soccer variants: decay=1 equivalence, decay determinism + invariance
// ---------------------------------------------------------------
console.log('Soccer variants:');
{
  // Rebuild the same deterministic fixture used in section 4's soccer test
  let seed = 7;
  function rand() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const strength = [0.7, 0.95, 1.1, 1.2, 1.45, 1.75];
  const fixtures = [];
  let index = 0;
  for (let round = 0; round < 8; round += 1) {
    for (let a = 0; a < 6; a += 1) {
      for (let b = 0; b < 6; b += 1) {
        if (a === b || (a + b + round) % 2 === 0) continue;
        const month = 8 + Math.floor(index / 60);
        const day = 1 + (index % 28);
        fixtures.push({
          fixtureId: `v${index}`,
          date: `2025-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
          leagueCode: 'TEST', homeTeamId: `t${a}`, awayTeamId: `t${b}`,
          homeTeamName: `t${a}`, awayTeamName: `t${b}`,
          homeScore: Math.round(1.5 * strength[a] + rand()),
          awayScore: Math.round(1.2 * strength[b] + rand()),
        });
        index += 1;
      }
    }
  }
  fixtures.sort((x, y) => x.date.localeCompare(y.date) || x.fixtureId.localeCompare(y.fixtureId));

  const base = runSoccerBacktest('TEST', fixtures);
  const explicitOne = runSoccerBacktest('TEST', fixtures, { decay: 1, homeAwaySplit: false });
  check('decay=1 identical to default (refactor guard)',
    JSON.stringify(base) === JSON.stringify(explicitOne));

  const decayed = runSoccerBacktest('TEST', fixtures, { decay: 0.94 });
  check('decay=0.94 changes predictions',
    JSON.stringify(base.predictions) !== JSON.stringify(decayed.predictions));
  check('decayed probs still sum to 1',
    decayed.predictions.every(p => Math.abs(p.pHome + p.pDraw + p.pAway - 1) < 2e-3));
  const k = fixtures.length - 1;
  const decayedPrefix = runSoccerBacktest('TEST', fixtures.slice(0, k + 1), { decay: 0.94 });
  check('decayed variant keeps prefix invariance',
    JSON.stringify(decayed.predictions[k]) === JSON.stringify(decayedPrefix.predictions[k]));

  const split = runSoccerBacktest('TEST', fixtures, { decay: 0.94, homeAwaySplit: true });
  check('home/away split variant deterministic',
    JSON.stringify(split) === JSON.stringify(runSoccerBacktest('TEST', fixtures, { decay: 0.94, homeAwaySplit: true })));
}

// ---------------------------------------------------------------
// 11. MLB vs-rotation feature: ace day vs usual bad starter reads positive
// ---------------------------------------------------------------
console.log('Pitcher vs-rotation feature:');
{
  const logs = [];
  for (let i = 0; i < 40; i += 1) {
    logs.push({ pitcherId: 900 + (i % 10), date: '2026-04-05', ipOuts: 18, hr: 1, bb: 2, so: 5, er: 3 });
  }
  for (let i = 0; i < 8; i += 1) {
    logs.push({ pitcherId: 1, date: '2026-04-10', ipOuts: 18, hr: 0, bb: 1, so: 9, er: 1 });  // ace
    logs.push({ pitcherId: 2, date: '2026-04-12', ipOuts: 15, hr: 2, bb: 4, so: 2, er: 5 });  // bad
    logs.push({ pitcherId: 3, date: '2026-04-14', ipOuts: 18, hr: 1, bb: 2, so: 5, er: 3 });  // average
  }

  // Home team (Reds, id 10) has started the BAD pitcher 6 times; today they
  // start the ACE. Opponent (Cubs, id 20) always starts the average arm.
  const probables = [];
  for (let d = 0; d < 6; d += 1) {
    probables.push({
      gamePk: 100 + d, date: `2026-05-${String(10 + d).padStart(2, '0')}`,
      homeTeamId: 10, homeTeamName: 'Cincinnati Reds',
      awayTeamId: 20, awayTeamName: 'Chicago Cubs',
      homeProbId: 2, awayProbId: 3, homeScore: 3, awayScore: 4,
    });
  }
  probables.push({
    gamePk: 200, date: '2026-06-01',
    homeTeamId: 10, homeTeamName: 'Cincinnati Reds',
    awayTeamId: 20, awayTeamName: 'Chicago Cubs',
    homeProbId: 1, awayProbId: 3, homeScore: 5, awayScore: 2,
  });

  const provider = buildPitcherFeatureProvider(probables, logs);
  const extras = provider.extrasFor({
    date: '2026-06-01', homeTeamName: 'Reds', awayTeamName: 'Cubs',
    homeScore: 5, awayScore: 2,
  });
  check('extras produced for matched game', extras != null && 'pitcherVsRotationDiff' in extras);
  check('ace over usual bad starter -> positive vs-rotation diff',
    extras.pitcherVsRotationDiff > 0.3,
    `got ${extras?.pitcherVsRotationDiff}`);
  check('vs-league diff also positive (ace vs average)',
    extras.pitcherFipDiff > 0, `got ${extras?.pitcherFipDiff}`);
}

// ---------------------------------------------------------------
// 12. Soccer xG blend: identity at weight 0; xG separates identical scorelines
// ---------------------------------------------------------------
console.log('Soccer xG blend:');
{
  // X and Y have IDENTICAL results (five 0-0 home draws vs Z) but X generated
  // 2.5 xG per match while Y generated 0.3 — only xG can tell them apart.
  const soccerGame = (id, date, home, away, hs, as, homeXg, awayXg) => ({
    fixtureId: id, date, leagueCode: 'XGT',
    homeTeamId: home, awayTeamId: away, homeTeamName: home, awayTeamName: away,
    homeScore: hs, awayScore: as, homeXg, awayXg,
  });
  const fixtures = [];
  for (let i = 0; i < 5; i += 1) {
    fixtures.push(soccerGame(`x${i}`, `2025-09-${String(2 + i * 2).padStart(2, '0')}`, 'X', 'Z', 0, 0, 2.5, 0.5));
    fixtures.push(soccerGame(`y${i}`, `2025-09-${String(3 + i * 2).padStart(2, '0')}`, 'Y', 'Z', 0, 0, 0.3, 0.5));
  }
  fixtures.push(soccerGame('fx', '2025-10-01', 'X', 'Z', 1, 0, null, null));
  fixtures.push(soccerGame('fy', '2025-10-02', 'Y', 'Z', 1, 0, null, null));

  const goalsOnly = runSoccerBacktest('XGT', fixtures);
  const noXgData = runSoccerBacktest('XGT', fixtures.map(f => ({ ...f, homeXg: null, awayXg: null })));
  check('xgWeight=0 ignores xG entirely (identity guard)',
    JSON.stringify(goalsOnly.predictions) === JSON.stringify(noXgData.predictions));

  const blended = runSoccerBacktest('XGT', fixtures, { xgWeight: 0.9 });
  const finalX = blended.predictions.find(p => p.fixtureId === 'fx');
  const finalY = blended.predictions.find(p => p.fixtureId === 'fy');
  const plainX = goalsOnly.predictions.find(p => p.fixtureId === 'fx');
  const plainY = goalsOnly.predictions.find(p => p.fixtureId === 'fy');
  // Not exactly equal — Z's state evolves between X's and Y's matches — but
  // goals alone see near-identical teams, while xG opens a real gap for X
  check('goals-only sees X and Y as near-identical (gap < 0.03)',
    Math.abs(plainX.pHome - plainY.pHome) < 0.03,
    `X=${plainX.pHome} Y=${plainY.pHome}`);
  check('xG blend favors the high-xG side (X over Y by > 0.02)',
    finalX.pHome - finalY.pHome > 0.02,
    `X=${finalX.pHome} Y=${finalY.pHome}`);
  check('xG widens the X-vs-Y gap versus goals-only',
    (finalX.pHome - finalY.pHome) > (plainX.pHome - plainY.pHome) + 0.02);

  // Dixon-Coles: negative rho must RAISE draw probability (low-score
  // dependence) while probabilities stay a distribution
  const plainDc = runSoccerBacktest('XGT', fixtures);
  const withDc = runSoccerBacktest('XGT', fixtures, { dixonColesRho: -0.13 });
  const drawsUp = withDc.predictions.every((p, i) =>
    p.pDraw >= plainDc.predictions[i].pDraw - 1e-9);
  check('dixon-coles (rho<0) raises draw probability', drawsUp &&
    withDc.predictions.some((p, i) => p.pDraw > plainDc.predictions[i].pDraw + 0.005));
  check('dixon-coles probs still sum to 1',
    withDc.predictions.every(p => Math.abs(p.pHome + p.pDraw + p.pAway - 1) < 2e-3));
  check('rho=0 identity', JSON.stringify(plainDc.predictions) ===
    JSON.stringify(runSoccerBacktest('XGT', fixtures, { dixonColesRho: 0 }).predictions));
}

// ---------------------------------------------------------------
// 13. Football rich features: engine-computed, deterministic, no lookahead
// ---------------------------------------------------------------
console.log('Football rich features:');
{
  let seed = 42;
  function rand() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const teams = ['t0', 't1', 't2', 't3', 't4', 't5', 't6', 't7'];
  const strength = { t0: 0, t1: 2, t2: 4, t3: 6, t4: 8, t5: 10, t6: 12, t7: 14 };
  const games = [];
  for (let i = 0; i < 160; i += 1) {
    const h = i % 8;
    let a = (i * 3 + 1) % 8;
    if (a === h) a = (a + 1) % 8;
    let hs = Math.round(104 + strength[teams[h]] + rand() * 14);
    const as_ = Math.round(100 + strength[teams[a]] + rand() * 14);
    if (hs === as_) hs += 1;
    games.push(game({
      gameId: `rf${i}`,
      date: `2025-${String(11 + Math.floor(i / 60)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`,
      homeTeamId: teams[h], awayTeamId: teams[a], homeScore: hs, awayScore: as_,
    }));
  }
  const richOptions = {
    regression: { features: ['eloDiff', 'momentumDiff', 'marginDiff', 'pythLuckDiff', 'marginStdDevDiff', 'oneScoreWinPctDiff'] },
  };
  const rich = runWalkForwardBacktest('nfl', games, richOptions);
  check('rich-feature regression trains and covers games',
    rich.regressionInfo.refits >= 1 && rich.regressionInfo.coverage > 0,
    `refits=${rich.regressionInfo.refits}`);
  const k = games.length - 1;
  const richPrefix = runWalkForwardBacktest('nfl', games.slice(0, k + 1), richOptions);
  check('rich features keep prefix invariance',
    JSON.stringify(rich.predictions[k]) === JSON.stringify(richPrefix.predictions[k]));
  check('rich features deterministic',
    JSON.stringify(rich) === JSON.stringify(runWalkForwardBacktest('nfl', games, richOptions)));
}

console.log('');
if (failures > 0) {
  console.error(`${failures} check(s) FAILED`);
  process.exit(1);
}
console.log('All backtest selftest checks passed.');
