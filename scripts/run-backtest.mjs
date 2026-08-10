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
  const parsed = { sports: SPORTS, outDir: 'qa/backtest', writeJson: true, minPriorGames: null };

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
    } else if (arg === '--no-json') {
      parsed.writeJson = false;
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node scripts/run-backtest.mjs [--sport nba,mlb,soccer,...] [--out-dir DIR] [--min-prior-games N] [--no-json]');
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  const unknown = parsed.sports.filter(s => s !== 'soccer' && !SPORT_TYPE_MAP[s]);
  if (unknown.length > 0) {
    throw new Error(`Unknown sport(s): ${unknown.join(', ')}. Valid: ${SPORTS.join(', ')}`);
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
  const rows = await fetchAllRows(
    supabase, table, GAME_COLUMNS,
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
    { variant: 'pitcher-adjusted', features: [...BASE_FEATURE_NAMES, 'pitcherFipDiff'] },
    { variant: 'pitcher-lean', features: ['eloDiff', 'pitcherFipDiff'] },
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

  const leagueResults = [];
  for (const [leagueCode, fixtures] of Array.from(byLeague.entries()).sort()) {
    if (fixtures.length < MIN_LEAGUE_FIXTURES) continue;
    leagueResults.push(runSoccerBacktest(leagueCode, fixtures));
  }
  return leagueResults;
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
      const fixtures = soccerResults.reduce((s, l) => s + l.counts.fixtures, 0);
      const graded = soccerResults.reduce((s, l) => s + l.counts.graded, 0);
      process.stderr.write(`${fixtures} FT fixtures across ${soccerResults.length} leagues; graded ${graded}.\n`);
      totalGames += fixtures;
      continue;
    }

    const source = HISTORY_SPORTS.has(sport) ? 'espn_games_history' : 'espn_games_cache';
    process.stderr.write(`Fetching ${sport} (${source})... `);
    const games = await fetchUsGames(supabase, sport);
    process.stderr.write(`${games.length} final games. Replaying... `);
    const sportResults = sport === 'mlb'
      ? await runMlb(supabase, games, options)
      : [runWalkForwardBacktest(sport, games, options)];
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
  if (soccerResults && soccerResults.length > 0) {
    report += `\n${renderSoccerReport(soccerResults)}`;
  }

  const outDir = path.resolve(parsed.outDir);
  await mkdir(outDir, { recursive: true });
  const reportPath = path.join(outDir, `backtest-report-${today}.md`);
  await writeFile(reportPath, report, 'utf8');

  let jsonPath = null;
  if (parsed.writeJson) {
    jsonPath = path.join(outDir, `backtest-results-${today}.json`);
    await writeFile(jsonPath, JSON.stringify({ meta, results: usResults, soccer: soccerResults }, null, 1), 'utf8');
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
  if (soccerResults && soccerResults.length > 0) {
    const agg = aggregateSoccerModelMetrics(soccerResults);
    if (agg) {
      console.log(`soccer (3-way)         | ${String(agg.n).padStart(6)} | ${pct(agg.accuracy).padStart(8)} | ${'RPS'.padStart(9)} | ${agg.rps.toFixed(4)} | logloss ${agg.logLoss.toFixed(3)}`);
    }
  }
  console.log('');
  console.log(`Report: ${path.relative(process.cwd(), reportPath)}`);
  if (jsonPath) console.log(`JSON:   ${path.relative(process.cwd(), jsonPath)}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
