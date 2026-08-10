// Walk-forward NFL EPA features from mili_nfl_team_game_epa.
//
// nflverse game_id is "{season}_{week}_{AWAY}_{HOME}", so each game pairs two
// team rows exactly; a team's defensive EPA allowed in a game is its
// opponent's offensive EPA. Features are season-to-date averages computed
// strictly from games BEFORE the one being predicted (walk-forward), shrunk
// toward 0 early in the season. Week-1 games read 0 (league-neutral).

// nflverse abbreviation -> ESPN abbreviation, where they differ
const TEAM_ALIASES = { LA: 'LAR', WAS: 'WSH' };

function espnAbbrev(nflverseTeam) {
  return TEAM_ALIASES[nflverseTeam] || nflverseTeam;
}

const SHRINK_GAMES = 4;

/**
 * @param historyGames rows from espn_games_history (football_nfl), any order
 * @param epaRows rows from mili_nfl_team_game_epa
 * @returns { extrasByGameId, diagnostics }
 */
export function buildNflEpaExtras(historyGames, epaRows) {
  // Pair nflverse rows by game_id -> {season, week, isPost, home, away, homeOff, awayOff}
  const byGameId = new Map();
  for (const row of epaRows) {
    const entry = byGameId.get(row.game_id) || { rows: [] };
    entry.rows.push(row);
    byGameId.set(row.game_id, entry);
  }
  const nflverseGames = [];
  for (const [gameId, { rows }] of byGameId) {
    if (rows.length !== 2) continue;
    const parts = gameId.split('_'); // season, week, away, home
    if (parts.length !== 4) continue;
    const [, , awayTeam, homeTeam] = parts;
    const homeRow = rows.find(r => r.team === homeTeam);
    const awayRow = rows.find(r => r.team === awayTeam);
    if (!homeRow || !awayRow) continue;
    nflverseGames.push({
      season: homeRow.season,
      week: homeRow.week,
      isPost: homeRow.season_type === 'POST',
      home: espnAbbrev(homeTeam),
      away: espnAbbrev(awayTeam),
      homeOff: Number(homeRow.off_epa),
      awayOff: Number(awayRow.off_epa),
    });
  }

  // Match to ESPN history by (season, home, away); repeats (playoff rematch at
  // the same venue) disambiguate by order: weeks ascending vs dates ascending
  const historyByKey = new Map();
  for (const game of historyGames) {
    if (!game.homeAbbrev || !game.awayAbbrev || !game.seasonYear) continue;
    const key = `${game.seasonYear}|${game.homeAbbrev}|${game.awayAbbrev}`;
    const list = historyByKey.get(key) || [];
    list.push(game);
    historyByKey.set(key, list);
  }
  for (const list of historyByKey.values()) list.sort((a, b) => a.date.localeCompare(b.date));

  const matched = []; // {espnGameId, date, homeAbbrev, awayAbbrev, homeOff, awayOff}
  let unmatchedNflverse = 0;
  const nflverseByKey = new Map();
  for (const g of nflverseGames) {
    const key = `${g.season}|${g.home}|${g.away}`;
    const list = nflverseByKey.get(key) || [];
    list.push(g);
    nflverseByKey.set(key, list);
  }
  for (const [key, list] of nflverseByKey) {
    list.sort((a, b) => (Number(a.isPost) - Number(b.isPost)) || (a.week - b.week));
    const historyList = historyByKey.get(key) || [];
    for (let i = 0; i < list.length; i += 1) {
      const history = historyList[i];
      if (!history) { unmatchedNflverse += 1; continue; }
      matched.push({
        espnGameId: history.gameId,
        date: history.date,
        season: list[i].season,
        home: list[i].home,
        away: list[i].away,
        homeOff: list[i].homeOff,
        awayOff: list[i].awayOff,
      });
    }
  }

  // Walk forward in date order, accumulating per-team season-to-date EPA
  matched.sort((a, b) => a.date.localeCompare(b.date) || a.espnGameId.localeCompare(b.espnGameId));
  const teamState = new Map(); // `${season}|${team}` -> {games, offSum, defSum}
  function state(season, team) {
    const key = `${season}|${team}`;
    let entry = teamState.get(key);
    if (!entry) {
      entry = { games: 0, offSum: 0, defSum: 0 };
      teamState.set(key, entry);
    }
    return entry;
  }
  function netEpa(entry) {
    if (entry.games === 0) return 0;
    const shrink = entry.games / (entry.games + SHRINK_GAMES);
    return ((entry.offSum - entry.defSum) / entry.games) * shrink;
  }

  const extrasByGameId = new Map();
  for (const game of matched) {
    const homeState = state(game.season, game.home);
    const awayState = state(game.season, game.away);
    extrasByGameId.set(game.espnGameId, {
      netEpaDiff: netEpa(homeState) - netEpa(awayState),
    });
    // Update AFTER the pre-game snapshot (defense allowed = opponent offense)
    homeState.games += 1;
    homeState.offSum += game.homeOff;
    homeState.defSum += game.awayOff;
    awayState.games += 1;
    awayState.offSum += game.awayOff;
    awayState.defSum += game.homeOff;
  }

  return {
    extrasByGameId,
    diagnostics: {
      nflverseGames: nflverseGames.length,
      matched: matched.length,
      unmatchedNflverse,
    },
  };
}
