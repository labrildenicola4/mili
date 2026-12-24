// Tool results are capped and stripped of chart payloads before the model
// reads them; both steps must keep the data honest.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import {
  fitToolResult, toModelResult,
  checkRateLimit, recordQuestion, getLimits,
} from '../../dist/server.mjs';

const size = value => JSON.stringify(value).length;
const rows = n => Array.from({ length: n }, (_, i) => ({ rank: i + 1, note: 'x'.repeat(40) }));

test('a result under the cap is returned as is', () => {
  const result = { teams: rows(3) };
  assert.equal(fitToolResult(result, 5000), result);
});

test('an oversized result is really cut down, says so, and never mutates the cached original', () => {
  const result = { season: 2026, teams: rows(500) };
  const fitted = fitToolResult(result, 5000);
  assert.ok(size(fitted) <= 5000);
  assert.equal(fitted.season, 2026);
  assert.equal(fitted.teams[0].rank, 1);
  assert.equal(fitted._truncated, true);
  assert.match(fitted._note, /teams/);
  assert.equal(result.teams.length, 500);
});

test('trimming goes to the list that holds the bulk, not to its small siblings', () => {
  const fitted = fitToolResult({ teams: [{ name: 'A', games: rows(400) }, { name: 'B', games: [] }], top: rows(4) }, 6000);
  assert.deepEqual(fitted.teams.map(team => team.name), ['A', 'B']);
  assert.equal(fitted.top.length, 4);
  assert.ok(size(fitted) <= 6000);
});

test('oversized results without lists still fit', () => {
  assert.ok(size(fitToolResult({ report: 'y'.repeat(80_000) }, 5000)) <= 5000);
  const wide = Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [`"key"${i}`, i]));
  assert.ok(size(fitToolResult(wide, 5000)) <= 5000);
});

test('nested charts are reduced too, long series are summarized, and dates survive', () => {
  const long = Array.from({ length: 300 }, (_, i) => i);
  const line = { id: 'l', kind: 'bar', title: 'Flow', categories: long.map(String), series: [{ name: 'NYK', color: '#fff', values: long }] };
  const wheel = { id: 'w', kind: 'radial_profile', title: 'Wheel', metrics: [{ label: 'Pace', value: 88, color: '#000' }] };
  const sent = toModelResult({ at: new Date(0), home: { visualizations: [wheel] }, visualizations: [line] });
  assert.deepEqual(sent, {
    at: '1970-01-01T00:00:00.000Z',
    home: { charts: [{ title: 'Wheel', values: { Pace: 88 } }] },
    charts: [{ title: 'Flow', series: ['NYK'], points: 300 }],
  });
});

test('daily limits reset at midnight Eastern, not midnight UTC', () => {
  mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-24T18:30:00-05:00') });
  try {
    const { freeDailyLimit } = getLimits();
    for (let i = 0; i < freeDailyLimit; i += 1) recordQuestion('night-owl');
    assert.equal(checkRateLimit('night-owl', 'free', 0).allowed, false);

    mock.timers.setTime(Date.parse('2026-12-24T23:59:00-05:00')); // already Dec 25 in UTC
    assert.equal(checkRateLimit('night-owl', 'free', 0).allowed, false);

    mock.timers.setTime(Date.parse('2026-12-25T00:01:00-05:00'));
    assert.equal(checkRateLimit('night-owl', 'free', 0).allowed, true);
  } finally {
    mock.timers.reset();
  }
});
