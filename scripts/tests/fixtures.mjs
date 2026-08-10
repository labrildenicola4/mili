// Deterministic fixtures shared by the engine snapshot tests.
// LCG-seeded so every run — every machine — produces identical games.

function lcg(seedStart) {
  let seed = seedStart;
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

/** 160-game, 8-team NBA-shaped fixture (identical to the selftest fixture) */
export function usFixture() {
  const rand = lcg(42);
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
    games.push({
      gameId: `f${i}`,
      date: `2025-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      kickoff: null,
      homeTeamId: home,
      awayTeamId: away,
      homeTeamName: home,
      awayTeamName: away,
      homeScore,
      awayScore,
      neutralSite: false,
    });
  }
  return games;
}

/** 6-team soccer fixture (identical to the selftest fixture) */
export function soccerFixture() {
  const rand = lcg(7);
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
          fixtureId: `s${index}`,
          date: `2025-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
          leagueCode: 'TEST',
          homeTeamId: `t${a}`,
          awayTeamId: `t${b}`,
          homeTeamName: `t${a}`,
          awayTeamName: `t${b}`,
          homeScore: Math.round(1.5 * strength[a] + rand()),
          awayScore: Math.round(1.2 * strength[b] + rand()),
        });
        index += 1;
      }
    }
  }
  fixtures.sort((x, y) => x.date.localeCompare(y.date) || x.fixtureId.localeCompare(y.fixtureId));
  return fixtures;
}
