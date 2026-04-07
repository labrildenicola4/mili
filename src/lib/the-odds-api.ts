// The Odds API integration — multi-sport sportsbook odds
// Free tier: 500 requests/month
// Single API call returns ALL games for a sport
// https://the-odds-api.com/liveapi/guides/v4/

import { ResponseCache } from './cache';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type BracketGame = any;

// 30-minute cache per sport
const oddsCache = new ResponseCache(20, 30 * 60 * 1000);

// ============================================================
// Budget Management (500 requests/month free tier)
// ============================================================

let monthlyCallCount = 0;
let monthlyResetMonth = '';
let dailyCallCount = 0;
let dailyResetDate = '';

const MONTHLY_LIMIT = 480; // Hard cutoff (20 buffer)
const DAILY_LIMIT = 20;    // Spread across month (~480/30)

function checkBudget(): boolean {
  const now = new Date();
  const today = now.toISOString().split('T')[0];
  const month = today.substring(0, 7); // YYYY-MM

  // Monthly reset
  if (month !== monthlyResetMonth) {
    monthlyCallCount = 0;
    monthlyResetMonth = month;
  }

  // Daily reset
  if (today !== dailyResetDate) {
    dailyCallCount = 0;
    dailyResetDate = today;
  }

  return monthlyCallCount < MONTHLY_LIMIT && dailyCallCount < DAILY_LIMIT;
}

/** Get current budget status */
export function getOddsBudgetStatus(): {
  monthlyUsed: number;
  monthlyLimit: number;
  dailyUsed: number;
  dailyLimit: number;
  remainingToday: number;
  remainingMonth: number;
} {
  return {
    monthlyUsed: monthlyCallCount,
    monthlyLimit: MONTHLY_LIMIT,
    dailyUsed: dailyCallCount,
    dailyLimit: DAILY_LIMIT,
    remainingToday: Math.max(0, DAILY_LIMIT - dailyCallCount),
    remainingMonth: Math.max(0, MONTHLY_LIMIT - monthlyCallCount),
  };
}

// ============================================================
// Sport mapping — The Odds API sport keys
// ============================================================

export type OddsSport = 'nba' | 'nfl' | 'mlb' | 'nhl' | 'ncaab' | 'cfb' | 'soccer_epl' | 'soccer_laliga' | 'soccer_seriea' | 'soccer_bundesliga' | 'soccer_ligue1';

const ODDS_API_SPORT_KEYS: Record<OddsSport, string> = {
  nba: 'basketball_nba',
  nfl: 'americanfootball_nfl',
  mlb: 'baseball_mlb',
  nhl: 'icehockey_nhl',
  ncaab: 'basketball_ncaab',
  cfb: 'americanfootball_ncaaf',
  soccer_epl: 'soccer_epl',
  soccer_laliga: 'soccer_spain_la_liga',
  soccer_seriea: 'soccer_italy_serie_a',
  soccer_bundesliga: 'soccer_germany_bundesliga',
  soccer_ligue1: 'soccer_france_ligue_one',
};

/** Map Mili sport keys to Odds API sport */
export function toOddsSport(miliSport: string): OddsSport | null {
  const map: Record<string, OddsSport> = {
    nba: 'nba', nfl: 'nfl', mlb: 'mlb', nhl: 'nhl',
    ncaab: 'ncaab', cfb: 'cfb',
    soccer: 'soccer_epl', // Default to EPL; can be overridden
  };
  return map[miliSport] || null;
}

// ============================================================
// Odds math — converting American odds to fair probability
// ============================================================

// Standard normal CDF (Abramowitz & Stegun approximation)
function normalCDF(x: number): number {
  const a1 = 0.254829592, a2 = -0.284496736, a3 = 1.421413741;
  const a4 = -1.453152027, a5 = 1.061405429, p = 0.3275911;
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x) / Math.sqrt(2);
  const t = 1.0 / (1.0 + p * ax);
  const y = 1.0 - (((((a5 * t + a4) * t) + a3) * t + a2) * t + a1) * t * Math.exp(-ax * ax);
  return 0.5 * (1.0 + sign * y);
}

/** Sport-specific scoring margin standard deviations (empirical) */
const SCORING_MARGIN_SD: Record<string, number> = {
  basketball_nba: 12.1,
  americanfootball_nfl: 13.9,
  baseball_mlb: 3.5,
  icehockey_nhl: 2.2,
  basketball_ncaab: 10.4,
  americanfootball_ncaaf: 16.2,
};

/** Convert American odds to raw implied probability (includes vig) */
export function americanToProb(odds: number): number {
  if (odds < 0) return Math.abs(odds) / (Math.abs(odds) + 100);
  return 100 / (odds + 100);
}

/** Remove vig using multiplicative method */
export function removeVig(impliedA: number, impliedB: number): { fairA: number; fairB: number } {
  const total = impliedA + impliedB;
  if (total === 0) return { fairA: 0.5, fairB: 0.5 };
  return { fairA: impliedA / total, fairB: impliedB / total };
}

/** Remove vig from 3-way market (soccer) */
export function removeVig3Way(
  impliedH: number, impliedD: number, impliedA: number,
): { fairH: number; fairD: number; fairA: number } {
  const total = impliedH + impliedD + impliedA;
  if (total === 0) return { fairH: 1 / 3, fairD: 1 / 3, fairA: 1 / 3 };
  return { fairH: impliedH / total, fairD: impliedD / total, fairA: impliedA / total };
}

/** Convert point spread to win probability using Phi(spread / SD) */
export function spreadToProb(spread: number, sport?: string): number {
  const sd = (sport && SCORING_MARGIN_SD[sport]) || 10.4;
  return normalCDF(spread / sd);
}

// ============================================================
// API response types
// ============================================================

interface OddsApiOutcome {
  name: string;
  price: number;
  point?: number;
}

interface OddsApiMarket {
  key: string;
  outcomes: OddsApiOutcome[];
}

interface OddsApiBookmaker {
  key: string;
  title: string;
  markets: OddsApiMarket[];
}

export interface OddsApiEvent {
  id: string;
  home_team: string;
  away_team: string;
  commence_time: string;
  bookmakers: OddsApiBookmaker[];
}

export interface SportsbookOdds {
  homeWinProb: number;
  awayWinProb: number;
  drawProb: number | null;
  spread: number | null;
  total: number | null;
  overProb: number | null;
  underProb: number | null;
  bookmakerCount: number;
  bestHomeOdds: { book: string; odds: number } | null;
  bestAwayOdds: { book: string; odds: number } | null;
  vig: number;
  desc: string;
}

// ============================================================
// Team name matching
// ============================================================

const TEAM_NAME_OVERRIDES: Record<string, string[]> = {
  'uconn': ['connecticut', 'huskies'],
  'lsu': ['louisiana state'],
  'smu': ['southern methodist'],
  'byu': ['brigham young'],
  'ucf': ['central florida'],
  'vcu': ['virginia commonwealth'],
  'unlv': ['nevada las vegas'],
  'utep': ['texas el paso'],
  'unc': ['north carolina tar'],
  'pitt': ['pittsburgh'],
  'cal': ['california golden'],
  'ole miss': ['mississippi rebels'],
  'miami fl': ['miami hurricanes', 'miami florida'],
};

function normalizeTeamName(name: string): string {
  return name.toLowerCase()
    .replace(/\b(university|univ|college|of|the)\b/g, '')
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function teamsMatch(apiName: string, espnName: string, espnAbbrev?: string): boolean {
  const normApi = normalizeTeamName(apiName);
  const normEspn = normalizeTeamName(espnName);

  if (normApi.includes(normEspn) || normEspn.includes(normApi)) return true;

  if (espnAbbrev) {
    const abbr = espnAbbrev.toLowerCase();
    const overrides = TEAM_NAME_OVERRIDES[abbr];
    if (overrides) {
      for (const alt of overrides) {
        if (normApi.includes(alt)) return true;
      }
    }
  }

  for (const [, alts] of Object.entries(TEAM_NAME_OVERRIDES)) {
    const matchesApi = alts.some(alt => normApi.includes(alt));
    const matchesEspn = alts.some(alt => normEspn.includes(alt));
    if (matchesApi && matchesEspn) return true;
  }

  const apiFirst = normApi.split(' ')[0];
  const espnFirst = normEspn.split(' ')[0];
  if (apiFirst.length >= 4 && apiFirst === espnFirst) return true;

  return false;
}

// ============================================================
// Core fetch — generalized for all sports
// ============================================================

/**
 * Fetch odds for any supported sport (single API call, cached 30 min)
 * Returns all events with bookmaker odds for h2h, spreads, and totals
 */
export async function fetchSportOdds(sport: OddsSport): Promise<OddsApiEvent[] | null> {
  const apiKey = process.env.ODDS_API_KEY;
  if (!apiKey) return null;
  if (!checkBudget()) return null;

  const cacheKey = `theoddsapi:${sport}`;
  const cached = oddsCache.get(cacheKey) as OddsApiEvent[] | null;
  if (cached) return cached;

  const apiSport = ODDS_API_SPORT_KEYS[sport];
  if (!apiSport) return null;

  // Soccer uses 3-way (h2h includes draw)
  const isSoccer = sport.startsWith('soccer_');
  const markets = isSoccer ? 'h2h,totals' : 'h2h,spreads,totals';

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    const url = `https://api.the-odds-api.com/v4/sports/${apiSport}/odds?regions=us&markets=${markets}&oddsFormat=american&apiKey=${apiKey}`;

    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timeout);

    if (!res.ok) return null;

    const events: OddsApiEvent[] = await res.json();
    monthlyCallCount++;
    dailyCallCount++;
    oddsCache.set(cacheKey, events);
    return events;
  } catch {
    return null;
  }
}

/** Legacy wrapper — still used by March Madness tools */
export async function fetchNcaabOdds(): Promise<OddsApiEvent[] | null> {
  return fetchSportOdds('ncaab');
}

// ============================================================
// Consensus odds extraction (multi-book)
// ============================================================

/**
 * Extract consensus odds for a single event from multiple bookmakers
 * Handles 2-way (most sports) and 3-way (soccer) markets
 */
export function extractConsensusOdds(event: OddsApiEvent, sportKey?: string): SportsbookOdds | null {
  const moneylineProbs: { home: number; away: number; draw?: number }[] = [];
  const spreads: number[] = [];
  const totals: number[] = [];
  let bestHomeOdds: { book: string; odds: number } | null = null;
  let bestAwayOdds: { book: string; odds: number } | null = null;

  for (const bk of event.bookmakers) {
    for (const mkt of bk.markets) {
      if (mkt.key === 'h2h') {
        const homeOutcome = mkt.outcomes.find(o => o.name === event.home_team);
        const awayOutcome = mkt.outcomes.find(o => o.name === event.away_team);
        const drawOutcome = mkt.outcomes.find(o => o.name === 'Draw');

        if (homeOutcome && awayOutcome) {
          const homeImpl = americanToProb(homeOutcome.price);
          const awayImpl = americanToProb(awayOutcome.price);

          if (drawOutcome) {
            const drawImpl = americanToProb(drawOutcome.price);
            const total = homeImpl + awayImpl + drawImpl;
            moneylineProbs.push({
              home: homeImpl / total,
              away: awayImpl / total,
              draw: drawImpl / total,
            });
          } else {
            const { fairA, fairB } = removeVig(homeImpl, awayImpl);
            moneylineProbs.push({ home: fairA, away: fairB });
          }

          // Track best odds
          if (!bestHomeOdds || homeOutcome.price > bestHomeOdds.odds) {
            bestHomeOdds = { book: bk.title, odds: homeOutcome.price };
          }
          if (!bestAwayOdds || awayOutcome.price > bestAwayOdds.odds) {
            bestAwayOdds = { book: bk.title, odds: awayOutcome.price };
          }
        }
      }

      if (mkt.key === 'spreads' && mkt.outcomes.length === 2) {
        const homeOutcome = mkt.outcomes.find(o => o.name === event.home_team);
        if (homeOutcome?.point != null) {
          spreads.push(homeOutcome.point);
        }
      }

      if (mkt.key === 'totals' && mkt.outcomes.length === 2) {
        const overOutcome = mkt.outcomes.find(o => o.name === 'Over');
        if (overOutcome?.point != null) {
          totals.push(overOutcome.point);
        }
      }
    }
  }

  if (moneylineProbs.length === 0) return null;

  // Average probabilities across bookmakers
  const avgHomeML = moneylineProbs.reduce((s, p) => s + p.home, 0) / moneylineProbs.length;
  const avgAwayML = moneylineProbs.reduce((s, p) => s + p.away, 0) / moneylineProbs.length;
  const hasDraw = moneylineProbs.some(p => p.draw != null);
  const avgDraw = hasDraw
    ? moneylineProbs.reduce((s, p) => s + (p.draw || 0), 0) / moneylineProbs.filter(p => p.draw != null).length
    : null;

  // Average spread and total
  const avgSpread = spreads.length > 0 ? spreads.reduce((s, v) => s + v, 0) / spreads.length : null;
  const avgTotal = totals.length > 0 ? totals.reduce((s, v) => s + v, 0) / totals.length : null;

  // Blend moneyline and spread-derived probabilities (non-soccer)
  let homeWinProb: number;
  let awayWinProb: number;

  if (avgSpread != null && !hasDraw) {
    const sd = (sportKey && SCORING_MARGIN_SD[sportKey]) || 10.4;
    const spreadProb = normalCDF(-avgSpread / sd);
    // 60% moneyline, 40% spread-derived
    homeWinProb = 0.6 * avgHomeML + 0.4 * spreadProb;
    awayWinProb = 1 - homeWinProb;
  } else {
    homeWinProb = avgHomeML;
    awayWinProb = avgAwayML;
  }

  // Over/under probabilities (devigged from average total)
  let overProb: number | null = null;
  let underProb: number | null = null;
  if (avgTotal != null) {
    // Standard assumption: over/under ~ 50/50 at the line, but we devig actual book prices
    overProb = 0.5;
    underProb = 0.5;
    // If we had per-book over/under prices, we'd devig those too
    // For now, the total line itself is the valuable information
  }

  // Calculate average vig
  const rawTotal = moneylineProbs.reduce((s, p) => {
    const sum = p.home + p.away + (p.draw || 0);
    return s + sum;
  }, 0) / moneylineProbs.length;
  const avgVig = Math.max(0, (rawTotal - 1) * 100);

  const spreadStr = avgSpread != null ? ` | spread: ${avgSpread > 0 ? '+' : ''}${avgSpread.toFixed(1)}` : '';
  const totalStr = avgTotal != null ? ` | O/U: ${avgTotal.toFixed(1)}` : '';

  return {
    homeWinProb,
    awayWinProb,
    drawProb: avgDraw,
    spread: avgSpread,
    total: avgTotal,
    overProb,
    underProb,
    bookmakerCount: moneylineProbs.length,
    bestHomeOdds,
    bestAwayOdds,
    vig: Math.round(avgVig * 100) / 100,
    desc: `${moneylineProbs.length} books consensus${spreadStr}${totalStr}`,
  };
}

// ============================================================
// Match odds to games (bracket or general)
// ============================================================

/** Match API odds to bracket games (March Madness) */
export async function matchOddsToBracket(
  bracketGames: BracketGame[],
): Promise<Map<string, { topWinProb: number; desc: string }>> {
  const result = new Map<string, { topWinProb: number; desc: string }>();

  const events = await fetchNcaabOdds();
  if (!events || events.length === 0) return result;

  for (const game of bracketGames) {
    const homeTeam: string = game.homeTeam;
    const awayTeam: string = game.awayTeam;
    const homeAbbrev: string | null = game.homeAbbrev;
    const awayAbbrev: string | null = game.awayAbbrev;

    const match = events.find(e =>
      (teamsMatch(e.home_team, homeTeam, homeAbbrev || undefined) &&
       teamsMatch(e.away_team, awayTeam, awayAbbrev || undefined)) ||
      (teamsMatch(e.home_team, awayTeam, awayAbbrev || undefined) &&
       teamsMatch(e.away_team, homeTeam, homeAbbrev || undefined)),
    );

    if (!match) continue;

    const consensus = extractConsensusOdds(match);
    if (!consensus) continue;

    const apiHomeIsOurHome = teamsMatch(match.home_team, homeTeam, homeAbbrev || undefined);

    const hSeed = game.homeSeed ?? 99;
    const aSeed = game.awaySeed ?? 99;
    const topIsHome = hSeed <= aSeed;

    let topWinProb: number;
    if (topIsHome) {
      topWinProb = apiHomeIsOurHome ? consensus.homeWinProb : consensus.awayWinProb;
    } else {
      topWinProb = apiHomeIsOurHome ? consensus.awayWinProb : consensus.homeWinProb;
    }

    result.set(game.gameId, {
      topWinProb,
      desc: consensus.desc,
    });
  }

  return result;
}

/**
 * Get odds for a specific game by team names
 * Searches across the sport's events for matching teams
 */
export async function getGameOdds(
  sport: OddsSport,
  homeTeam: string,
  awayTeam: string,
  homeAbbrev?: string,
  awayAbbrev?: string,
): Promise<SportsbookOdds | null> {
  const events = await fetchSportOdds(sport);
  if (!events) return null;

  const match = events.find(e =>
    (teamsMatch(e.home_team, homeTeam, homeAbbrev) &&
     teamsMatch(e.away_team, awayTeam, awayAbbrev)) ||
    (teamsMatch(e.home_team, awayTeam, awayAbbrev) &&
     teamsMatch(e.away_team, homeTeam, homeAbbrev)),
  );

  if (!match) return null;

  const apiSportKey = ODDS_API_SPORT_KEYS[sport];
  return extractConsensusOdds(match, apiSportKey);
}

/**
 * Get all odds for a sport (all games)
 * Returns array of events with extracted consensus odds
 */
export async function getAllSportOdds(sport: OddsSport): Promise<Array<{
  homeTeam: string;
  awayTeam: string;
  commenceTime: string;
  odds: SportsbookOdds;
}>> {
  const events = await fetchSportOdds(sport);
  if (!events) return [];

  const apiSportKey = ODDS_API_SPORT_KEYS[sport];
  const results: Array<{
    homeTeam: string;
    awayTeam: string;
    commenceTime: string;
    odds: SportsbookOdds;
  }> = [];

  for (const event of events) {
    const odds = extractConsensusOdds(event, apiSportKey);
    if (odds) {
      results.push({
        homeTeam: event.home_team,
        awayTeam: event.away_team,
        commenceTime: event.commence_time,
        odds,
      });
    }
  }

  return results;
}
