// NBA Stats wraps this one endpoint's table in an object where the others use
// an array. Reading only the array form made every shot-value lookup fail.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLeagueShotLocations } from '../../dist/server.mjs';

test('NBA shot locations parse whether resultSets is an object or an array', () => {
  // Real leaguedashteamshotlocations shape: an object, with two header rows
  const stats = Array.from({ length: 8 }, () => ['FGM', 'FGA', 'FG_PCT']).flat();
  const resultSet = {
    name: 'ShotLocations',
    headers: [
      { name: 'SHOT_CATEGORY', columnNames: ['Restricted Area'] },
      { name: 'columns', columnNames: ['TEAM_ID', 'TEAM_NAME', ...stats] },
    ],
    rowSet: [[1610612737, 'Atlanta Hawks', 486, 752, 0.646, 239, 522, 0.458, 76, 191, 0.398, 57, 159, 0.358,
      45, 123, 0.366, 307, 940, 0.327, 0, 0, 0, 102, 282, 0.362]],
  };
  for (const resultSets of [resultSet, [resultSet]]) {
    const [hawks] = parseLeagueShotLocations({ resultSets });
    assert.equal(hawks.teamName, 'Atlanta Hawks');
    assert.deepEqual(hawks.zonesFga, [752, 522, 191, 159, 123, 940, 0]);
  }
  assert.deepEqual(parseLeagueShotLocations({}), []);
});
