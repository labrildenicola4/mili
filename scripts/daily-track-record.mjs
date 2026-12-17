#!/usr/bin/env node
// Daily public track record — the out-of-sample proof a backtest can't give.
//
// 1. For every in-season sport, log the model's PRE-GAME win probability for
//    each game that kicks off in the next ~26 hours (strictly in the future,
//    so nothing is logged after it started).
// 2. Grade every earlier prediction whose game is now final.
// 3. Print the running record (accuracy + calibration) per sport.
//
// The logged number is the model's own view — Elo + walk-forward-weighted
// regression, no betting-market input — so the record measures Mili, not the
// market. Market prices are captured separately (log-odds-snapshot.mjs) for a
// model-vs-market comparison. No Gemini, no paid APIs: safe to run headless
// (see .github/workflows/daily.yml).
//
//   node scripts/daily-track-record.mjs              # log + grade + report
//   node scripts/daily-track-record.mjs --dry-run    # compute + print only, no writes
//   node scripts/daily-track-record.mjs --sports nba,nhl --hours 48
//
// Writes only mili_predictions, under ids 'track:<sport>_<gameId>' so chat
// predictions of the same game (which may include market prices) never
// overwrite the model-only record. Re-running before kickoff refreshes a row.
// Rollback for a day: DELETE FROM mili_predictions WHERE id LIKE 'track:%' AND game_date = 'YYYY-MM-DD';

import process from 'node:process';
import { createSupabaseFromEnv, fetchAllRows } from './lib/common.mjs';
import { predictGame, logPrediction, gradePredictions, getPredictionRecord } from '../dist/server.mjs';

const SPORT_TYPES = {
  nfl: 'football_nfl',
  cfb: 'football_college',
  nba: 'basketball_nba',
  ncaab: 'basketball',
  nhl: 'hockey_nhl',
  mlb: 'baseball',
};

function parseArgs(argv) {
  const parsed = { dryRun: false, hours: 26, sports: Object.keys(SPORT_TYPES) };
  const args = argv.slice(2);
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--dry-run') parsed.dryRun = true;
    else if (arg === '--hours') parsed.hours = Number(args[++i]);
    else if (arg === '--sports') parsed.sports = String(args[++i] || '').split(',').map(s => s.trim()).filter(Boolean);
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!Number.isFinite(parsed.hours) || parsed.hours <= 0 || parsed.hours > 72) throw new Error('--hours must be in (0, 72]');
  const unknown = parsed.sports.filter(s => !SPORT_TYPES[s]);
  if (unknown.length) throw new Error(`Unknown sport(s): ${unknown.join(', ')}`);
  return parsed;
}

async function upcomingGames(supabase, sportType, now, until) {
  return fetchAllRows(
    supabase, 'espn_games_cache',
    'espn_game_id, game_date, kickoff, status, home_team_id, home_team_name, away_team_id, away_team_name, neutral_site',
    q => q
      .eq('sport_type', sportType)
      .gt('kickoff', now.toISOString())
      .lte('kickoff', until.toISOString())
      .order('kickoff', { ascending: true })
      .order('espn_game_id', { ascending: true }),
  );
}

async function main() {
  const options = parseArgs(process.argv);
  const supabase = await createSupabaseFromEnv();
  const now = new Date();
  const until = new Date(now.getTime() + options.hours * 3_600_000);
  const summary = [];
  let failures = 0;

  for (const sport of options.sports) {
    const games = (await upcomingGames(supabase, SPORT_TYPES[sport], now, until))
      .filter(game => game.status !== 'final' && game.home_team_name && game.away_team_name);

    let logged = 0;
    for (const game of games) {
      const prediction = await predictGame(
        supabase, sport, game.home_team_name, game.away_team_name,
        undefined, undefined,
        { neutralSite: game.neutral_site === true, homeTeamId: game.home_team_id, awayTeamId: game.away_team_id },
      );
      if ('error' in prediction) {
        console.warn(`  ${sport} ${game.away_team_name} @ ${game.home_team_name}: ${prediction.error}`);
        continue;
      }
      const home = prediction.model.homeWinProb;
      const away = prediction.model.awayWinProb;
      const favorite = home >= away ? game.home_team_name : game.away_team_name;
      const confidence = Math.max(50, Math.min(100, Math.round(Math.max(home, away))));
      const line = `  ${sport.padEnd(5)} ${game.kickoff.slice(0, 16)}Z  ${game.away_team_name} @ ${game.home_team_name}` +
        `${game.neutral_site ? ' (neutral)' : ''}  ->  ${favorite} ${confidence}%`;
      console.log(line);
      if (options.dryRun) { logged += 1; continue; }

      const result = await logPrediction(supabase, {
        sport,
        gameId: String(game.espn_game_id),
        homeTeam: game.home_team_name,
        awayTeam: game.away_team_name,
        gameDate: game.game_date,
        predictedWinner: favorite,
        confidence,
        method: `track:${prediction.model.method}`,
        predictedAt: now.toISOString(),
        namespace: 'track',
      });
      if (result.success) logged += 1;
      else { failures += 1; console.error(`  ! not logged: ${result.error}`); }
    }

    let grading = { graded: 0, correct: 0, pending: 0, failed: 0 };
    if (!options.dryRun) {
      const outcome = await gradePredictions(supabase, sport);
      if (outcome.error) { failures += 1; console.error(`  ! grading ${sport}: ${outcome.error}`); }
      else grading = { ...grading, ...outcome };
      failures += grading.failed || 0;
    }
    summary.push({ sport, upcoming: games.length, logged, ...grading });
  }

  console.log('');
  console.log(`${options.dryRun ? 'DRY RUN — nothing written. ' : ''}Window: ${now.toISOString()} -> ${until.toISOString()}`);
  console.log('Sport | Upcoming | Logged | Newly graded | Correct | Pending');
  for (const row of summary) {
    console.log(`${row.sport.padEnd(5)} | ${String(row.upcoming).padStart(8)} | ${String(row.logged).padStart(6)} | ${String(row.graded).padStart(12)} | ${String(row.correct).padStart(7)} | ${String(row.pending ?? 0).padStart(7)}`);
  }

  if (!options.dryRun) {
    const record = await getPredictionRecord(supabase, undefined, { methodPrefix: 'track:' });
    if (record?.overall) {
      console.log('');
      console.log('Running record:', JSON.stringify({ overall: record.overall, bySport: record.bySport }));
    } else if (record?.message) {
      console.log(`\nRunning record: ${record.message}`);
    }
  }

  if (failures > 0) {
    console.error(`\n${failures} write/grade failure(s) — the record has holes; see errors above.`);
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack || error.message : String(error));
  process.exit(1);
});
