#!/usr/bin/env node
// Per-sport walk-forward backtest runner.
//
// Usage:
//   npm run backtest                          # all sports incl. soccer
//   npm run backtest -- --sport nba,mlb       # subset ("soccer" is a sport here)
//   npm run backtest -- --min-prior-games 8   # stricter warm-up gate
//   npm run backtest -- --out-dir qa/backtest --no-json
//
// Data sources (reads only — this script never writes to the database):
//   - espn_games_cache    NBA / MLB / NHL / NCAAB (live app cache)
//   - espn_games_history  NFL / CFB (ESPN backfill, regular+postseason only —
//                         run scripts/backfill-nfl-cfb.mjs to refresh)
//   - mili_mlb_probables + mili_mlb_pitcher_gamelogs  MLB pitcher variants
//                         (run scripts/backfill-mlb-pitchers.mjs to refresh)
//   - fixtures_cache      soccer (FT matches per league)
//
// MLB runs three variants: production config, pitcher-adjusted regression
// (base features + pitcherFipDiff), and a lean [eloDiff, pitcherFipDiff]
// regression — the report shows all three so model selection is measured.

import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { createSupabaseFromEnv, fetchAllRows } from './lib/common.mjs';
import { DEFAULT_HOLDOUT_FROM, binarySplit, soccerSplit } from './lib/holdout.mjs';
import { buildNflEpaExtras } from './lib/football-epa.mjs';
import {
  runWalkForwardBacktest, renderBacktestReport,
  runSoccerBacktest, renderSoccerReport, aggregateSoccerModelMetrics,
  buildPitcherFeatureProvider, BASE_FEATURE_NAMES,
} from '../dist/backtest.mjs';

const SPORTS = ['nba', 'mlb', 'nhl', 'ncaab', 'cfb', 'nfl', 'soccer'];

const SPORT_TYPE_MAP = {
  nba: 'basketball_nba',
  nfl: 'football_nfl',
  mlb: 'baseball',
  ncaab: 'basketball',
  cfb: 'football_college',
  nhl: 'hockey_nhl',
};

// NFL/CFB history is complete only in the backfill table; the live cache
// holds a stray handful of rows (incl. preseason) for those sports.
const HISTORY_SPORTS = new Set(['nfl', 'cfb']);

const MIN_LEAGUE_FIXTURES = 60;

function parseArgs(argv) {
  const args = argv.slice(2);
  const parsed = { sports: SPORTS, outDir: 'qa/backtest', writeJson: true, minPriorGames: null, holdoutFrom: DEFAULT_HOLDOUT_FROM };

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--sport' || arg === '--sports') {
      const value = args[++i] || '';
      parsed.sports = value.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    } else if (arg.startsWith('--sport=')) {
      parsed.sports = arg.slice('--sport='.length).split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    } else if (arg === '--out-dir') {
      parsed.outDir = args[++i] || parsed.outDir;
    } else if (arg.startsWith('--out-dir=')) {
      parsed.outDir = arg.slice('--out-dir='.length);
    } else if (arg === '--min-prior-games') {
      parsed.minPriorGames = Number(args[++i]);
    } else if (arg.startsWith('--min-prior-games=')) {
      parsed.minPriorGames = Number(arg.slice('--min-prior-games='.length));
    } else if (arg === '--holdout-from') {
      parsed.holdoutFrom = args[++i] || parsed.holdoutFrom;
    } else if (arg.startsWith('--holdout-from=')) {
      parsed.holdoutFrom = arg.slice('--holdout-from='.length);
    } else if (arg === '--no-json') {
      parsed.writeJson = false;
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node scripts/run-backtest.mjs [--sport nba,mlb,soccer,...] [--out-dir DIR] [--min-prior-games N] [--holdout-from YYYY-MM-DD] [--no-json]');
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  const unknown = parsed.sports.filter(s => s !== 'soccer' && !SPORT_TYPE_MAP[s]);
  if (unknown.length > 0) {
    throw new Error(`Unknown sport(s): ${unknown.join(', ')}. Valid: ${SPORTS.join(', ')}`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(parsed.holdoutFrom)) {
    throw new Error('--holdout-from must be YYYY-MM-DD');
  }
  if (parsed.minPriorGames != null && (!Number.isInteger(parsed.minPriorGames) || parsed.minPriorGames < 0)) {
    throw new Error('--min-prior-games must be a non-negative integer');
  }
  return parsed;
}

const GAME_COLUMNS = 'espn_game_id, game_date, kickoff, home_team_id, away_team_id, home_team_name, away_team_name, home_score, away_score, neutral_site';

async function fetchUsGames(supabase, sport) {
  const sportType = SPORT_TYPE_MAP[sport];
  const table = HISTORY_SPORTS.has(sport) ? 'espn_games_history' : 'espn_games_cache';
  const columns = HISTORY_SPORTS.has(sport)
    ? `${GAME_COLUMNS}, home_team_abbrev, away_team_abbrev, season_year`
    : GAME_COLUMNS;
  const rows = await fetchAllRows(
    supabase, table, columns,
    q => {
      let query = q.eq('sport_type', sportType);
      query = HISTORY_SPORTS.has(sport)
        ? query.in('season_type', [2, 3]) // regular + postseason; no preseason
        : query.eq('status', 'final');
      return query
        .order('game_date', { ascending: true })
        .order('kickoff', { ascending: true })
        .order('espn_game_id', { ascending: true });
    },
  );

  const seen = new Set();
  return rows.filter(g => {
    const id = String(g.espn_game_id);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  }).map(row => ({
    gameId: String(row.espn_game_id),
    date: row.game_date,
    kickoff: row.kickoff,
    homeTeamId: row.home_team_id,
    awayTeamId: row.away_team_id,
    homeTeamName: row.home_team_name,
    awayTeamName: row.away_team_name,
    homeScore: row.home_score ?? 0,
    awayScore: row.away_score ?? 0,
    neutralSite: row.neutral_site,
    // history-table extras used by the EPA matcher (undefined for cache sports)
    homeAbbrev: row.home_team_abbrev,
    awayAbbrev: row.away_team_abbrev,
    seasonYear: row.season_year,
  }));
}

async function loadPitcherData(supabase) {
  const probables = (await fetchAllRows(
    supabase, 'mili_mlb_probables',
    'game_pk, game_date, home_team_id, home_team_name, away_team_id, away_team_name, home_prob_id, away_prob_id, home_score, away_score',
    q => q.order('game_date', { ascending: true }).order('game_pk', { ascending: true }),
  )).map(r => ({
    gamePk: r.game_pk,
    date: r.game_date,
    homeTeamId: r.home_team_id,
    homeTeamName: r.home_team_name,
    awayTeamId: r.away_team_id,
    awayTeamName: r.away_team_name,
    homeProbId: r.home_prob_id,
    awayProbId: r.away_prob_id,
    homeScore: r.home_score,
    awayScore: r.away_score,
  }));

  const logs = (await fetchAllRows(
    supabase, 'mili_mlb_pitcher_gamelogs',
    'pitcher_id, game_date, ip_outs, hr, bb, so, er',
    q => q.order('game_date', { ascending: true }).order('pitcher_id', { ascending: true }).order('game_pk', { ascending: true }),
  )).map(r => ({
    pitcherId: r.pitcher_id,
    date: r.game_date,
    ipOuts: r.ip_outs ?? 0,
    hr: r.hr ?? 0,
    bb: r.bb ?? 0,
    so: r.so ?? 0,
    er: r.er ?? 0,
  }));

  return { probables, logs };
}

async function runMlb(supabase, games, options) {
  const { probables, logs } = await loadPitcherData(supabase);
  const results = [];

  // Variant A: production configuration (per-sport weights → Elo-only blend)
  results.push(runWalkForwardBacktest('mlb', games, options));

  if (probables.length === 0 || logs.length === 0) {
    process.stderr.write('  (no pitcher data cached — run scripts/backfill-mlb-pitchers.mjs for pitcher variants)\n');
    return results;
  }

  // Attach pitcherFipDiff extras (games are date-ascending)
  const provider = buildPitcherFeatureProvider(probables, logs);
  const enriched = games.map(g => ({ ...g, extras: provider.extrasFor(g) }));
  const diag = provider.diagnostics();
  process.stderr.write(`  pitcher features: ${diag.gamesWithFeature}/${games.length} games matched` +
    (diag.espnTeamsUnmatched.length ? `; unmatched teams: ${diag.espnTeamsUnmatched.join(', ')}` : '') + '. ');

  const pitcherVariants = [
    // vs LEAGUE average (measured Aug 2026: ~flat — Elo prices rotations)
    { variant: 'pitcher-adjusted', features: [...BASE_FEATURE_NAMES, 'pitcherFipDiff'] },
    // vs the team's OWN rotation — the deviation Elo has NOT priced
    { variant: 'vs-rotation', features: [...BASE_FEATURE_NAMES, 'pitcherVsRotationDiff'] },
    { variant: 'vs-rotation-lean', features: ['eloDiff', 'pitcherVsRotationDiff'] },
  ];
  for (const { variant, features } of pitcherVariants) {
    const result = runWalkForwardBacktest('mlb', enriched, {
      ...options,
      regression: { ...(options?.regression || {}), features },
      ensembleWeights: { elo: 0.4, regression: 0.35 },
    });
    result.variant = variant;
    results.push(result);
  }
  return results;
}

// Offseason Elo regression toward 1500 (retain 0.75, FiveThirtyEight-style).
// Measured Aug 2026 on the multi-season NFL/CFB history: better Brier and
// skill at equal accuracy (NFL 0.2215 vs 0.2236; CFB 0.1945 vs 0.1952), so
// it is the football DEFAULT here; the raw-carryover run stays as the
// comparison variant.
const SEASON_REGRESSION = { enabled: true, gapDays: 60, retain: 0.75 };

// NBA / NHL / NCAAB: the first season boundary in the cache is Jun -> Oct
// 2026, inside the holdout. Three treatments of it are compared:
//   season reset   — every team back to 1500: what production's current-season
//                    window does, so it is the production row
//   regressed 0.75 — the football constant above, fixed in Aug 2026 on other
//                    data, so it is not tuned on this holdout
//   raw carryover  — last season's Elo at full strength (the old backtest default)
// Dec 2026 holdout Brier — reset / regressed / raw: NBA .2306 / .2368 / .2426,
// NHL .2411 / .2387 / .2390, NCAAB .1858 / .1855 / .1870. Raw carryover is
// worst everywhere; reset vs regressed is mixed, so production is unchanged.
function runSeasonBoundaryVariants(sport, games, options) {
  const variant = (label, seasonRegression) => {
    const result = runWalkForwardBacktest(sport, games, { ...options, seasonRegression });
    result.variant = label;
    return result;
  };
  return [
    variant('season reset', { ...SEASON_REGRESSION, retain: 0 }),
    variant('season-regressed 0.75', SEASON_REGRESSION),
    variant('raw carryover', undefined),
  ];
}

// Measured and rejected football variants (Aug 2026), kept out of the panel:
// raw multi-season Elo (worse Brier than season-regressed), marginStdDevDiff +
// oneScoreWinPctDiff rich features (NFL 0.2223 vs 0.2215).
async function runFootball(supabase, sport, games, options) {
  const regressed = runWalkForwardBacktest(sport, games, {
    ...options,
    seasonRegression: SEASON_REGRESSION,
  });
  const results = [regressed];

  if (sport === 'nfl') {
    // nflverse EPA: the standard public upgrade over box-score features.
    // Measured Aug 2026: [eloDiff, netEpaDiff] regression gives the best
    // Brier (0.2201 vs 0.2215) -> it is the NFL DEFAULT when EPA data
    // exists; base4 and full-feature runs stay as comparison variants.
    const epaRows = await fetchAllRows(
      supabase, 'mili_nfl_team_game_epa',
      'game_id, team, season, week, season_type, off_epa',
      q => q.order('season', { ascending: true }).order('week', { ascending: true }).order('team', { ascending: true }),
    );
    if (epaRows.length > 0) {
      const { extrasByGameId, diagnostics } = buildNflEpaExtras(games, epaRows);
      process.stderr.write(`epa matched ${diagnostics.matched}/${diagnostics.nflverseGames} nflverse games. `);
      const enriched = games.map(g => ({ ...g, extras: extrasByGameId.get(g.gameId) }));
      const epaLean = runWalkForwardBacktest(sport, enriched, {
        ...options,
        seasonRegression: SEASON_REGRESSION,
        regression: { ...(options?.regression || {}), features: ['eloDiff', 'netEpaDiff'] },
      });
      const epaFull = runWalkForwardBacktest(sport, enriched, {
        ...options,
        seasonRegression: SEASON_REGRESSION,
        regression: { ...(options?.regression || {}), features: [...BASE_FEATURE_NAMES, 'netEpaDiff'] },
      });
      epaFull.variant = 'epa full features';
      regressed.variant = 'base4 (no epa)';
      return [epaLean, epaFull, regressed];
    }
    process.stderr.write('(no EPA data — run scripts/backfill-nfl-epa.mjs) ');
  }
  return results;
}

// Soccer model variants. Decay (RPS 0.2108) and home/away split (0.2149)
// measured worse than expanding (0.2102) on Aug 2026 data and were dropped
// from the panel; xG blends team strengths with Understat expected goals
// where covered (big-5 leagues via scripts/backfill-understat-xg.mjs).
const SOCCER_VARIANTS = [
  { label: 'expanding (goals only)', options: {} },
  { label: 'xg-blend 0.5 (production)', options: { xgWeight: 0.5 } },
  { label: 'xg-blend 0.7', options: { xgWeight: 0.7 } },
  { label: 'xg-blend 0.9', options: { xgWeight: 0.9 } },
  { label: 'xg 0.7 + dixon-coles', options: { xgWeight: 0.7, dixonColesRho: -0.13 } },
];

function normalizeName(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// fixtures_cache name -> Understat name, where prefix matching can't bridge
const XG_NAME_ALIASES = new Map([
  ['bayern munchen', 'bayern munich'],
  ['1 fc koln', 'fc cologne'],
  ['as roma', 'roma'],
  ['red star fc 93', 'red star'],
  ['sc paderborn 07', 'paderborn'],
]);

/** Attach Understat homeXg/awayXg to fixtures (in place). Returns coverage. */
async function attachXg(supabase, byLeague) {
  const xgRows = await fetchAllRows(
    supabase, 'mili_soccer_xg', 'league_code, team_name, match_date, h_a, xg, xga',
    q => q.eq('h_a', 'h').order('match_date', { ascending: true }).order('team_name', { ascending: true }),
  );
  if (xgRows.length === 0) return { attached: 0, fixtures: 0, unmatchedTeams: [] };

  // league -> normalized Understat team names (for fuzzy resolution)
  const understatTeams = new Map();
  const xgByKey = new Map(); // league|date|normHomeTeam -> {homeXg, awayXg}
  for (const row of xgRows) {
    const norm = normalizeName(row.team_name);
    if (!understatTeams.has(row.league_code)) understatTeams.set(row.league_code, new Set());
    understatTeams.get(row.league_code).add(norm);
    xgByKey.set(`${row.league_code}|${row.match_date}|${norm}`, {
      homeXg: row.xg != null ? Number(row.xg) : null,
      awayXg: row.xga != null ? Number(row.xga) : null,
    });
  }

  // Resolve a fixtures_cache name to the Understat name, cached per league.
  // Exact normalized match first; else a UNIQUE 5+-char token-prefix overlap
  // ("Wolves" ~ "Wolverhampton Wanderers"); ambiguity means no match.
  const resolutionCache = new Map();
  const unmatchedTeams = new Set();
  function resolve(leagueCode, fixtureName) {
    const cacheKey = `${leagueCode}|${fixtureName}`;
    if (resolutionCache.has(cacheKey)) return resolutionCache.get(cacheKey);
    const candidates = understatTeams.get(leagueCode);
    let norm = normalizeName(fixtureName);
    norm = XG_NAME_ALIASES.get(norm) || norm;
    let resolved = null;
    if (candidates) {
      if (candidates.has(norm)) {
        resolved = norm;
      } else {
        // Unique 4+-char token-prefix overlap, skipping generic club words
        const GENERIC = new Set(['borussia', 'united', 'city', 'real', 'club', 'athletic', 'sporting', 'olympique', 'stade']);
        const fixtureTokens = norm.split(' ').filter(t => t.length >= 4 && !GENERIC.has(t));
        const hits = [];
        for (const candidate of candidates) {
          const candidateTokens = candidate.split(' ').filter(t => !GENERIC.has(t));
          const overlap = fixtureTokens.some(ft => candidateTokens.some(ct =>
            ct.slice(0, 4) === ft.slice(0, 4)));
          if (overlap) hits.push(candidate);
        }
        if (hits.length === 1) resolved = hits[0];
      }
    }
    if (!resolved && candidates) unmatchedTeams.add(`${leagueCode}:${fixtureName}`);
    resolutionCache.set(cacheKey, resolved);
    return resolved;
  }

  let attached = 0;
  let fixtures = 0;
  for (const [leagueCode, list] of byLeague) {
    if (!understatTeams.has(leagueCode)) continue;
    for (const fixture of list) {
      fixtures += 1;
      const homeNorm = resolve(leagueCode, fixture.homeTeamName);
      if (!homeNorm) continue;
      const xg = xgByKey.get(`${leagueCode}|${fixture.date}|${homeNorm}`);
      if (xg && xg.homeXg != null && xg.awayXg != null) {
        fixture.homeXg = xg.homeXg;
        fixture.awayXg = xg.awayXg;
        attached += 1;
      }
    }
  }
  return { attached, fixtures, unmatchedTeams: Array.from(unmatchedTeams) };
}

async function runSoccer(supabase) {
  const rows = await fetchAllRows(
    supabase, 'fixtures_cache',
    'id, match_date, kickoff, status, league_code, home_team_id, away_team_id, home_team_name, away_team_name, home_score, away_score',
    q => q
      .eq('status', 'FT')
      .not('home_score', 'is', null)
      .not('away_score', 'is', null)
      .order('match_date', { ascending: true })
      .order('kickoff', { ascending: true })
      .order('id', { ascending: true }),
  );

  const byLeague = new Map();
  for (const row of rows) {
    if (row.home_team_id == null || row.away_team_id == null || !row.league_code) continue;
    const list = byLeague.get(row.league_code) || [];
    list.push({
      fixtureId: String(row.id),
      date: row.match_date,
      leagueCode: row.league_code,
      homeTeamId: String(row.home_team_id),
      awayTeamId: String(row.away_team_id),
      homeTeamName: row.home_team_name,
      awayTeamName: row.away_team_name,
      homeScore: row.home_score,
      awayScore: row.away_score,
    });
    byLeague.set(row.league_code, list);
  }

  const leagues = Array.from(byLeague.entries()).sort()
    .filter(([, fixtures]) => fixtures.length >= MIN_LEAGUE_FIXTURES);

  const coverage = await attachXg(supabase, new Map(leagues));
  process.stderr.write(`xG attached ${coverage.attached} fixtures` +
    (coverage.unmatchedTeams.length
      ? `; unmatched teams: ${coverage.unmatchedTeams.slice(0, 10).join(', ')}${coverage.unmatchedTeams.length > 10 ? '…' : ''}`
      : '') + '. ');

  // Run every variant over every league; pick the winner by aggregate RPS
  const variantRuns = SOCCER_VARIANTS.map(({ label, options }) => {
    const results = leagues.map(([code, fixtures]) => runSoccerBacktest(code, fixtures, options));
    return { label, results, aggregate: aggregateSoccerModelMetrics(results) };
  });
  const winner = variantRuns.reduce((best, run) =>
    (run.aggregate && (!best.aggregate || run.aggregate.rps < best.aggregate.rps)) ? run : best);
  return { variantRuns, winner };
}

function buildHoldout(usResults, soccerResults, from) {
  const rows = [];
  const seenSport = new Set();
  for (const result of usResults) {
    // The first result per sport is the production default (see runMlb/runFootball)
    const production = !seenSport.has(result.sport);
    seenSport.add(result.sport);
    const split = binarySplit(result.predictions, from);
    rows.push({
      kind: 'binary',
      sport: result.sport,
      label: `${result.sport}${result.variant ? ` (${result.variant})` : ''}${production ? ' *' : ''}`,
      production,
      ...split,
    });
  }
  if (soccerResults) {
    for (const { label, results } of soccerResults.variantRuns) {
      rows.push({
        kind: 'soccer',
        sport: 'soccer',
        label: `soccer (${label})${label.includes('production') ? ' *' : ''}`,
        production: label.includes('production'),
        ...soccerSplit(results, from),
      });
    }
  }
  return { from, rows };
}

function renderHoldout(holdout) {
  const fmtCI = m => `${pct(m.accuracyCI90.lower)}–${pct(m.accuracyCI90.upper)}`;
  const lines = [
    `## Out-of-sample holdout (games from ${holdout.from})`,
    '',
    'Walk-forward replay keeps each prediction honest; this section also removes',
    '*model-selection* leakage. Every variant and constant was chosen on games before',
    `${holdout.from}; the games below were never seen when those choices were made.`,
    '`*` marks the production default. Skill > 0 means the model beats the naive',
    'baseline (expanding home-win rate; league outcome frequency for soccer).',
    '',
    '| Model | Holdout n | Accuracy (90% CI) | Brier / RPS | Baseline | Skill | Tuned-on accuracy | Tuned-on Brier / RPS |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
  ];
  for (const row of holdout.rows) {
    const h = row.holdout;
    const t = row.tunedOn;
    if (!h) {
      lines.push(`| ${row.label} | 0 | — | — | — | — | ${t ? pct(t.accuracy) : '—'} | — |`);
      continue;
    }
    const soccer = row.kind === 'soccer';
    lines.push([
      `| ${row.label}`,
      h.n,
      `${pct(h.accuracy)} (${fmtCI(h)})`,
      (soccer ? h.rps : h.brier).toFixed(4),
      (soccer ? h.baselineRps : h.homeBaseBrier).toFixed(4),
      (soccer ? h.rpsSkill : h.brierSkill).toFixed(3),
      t ? pct(t.accuracy) : '—',
      `${t ? (soccer ? t.rps : t.brier).toFixed(4) : '—'} |`,
    ].join(' | '));
  }
  lines.push('');
  return lines.join('\n');
}

function pct(value) {
  return Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : '—';
}

async function main() {
  const parsed = parseArgs(process.argv);
  const supabase = await createSupabaseFromEnv();
  const options = parsed.minPriorGames != null ? { minPriorGames: parsed.minPriorGames } : undefined;

  const usResults = [];
  let soccerResults = null;
  let totalGames = 0;

  for (const sport of parsed.sports) {
    if (sport === 'soccer') {
      process.stderr.write('Fetching soccer (fixtures_cache)... ');
      soccerResults = await runSoccer(supabase);
      const fixtures = soccerResults.winner.results.reduce((s, l) => s + l.counts.fixtures, 0);
      const graded = soccerResults.winner.results.reduce((s, l) => s + l.counts.graded, 0);
      process.stderr.write(`${fixtures} FT fixtures across ${soccerResults.winner.results.length} leagues; graded ${graded} × ${soccerResults.variantRuns.length} variants.\n`);
      totalGames += fixtures;
      continue;
    }

    const source = HISTORY_SPORTS.has(sport) ? 'espn_games_history' : 'espn_games_cache';
    process.stderr.write(`Fetching ${sport} (${source})... `);
    const games = await fetchUsGames(supabase, sport);
    process.stderr.write(`${games.length} final games. Replaying... `);
    let sportResults;
    if (sport === 'mlb') sportResults = await runMlb(supabase, games, options);
    else if (HISTORY_SPORTS.has(sport)) sportResults = await runFootball(supabase, sport, games, options);
    else sportResults = runSeasonBoundaryVariants(sport, games, options);
    process.stderr.write(`graded ${sportResults[0].counts.graded}` +
      (sportResults.length > 1 ? ` (${sportResults.length} variants)` : '') + '.\n');
    usResults.push(...sportResults);
    totalGames += games.length;
  }

  const today = new Date().toISOString().slice(0, 10);
  const meta = {
    generatedAt: today,
    datasetDescription: `${totalGames} finished games/matches, as of ${today}`,
  };
  let report = renderBacktestReport(usResults, meta);
  if (soccerResults) {
    const variantLines = [
      '## Soccer model variants (aggregate over all leagues)',
      '',
      '| Variant | Graded | Accuracy | RPS | Log loss | Multiclass Brier |',
      '| --- | --- | --- | --- | --- | --- |',
      ...soccerResults.variantRuns.map(({ label, aggregate }) => aggregate
        ? `| ${label}${label === soccerResults.winner.label ? ' **(best)**' : ''} | ${aggregate.n} | ${(aggregate.accuracy * 100).toFixed(1)}% | ${aggregate.rps.toFixed(4)} | ${aggregate.logLoss.toFixed(4)} | ${aggregate.brier.toFixed(4)} |`
        : `| ${label} | 0 | — | — | — | — |`),
      '',
      `Per-league detail below is the best variant by aggregate RPS: **${soccerResults.winner.label}**.`,
      '',
    ];
    report += `\n${variantLines.join('\n')}\n${renderSoccerReport(soccerResults.winner.results)}`;
  }

  // Out-of-sample holdout: games played after model selection was locked
  const holdout = buildHoldout(usResults, soccerResults, parsed.holdoutFrom);
  report += `\n${renderHoldout(holdout)}`;

  const outDir = path.resolve(parsed.outDir);
  await mkdir(outDir, { recursive: true });
  const reportPath = path.join(outDir, `backtest-report-${today}.md`);
  await writeFile(reportPath, report, 'utf8');

  let jsonPath = null;
  if (parsed.writeJson) {
    jsonPath = path.join(outDir, `backtest-results-${today}.json`);
    const soccerJson = soccerResults
      ? {
          variants: soccerResults.variantRuns.map(({ label, aggregate }) => ({ label, aggregate })),
          winner: soccerResults.winner.label,
          leagues: soccerResults.winner.results,
        }
      : null;
    await writeFile(jsonPath, JSON.stringify({ meta, results: usResults, soccer: soccerJson, holdout }, null, 1), 'utf8');
  }

  // Console summary (stdout)
  console.log('');
  console.log('Sport                  | Graded | Accuracy | Home base | Brier  | Brier skill');
  console.log('-----------------------|--------|----------|-----------|--------|------------');
  for (const result of usResults) {
    const ens = result.sources.ensemble;
    const name = `${result.sport}${result.variant ? ` (${result.variant})` : ''}`.padEnd(22);
    if (!ens) {
      console.log(`${name} | ${String(result.counts.graded).padStart(6)} | ${'—'.padStart(8)} | ${'—'.padStart(9)} | ${'—'.padStart(6)} | —`);
      continue;
    }
    console.log([
      name,
      String(ens.n).padStart(6),
      pct(ens.accuracy).padStart(8),
      pct(result.homeWinRate).padStart(9),
      ens.brier.toFixed(4).padStart(6),
      ens.brierSkill.toFixed(3).padStart(11),
    ].join(' | '));
  }
  if (soccerResults) {
    for (const { label, aggregate } of soccerResults.variantRuns) {
      if (!aggregate) continue;
      const name = `soccer: ${label}`.slice(0, 22).padEnd(22);
      console.log(`${name} | ${String(aggregate.n).padStart(6)} | ${pct(aggregate.accuracy).padStart(8)} | ${'RPS'.padStart(9)} | ${aggregate.rps.toFixed(4)} | logloss ${aggregate.logLoss.toFixed(3)}`);
    }
  }
  console.log('');
  console.log(`Holdout (games from ${holdout.from}; never seen during model selection)`);
  console.log('Model                         |    n | Acc (holdout) | Acc (tuned-on) | Brier/RPS hold | Baseline | Skill');
  console.log('------------------------------|------|---------------|----------------|----------------|----------|------');
  for (const row of holdout.rows) {
    const h = row.holdout;
    if (!h) { console.log(`${row.label.slice(0, 29).padEnd(29)} |    0 | —`); continue; }
    const score = row.kind === 'soccer' ? h.rps : h.brier;
    const base = row.kind === 'soccer' ? h.baselineRps : h.homeBaseBrier;
    const skill = row.kind === 'soccer' ? h.rpsSkill : h.brierSkill;
    console.log([
      row.label.slice(0, 29).padEnd(29),
      String(h.n).padStart(4),
      pct(h.accuracy).padStart(13),
      (row.tunedOn ? pct(row.tunedOn.accuracy) : '—').padStart(14),
      score.toFixed(4).padStart(14),
      base.toFixed(4).padStart(8),
      skill.toFixed(3).padStart(5),
    ].join(' | '));
  }
  console.log('');
  console.log(`Report: ${path.relative(process.cwd(), reportPath)}`);
  if (jsonPath) console.log(`JSON:   ${path.relative(process.cwd(), jsonPath)}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
