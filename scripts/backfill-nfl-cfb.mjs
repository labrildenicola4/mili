#!/usr/bin/env node
// Backfill historical NFL and college football final games from the free
// ESPN scoreboard API into espn_games_history (a backtest-only table — the
// live app never reads it, so this cannot change product behavior).
//
//   node scripts/backfill-nfl-cfb.mjs                 # NFL 2023-2025, CFB 2024-2025
//   node scripts/backfill-nfl-cfb.mjs --dry-run       # fetch + report, no writes
//
// Idempotent: upserts on (sport_type, espn_game_id). Rollback:
//   DELETE FROM espn_games_history WHERE source = 'espn-backfill';
// A manifest of everything written lands in qa/backfill/.

import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { createSupabaseFromEnv, fetchJson, sleep, upsertChunks } from './lib/common.mjs';

const PLANS = [
  // Current season included: completed weeks fill in as the season runs, so
  // re-running this script weekly keeps the backtest current in-season.
  {
    sportType: 'football_nfl',
    espnPath: 'football/nfl',
    seasons: [2023, 2024, 2025, 2026],
    // seasontype 2 = regular (weeks 1-18), 3 = postseason (weeks 1-5 incl. Super Bowl)
    weeks: { 2: rangeInclusive(1, 18), 3: rangeInclusive(1, 5) },
    groups: null,
  },
  {
    sportType: 'football_college',
    espnPath: 'football/college-football',
    seasons: [2024, 2025, 2026],
    weeks: { 2: rangeInclusive(1, 16), 3: rangeInclusive(1, 5) },
    groups: '80', // FBS
  },
];

const REQUEST_DELAY_MS = 300;

function rangeInclusive(from, to) {
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

function scoreboardUrl(plan, season, seasonType, week) {
  const params = new URLSearchParams({
    dates: String(season),
    seasontype: String(seasonType),
    week: String(week),
    limit: '400',
  });
  if (plan.groups) params.set('groups', plan.groups);
  return `https://site.api.espn.com/apis/site/v2/sports/${plan.espnPath}/scoreboard?${params}`;
}

/** All-star exhibitions (Pro Bowl) that would pollute Elo */
function isExhibition(home, away) {
  const allStar = new Set(['AFC', 'NFC']);
  return allStar.has(home?.team?.abbreviation) || allStar.has(away?.team?.abbreviation);
}

function toHistoryRow(plan, season, seasonType, event) {
  const competition = event.competitions?.[0];
  if (!competition) return null;
  if (competition.status?.type?.name !== 'STATUS_FINAL') return null;

  const home = competition.competitors?.find(c => c.homeAway === 'home');
  const away = competition.competitors?.find(c => c.homeAway === 'away');
  if (!home?.team || !away?.team) return null;
  if (isExhibition(home, away)) return null;

  const homeScore = Number(home.score);
  const awayScore = Number(away.score);
  if (!Number.isFinite(homeScore) || !Number.isFinite(awayScore)) return null;
  if (homeScore === 0 && awayScore === 0) return null;

  const gameDate = String(event.date || '').slice(0, 10);
  if (!gameDate) return null;

  return {
    id: `${plan.sportType}_${event.id}`,
    sport_type: plan.sportType,
    espn_game_id: String(event.id),
    game_date: gameDate,
    kickoff: event.date,
    status: 'final',
    home_team_id: home.team.id != null ? String(home.team.id) : null,
    home_team_name: home.team.displayName || home.team.name || 'Unknown',
    home_team_abbrev: home.team.abbreviation || null,
    away_team_id: away.team.id != null ? String(away.team.id) : null,
    away_team_name: away.team.displayName || away.team.name || 'Unknown',
    away_team_abbrev: away.team.abbreviation || null,
    home_score: homeScore,
    away_score: awayScore,
    neutral_site: competition.neutralSite === true,
    conference_game: competition.conferenceCompetition ?? null,
    season_year: season,
    season_type: seasonType,
    source: 'espn-backfill',
  };
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const supabase = dryRun ? null : await createSupabaseFromEnv();

  const manifest = { startedAt: new Date().toISOString(), dryRun, sports: {} };
  const allRows = new Map(); // id -> row (dedupe across week queries)

  for (const plan of PLANS) {
    const sportSummary = { seasons: {}, rows: 0 };
    manifest.sports[plan.sportType] = sportSummary;

    for (const season of plan.seasons) {
      const seasonSummary = {};
      sportSummary.seasons[season] = seasonSummary;

      for (const [seasonType, weeks] of Object.entries(plan.weeks)) {
        let seasonTypeCount = 0;
        for (const week of weeks) {
          const url = scoreboardUrl(plan, season, Number(seasonType), week);
          let payload;
          try {
            payload = await fetchJson(url);
          } catch (error) {
            console.error(`  skip ${plan.sportType} ${season} st${seasonType} w${week}: ${error.message}`);
            continue;
          }
          const events = payload.events || [];
          for (const event of events) {
            const row = toHistoryRow(plan, season, Number(seasonType), event);
            if (row) {
              allRows.set(row.id, row);
              seasonTypeCount += 1;
            }
          }
          await sleep(REQUEST_DELAY_MS);
        }
        seasonSummary[`seasontype_${seasonType}`] = seasonTypeCount;
        console.error(`${plan.sportType} ${season} st${seasonType}: ${seasonTypeCount} final games`);
      }
    }
  }

  const rows = Array.from(allRows.values());
  for (const plan of PLANS) {
    manifest.sports[plan.sportType].rows = rows.filter(r => r.sport_type === plan.sportType).length;
  }

  if (!dryRun) {
    const sent = await upsertChunks(supabase, 'espn_games_history', rows, 'sport_type,espn_game_id');
    manifest.upserted = sent;
    console.error(`Upserted ${sent} rows into espn_games_history.`);
  } else {
    console.error(`[dry-run] would upsert ${rows.length} rows.`);
  }

  manifest.finishedAt = new Date().toISOString();
  const outDir = path.resolve('qa/backfill');
  await mkdir(outDir, { recursive: true });
  const manifestPath = path.join(outDir, `nfl-cfb-backfill-${manifest.startedAt.slice(0, 10)}.json`);
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
  console.log(`Manifest: ${path.relative(process.cwd(), manifestPath)}`);
  console.log(`Total final games collected: ${rows.length}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
