#!/usr/bin/env node
// Per-sport walk-forward backtest runner.
//
// Usage:
//   npm run backtest                          # all sports, writes qa/backtest/
//   npm run backtest -- --sport nba,mlb       # subset
//   npm run backtest -- --min-prior-games 8   # stricter warm-up gate
//   npm run backtest -- --out-dir qa/backtest --no-json
//
// Reads NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY from the
// environment, falling back to the nearest .env.local/.env found walking up
// from the working directory (so it works from the repo root or a worktree).
// Only SELECTs from espn_games_cache; never writes to the database; never
// prints credentials.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { createClient } from '@supabase/supabase-js';
import { runWalkForwardBacktest, renderBacktestReport } from '../dist/backtest.mjs';

const SPORTS = ['nba', 'mlb', 'nhl', 'ncaab', 'cfb', 'nfl'];

const SPORT_TYPE_MAP = {
  nba: 'basketball_nba',
  nfl: 'football_nfl',
  mlb: 'baseball',
  ncaab: 'basketball',
  cfb: 'football_college',
  nhl: 'hockey_nhl',
};

const PAGE_SIZE = 1000;

function parseArgs(argv) {
  const args = argv.slice(2);
  const parsed = {
    sports: SPORTS,
    outDir: 'qa/backtest',
    writeJson: true,
    minPriorGames: null,
  };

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
      console.log('Usage: node scripts/run-backtest.mjs [--sport nba,mlb,...] [--out-dir DIR] [--min-prior-games N] [--no-json]');
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  const unknown = parsed.sports.filter(s => !SPORT_TYPE_MAP[s]);
  if (unknown.length > 0) {
    throw new Error(`Unknown sport(s): ${unknown.join(', ')}. Valid: ${SPORTS.join(', ')}`);
  }
  if (parsed.minPriorGames != null && (!Number.isInteger(parsed.minPriorGames) || parsed.minPriorGames < 0)) {
    throw new Error('--min-prior-games must be a non-negative integer');
  }

  return parsed;
}

/** Load KEY=VALUE pairs from the nearest .env.local/.env walking up from cwd.
 *  Existing process.env values always win. Values are never logged. */
async function loadEnvFallback() {
  let dir = process.cwd();
  for (let depth = 0; depth < 8; depth += 1) {
    for (const filename of ['.env.local', '.env']) {
      const filePath = path.join(dir, filename);
      if (!existsSync(filePath)) continue;
      const content = await readFile(filePath, 'utf8');
      for (const rawLine of content.split('\n')) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        const eq = line.indexOf('=');
        if (eq <= 0) continue;
        const key = line.slice(0, eq).replace(/^export\s+/, '').trim();
        let value = line.slice(eq + 1).trim();
        if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
          value = value.slice(1, -1);
        }
        if (key && !(key in process.env)) process.env[key] = value;
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
}

async function fetchAllFinalGames(supabase, sportType) {
  const games = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await supabase
      .from('espn_games_cache')
      .select('espn_game_id, game_date, kickoff, home_team_id, away_team_id, home_team_name, away_team_name, home_score, away_score, neutral_site')
      .eq('sport_type', sportType)
      .eq('status', 'final')
      .order('game_date', { ascending: true })
      .order('kickoff', { ascending: true })
      .order('espn_game_id', { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);

    if (error) throw new Error(`Supabase query failed for ${sportType}: ${error.message}`);
    if (!data || data.length === 0) break;
    games.push(...data);
    if (data.length < PAGE_SIZE) break;
  }

  // Defensive de-dupe by game id (the table has no duplicates today)
  const seen = new Set();
  return games.filter(g => {
    const id = String(g.espn_game_id);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

function toBacktestGame(row) {
  return {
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
  };
}

function pct(value) {
  return Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : '—';
}

async function main() {
  const parsed = parseArgs(process.argv);
  await loadEnvFallback();

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set (env or .env.local).');
  }

  const supabase = createClient(url, key, { auth: { persistSession: false } });
  const options = parsed.minPriorGames != null ? { minPriorGames: parsed.minPriorGames } : undefined;

  const results = [];
  let totalGames = 0;

  for (const sport of parsed.sports) {
    const sportType = SPORT_TYPE_MAP[sport];
    process.stderr.write(`Fetching ${sport} (${sportType})... `);
    const rows = await fetchAllFinalGames(supabase, sportType);
    process.stderr.write(`${rows.length} final games. Replaying... `);
    const result = runWalkForwardBacktest(sport, rows.map(toBacktestGame), options);
    process.stderr.write(`graded ${result.counts.graded}.\n`);
    results.push(result);
    totalGames += rows.length;
  }

  const today = new Date().toISOString().slice(0, 10);
  const meta = {
    generatedAt: today,
    datasetDescription: `${totalGames} final games from espn_games_cache across ${results.length} sport(s), as of ${today}`,
  };
  const report = renderBacktestReport(results, meta);

  const outDir = path.resolve(parsed.outDir);
  await mkdir(outDir, { recursive: true });
  const reportPath = path.join(outDir, `backtest-report-${today}.md`);
  await writeFile(reportPath, report, 'utf8');

  let jsonPath = null;
  if (parsed.writeJson) {
    jsonPath = path.join(outDir, `backtest-results-${today}.json`);
    await writeFile(jsonPath, JSON.stringify({ meta, results }, null, 1), 'utf8');
  }

  // Console summary (stdout): the cross-sport answer at a glance
  console.log('');
  console.log('Sport   | Graded | Accuracy | Home base | Brier  | Brier skill');
  console.log('--------|--------|----------|-----------|--------|------------');
  for (const result of results) {
    const ens = result.sources.ensemble;
    const name = result.sport.padEnd(7);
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
  console.log('');
  console.log(`Report: ${path.relative(process.cwd(), reportPath)}`);
  if (jsonPath) console.log(`JSON:   ${path.relative(process.cwd(), jsonPath)}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
