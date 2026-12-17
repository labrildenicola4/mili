// Team identity: college sports share mascots across dozens of schools, so a
// name alone must never silently bind to the wrong one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveEloTeam, eloTeamList } from '../../dist/server.mjs';

const TEAMS = [
  { name: 'Tigers', abbrev: 'MIZ', teamId: '142', elo: 1600, recentForm: 0 },
  { name: 'Tigers', abbrev: 'MEM', teamId: '235', elo: 1550, recentForm: 0 },
  { name: 'Blue Devils', abbrev: 'DUKE', teamId: '150', elo: 1750, recentForm: 0 },
  { name: 'Racers', abbrev: 'MUR', teamId: '93', elo: 1580, recentForm: 0 },
];

test('an ESPN team id is exact identity, even for a shared mascot', () => {
  const resolved = resolveEloTeam(TEAMS, 'Tigers', '235');
  assert.ok('team' in resolved);
  assert.equal(resolved.team.abbrev, 'MEM');
});

test('a shared mascot without an id is reported as ambiguous, not guessed', () => {
  const resolved = resolveEloTeam(TEAMS, 'Tigers');
  assert.ok('ambiguous' in resolved);
  assert.deepEqual(resolved.ambiguous.map(t => t.abbrev).sort(), ['MEM', 'MIZ']);
});

test('an abbreviation disambiguates; a unique name resolves; nonsense is not found', () => {
  const byAbbrev = resolveEloTeam(TEAMS, 'MIZ');
  assert.ok('team' in byAbbrev);
  assert.equal(byAbbrev.team.teamId, '142');

  const unique = resolveEloTeam(TEAMS, 'Duke Blue Devils');
  assert.ok('team' in unique);
  assert.equal(unique.team.abbrev, 'DUKE');

  assert.ok('notFound' in resolveEloTeam(TEAMS, 'Zzyzx Qwerty'));
});

test('an unrated id is unrated — never re-bound to a same-named rated team', () => {
  // e.g. a non-D1 "Racers" whose ESPN id has no games: must not become Murray State
  assert.ok('notFound' in resolveEloTeam(TEAMS, 'Racers', '999999'));
});

test('eloTeamList prefers the full ranking over the display slice', () => {
  const top = TEAMS.slice(0, 2);
  assert.equal(eloTeamList({ topTeams: top, allTeams: TEAMS }).length, 4);
  assert.equal(eloTeamList({ topTeams: top }).length, 2);
  assert.deepEqual(eloTeamList({ error: 'x' }), []);
  assert.deepEqual(eloTeamList(null), []);
});

test('school-name aliases resolve how people actually ask, without breaking ambiguity', () => {
  const teams = [
    ...TEAMS,
    { name: 'Wildcats', abbrev: 'UK', teamId: '96', elo: 1700, recentForm: 0 },
    { name: 'Colonels', abbrev: 'EKU', teamId: '2198', elo: 1450, recentForm: 0 },
    { name: 'Blue Devils', abbrev: 'CCSU', teamId: '2115', elo: 1400, recentForm: 0 },
  ];
  const aliases = new Map([
    ['142', ['Missouri Tigers', 'Missouri']],
    ['235', ['Memphis Tigers', 'Memphis']],
    ['150', ['Duke Blue Devils', 'Duke']],
    ['96', ['Kentucky Wildcats', 'Kentucky']],
    ['2198', ['Eastern Kentucky Colonels', 'Eastern Kentucky']],
    ['2115', ['Central Connecticut Blue Devils', 'Central Connecticut']],
  ]);
  const pick = query => {
    const r = resolveEloTeam(teams, query, null, aliases);
    return 'team' in r ? r.team.abbrev : 'ambiguous' in r ? `ambiguous:${r.ambiguous.length}` : 'notFound';
  };
  assert.equal(pick('Missouri Tigers'), 'MIZ');
  assert.equal(pick('Kentucky'), 'UK');          // exact school beats "Eastern Kentucky"
  assert.equal(pick('Eastern Kentucky'), 'EKU');
  assert.equal(pick('Duke'), 'DUKE');
  assert.equal(pick('Blue Devils'), 'ambiguous:2'); // the mascot alone still can't decide
  assert.equal(pick('Tigers'), 'ambiguous:2');
});
