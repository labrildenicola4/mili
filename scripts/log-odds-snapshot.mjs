#!/usr/bin/env node
// Snapshot market win probabilities for upcoming games into
// mili_market_snapshots. Run daily (any scheduler):
//   15 9 * * *  cd /path/to/mili && node scripts/log-odds-snapshot.mjs
//
// Sources:
//   - Polymarket Gamma API (free, no key): per-game slug lookups for US
//     sports with games today/tomorrow in espn_games_cache.
//   - The Odds API (only if ODDS_API_KEY is set): one h2h request per sport
//     key ≈ 1 credit; the default set below costs ~11 credits/run — daily
//     runs stay within the free 500/month tier.
//
// Why this exists: market probabilities are the strongest known prediction
// source and the only true benchmark, but they cannot be reconstructed
// after the fact. Every snapshot row is future backtest fuel.

import process from 'node:process';
import { createSupabaseFromEnv, fetchJson, sleep } from './lib/common.mjs';

const SPORT_TYPE_MAP = {
  nba: 'basketball_nba',
  nfl: 'football_nfl',
  mlb: 'baseball',
  ncaab: 'basketball',
  cfb: 'football_college',
  nhl: 'hockey_nhl',
};

// Polymarket slug prefixes (mirrors src/lib/odds-aggregator.ts)
const POLYMARKET_PREFIX = { nba: 'nba', ncaab: 'cbb', nfl: 'nfl', mlb: 'mlb', cfb: 'cfb' };

// The Odds API sport keys (mirrors src/lib/the-odds-api.ts)
const ODDS_API_KEYS_BY_SPORT = {
  mlb: 'baseball_mlb',
  nfl: 'americanfootball_nfl',
  cfb: 'americanfootball_ncaaf',
  nba: 'basketball_nba',
  nhl: 'icehockey_nhl',
  ncaab: 'basketball_ncaab',
  soccer_epl: 'soccer_epl',
  soccer_laliga: 'soccer_spain_la_liga',
  soccer_seriea: 'soccer_italy_serie_a',
  soccer_bundesliga: 'soccer_germany_bundesliga',
  soccer_ligue1: 'soccer_france_ligue_one',
};

function isoDate(offsetDays = 0) {
  const date = new Date(Date.now() + offsetDays * 86_400_000);
  return date.toISOString().slice(0, 10);
}

async function upcomingGames(supabase, sportType) {
  const { data, error } = await supabase
    .from('espn_games_cache')
    .select('espn_game_id, game_date, kickoff, home_team_name, home_team_abbrev, away_team_name, away_team_abbrev, status')
    .eq('sport_type', sportType)
    .in('game_date', [isoDate(0), isoDate(1)])
    .neq('status', 'final')
    .order('kickoff', { ascending: true });
  if (error) throw new Error(`upcoming games query failed: ${error.message}`);
  return data || [];
}

async function snapshotPolymarket(supabase, rows) {
  let captured = 0;
  for (const [sport, sportType] of Object.entries(SPORT_TYPE_MAP)) {
    const prefix = POLYMARKET_PREFIX[sport];
    if (!prefix) continue;
    let games;
    try {
      games = await upcomingGames(supabase, sportType);
    } catch (error) {
      console.error(`  ${sport}: ${error.message}`);
      continue;
    }
    for (const game of games) {
      if (!game.home_team_abbrev || !game.away_team_abbrev) continue;
      const slug = `${prefix}-${game.away_team_abbrev.toLowerCase()}-${game.home_team_abbrev.toLowerCase()}-${game.game_date}`;
      try {
        const events = await fetchJson(`https://gamma-api.polymarket.com/events?slug=${slug}`, { attempts: 2, timeoutMs: 8000 });
        const market = events?.[0]?.markets?.[0];
        if (!market) continue;
        const outcomes = JSON.parse(market.outcomes || '[]');
        const prices = JSON.parse(market.outcomePrices || '[]');
        if (outcomes.length !== 2) continue;
        const p0 = parseFloat(prices[0]) || 0;
        const p1 = parseFloat(prices[1]) || 0;
        if (p0 + p1 < 0.3) continue; // dead market
        // Slug order is away-home: outcome 0 = away, 1 = home
        rows.push({
          sport,
          source: 'polymarket',
          event_date: game.game_date,
          commence_time: game.kickoff,
          home_team: game.home_team_name,
          away_team: game.away_team_name,
          home_prob: p1 / (p0 + p1),
          away_prob: p0 / (p0 + p1),
          draw_prob: null,
          raw: { slug, outcomes, prices },
        });
        captured += 1;
      } catch {
        // Missing market for this game — normal, skip silently
      }
      await sleep(150);
    }
  }
  return captured;
}

async function snapshotOddsApi(rows) {
  const apiKey = process.env.ODDS_API_KEY;
  if (!apiKey) {
    console.error('  ODDS_API_KEY not set — skipping The Odds API source (Polymarket only).');
    return 0;
  }
  let captured = 0;
  for (const [sport, apiSportKey] of Object.entries(ODDS_API_KEYS_BY_SPORT)) {
    const url = `https://api.the-odds-api.com/v4/sports/${apiSportKey}/odds?regions=us&markets=h2h&oddsFormat=decimal&apiKey=${apiKey}`;
    let events;
    try {
      events = await fetchJson(url, { attempts: 2 });
    } catch (error) {
      console.error(`  odds-api ${sport}: ${String(error.message).replace(apiKey, '***')}`);
      continue;
    }
    for (const event of events || []) {
      // Median implied probability across bookmakers, per outcome
      const byOutcome = new Map();
      for (const bookmaker of event.bookmakers || []) {
        const market = (bookmaker.markets || []).find(m => m.key === 'h2h');
        for (const outcome of market?.outcomes || []) {
          if (!outcome.price || outcome.price <= 1) continue;
          const list = byOutcome.get(outcome.name) || [];
          list.push(1 / outcome.price);
          byOutcome.set(outcome.name, list);
        }
      }
      if (byOutcome.size < 2) continue;
      const median = list => {
        const sorted = [...list].sort((a, b) => a - b);
        return sorted[Math.floor(sorted.length / 2)];
      };
      const homeProb = byOutcome.has(event.home_team) ? median(byOutcome.get(event.home_team)) : null;
      const awayProb = byOutcome.has(event.away_team) ? median(byOutcome.get(event.away_team)) : null;
      const drawProb = byOutcome.has('Draw') ? median(byOutcome.get('Draw')) : null;
      if (homeProb == null || awayProb == null) continue;
      rows.push({
        sport,
        source: 'the-odds-api',
        event_date: String(event.commence_time || '').slice(0, 10) || null,
        commence_time: event.commence_time || null,
        home_team: event.home_team,
        away_team: event.away_team,
        home_prob: homeProb,
        away_prob: awayProb,
        draw_prob: drawProb,
        raw: { id: event.id, bookmakers: (event.bookmakers || []).length },
      });
      captured += 1;
    }
    await sleep(300);
  }
  return captured;
}

async function main() {
  const supabase = await createSupabaseFromEnv();
  const rows = [];

  const polymarket = await snapshotPolymarket(supabase, rows);
  const oddsApi = await snapshotOddsApi(rows);

  if (rows.length > 0) {
    const { error } = await supabase.from('mili_market_snapshots').insert(rows);
    if (error) throw new Error(`insert failed: ${error.message}`);
  }
  console.log(`Snapshot complete: ${polymarket} polymarket + ${oddsApi} odds-api rows.`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
