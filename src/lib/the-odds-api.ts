// The Odds API integration for sportsbook odds
// Free tier: 500 requests/month
// Single API call returns all NCAAB games — one call covers the entire bracket
// https://the-odds-api.com/liveapi/guides/v4/

import { ResponseCache } from './cache';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type BracketGame = any;

// 30-minute cache — tournament lines don't move much
const oddsCache = new ResponseCache(10, 30 * 60 * 1000);
const CACHE_KEY = 'theoddsapi:ncaab';

// Daily budget tracking (15/day ≈ 450/month, safe under 500 free tier)
let dailyCallCount = 0;
let dailyResetDate = '';
const DAILY_LIMIT = 15;

function checkDailyBudget(): boolean {
  const today = new Date().toISOString().split('T')[0];
  if (today !== dailyResetDate) {
    dailyCallCount = 0;
    dailyResetDate = today;
  }
  return dailyCallCount < DAILY_LIMIT;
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

const SCORING_MARGIN_SD = 10.4; // College basketball empirical SD

/** Convert American odds to raw implied probability (includes vig) */
export function americanToProb(odds: number): number {
  if (odds < 0) return Math.abs(odds) / (Math.abs(odds) + 100);
  return 100 / (odds + 100);
}

/** Remove vig using multiplicative method: fair_A = implied_A / (implied_A + implied_B) */
export function removeVig(impliedA: number, impliedB: number): { fairA: number; fairB: number } {
  const total = impliedA + impliedB;
  if (total === 0) return { fairA: 0.5, fairB: 0.5 };
  return { fairA: impliedA / total, fairB: impliedB / total };
}

/** Convert point spread to win probability using Phi(spread / 10.4) */
export function spreadToProb(spread: number): number {
  return normalCDF(spread / SCORING_MARGIN_SD);
}

// ============================================================
// Team name matching — The Odds API vs ESPN names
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

function teamsMatch(apiName: string, espnName: string, espnAbbrev?: string): boolean {
  const normApi = normalizeTeamName(apiName);
  const normEspn = normalizeTeamName(espnName);

  // Direct substring match
  if (normApi.includes(normEspn) || normEspn.includes(normApi)) return true;

  // Abbreviation match
  if (espnAbbrev) {
    const abbr = espnAbbrev.toLowerCase();
    // Check overrides for this abbreviation
    const overrides = TEAM_NAME_OVERRIDES[abbr];
    if (overrides) {
      for (const alt of overrides) {
        if (normApi.includes(alt)) return true;
      }
    }
  }

  // Check all overrides
  for (const [, alts] of Object.entries(TEAM_NAME_OVERRIDES)) {
    const matchesApi = alts.some(alt => normApi.includes(alt));
    const matchesEspn = alts.some(alt => normEspn.includes(alt));
    if (matchesApi && matchesEspn) return true;
  }

  // First word match (school name) — handles "Duke Blue Devils" vs "Duke"
  const apiFirst = normApi.split(' ')[0];
  const espnFirst = normEspn.split(' ')[0];
  if (apiFirst.length >= 4 && apiFirst === espnFirst) return true;

  return false;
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

interface OddsApiEvent {
  id: string;
  home_team: string;
  away_team: string;
  commence_time: string;
  bookmakers: OddsApiBookmaker[];
}

export interface SportsbookOdds {
  homeWinProb: number;  // devigged fair probability (0-1)
  awayWinProb: number;
  spread: number | null; // home team spread (negative = favorite)
  bookmakerCount: number;
  desc: string;         // human-readable description
}

// ============================================================
// Core fetch + match
// ============================================================

/** Fetch all NCAAB odds from The Odds API (single call, cached 30 min) */
export async function fetchNcaabOdds(): Promise<OddsApiEvent[] | null> {
  const apiKey = process.env.ODDS_API_KEY;
  if (!apiKey) return null;
  if (!checkDailyBudget()) return null;

  // Check cache first
  const cached = oddsCache.get(CACHE_KEY) as OddsApiEvent[] | null;
  if (cached) return cached;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    const url = `https://api.the-odds-api.com/v4/sports/basketball_ncaab/odds?regions=us&markets=h2h,spreads&oddsFormat=american&apiKey=${apiKey}`;

    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timeout);

    if (!res.ok) return null;

    const events: OddsApiEvent[] = await res.json();
    dailyCallCount++;
    oddsCache.set(CACHE_KEY, events);
    return events;
  } catch {
    return null;
  }
}

/** Extract consensus odds for a single event from multiple bookmakers */
function extractConsensusOdds(event: OddsApiEvent): SportsbookOdds | null {
  const moneylineProbs: { home: number; away: number }[] = [];
  const spreads: number[] = [];

  for (const bk of event.bookmakers) {
    for (const mkt of bk.markets) {
      if (mkt.key === 'h2h' && mkt.outcomes.length === 2) {
        const homeOutcome = mkt.outcomes.find(o => o.name === event.home_team);
        const awayOutcome = mkt.outcomes.find(o => o.name === event.away_team);
        if (homeOutcome && awayOutcome) {
          const homeImpl = americanToProb(homeOutcome.price);
          const awayImpl = americanToProb(awayOutcome.price);
          const { fairA, fairB } = removeVig(homeImpl, awayImpl);
          moneylineProbs.push({ home: fairA, away: fairB });
        }
      }
      if (mkt.key === 'spreads' && mkt.outcomes.length === 2) {
        const homeOutcome = mkt.outcomes.find(o => o.name === event.home_team);
        if (homeOutcome?.point != null) {
          spreads.push(homeOutcome.point);
        }
      }
    }
  }

  if (moneylineProbs.length === 0) return null;

  // Average moneyline-derived probabilities across bookmakers
  const avgHomeML = moneylineProbs.reduce((s, p) => s + p.home, 0) / moneylineProbs.length;
  const avgAwayML = moneylineProbs.reduce((s, p) => s + p.away, 0) / moneylineProbs.length;

  // Average spread
  const avgSpread = spreads.length > 0 ? spreads.reduce((s, v) => s + v, 0) / spreads.length : null;

  // If we have spreads, blend moneyline-derived and spread-derived probabilities
  // for a more robust estimate
  let homeWinProb: number;
  let awayWinProb: number;

  if (avgSpread != null) {
    // Spread is from home perspective: negative = home favorite
    // But tournament games are neutral site, so spread IS the expected margin
    const spreadProb = spreadToProb(-avgSpread); // negate: -3.5 spread means home favored by 3.5
    // Blend: 60% moneyline, 40% spread-derived (moneyline already accounts for more factors)
    homeWinProb = 0.6 * avgHomeML + 0.4 * spreadProb;
    awayWinProb = 1 - homeWinProb;
  } else {
    homeWinProb = avgHomeML;
    awayWinProb = avgAwayML;
  }

  const spreadStr = avgSpread != null ? ` (spread: ${avgSpread > 0 ? '+' : ''}${avgSpread.toFixed(1)})` : '';

  return {
    homeWinProb,
    awayWinProb,
    spread: avgSpread,
    bookmakerCount: moneylineProbs.length,
    desc: `${moneylineProbs.length} sportsbooks consensus${spreadStr}`,
  };
}

/** Match API odds to bracket games, returning a map of gameId → odds for the top team */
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

    // Find matching event
    const match = events.find(e =>
      (teamsMatch(e.home_team, homeTeam, homeAbbrev || undefined) &&
       teamsMatch(e.away_team, awayTeam, awayAbbrev || undefined)) ||
      (teamsMatch(e.home_team, awayTeam, awayAbbrev || undefined) &&
       teamsMatch(e.away_team, homeTeam, homeAbbrev || undefined))
    );

    if (!match) continue;

    const consensus = extractConsensusOdds(match);
    if (!consensus) continue;

    // Determine which API team is our "home" team
    const apiHomeIsOurHome = teamsMatch(match.home_team, homeTeam, homeAbbrev || undefined);

    // Get probability for the team that's on top in the bracket (lower seed)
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
