// Odds Engine — model vs. market comparison, value detection, multi-book analysis
// Combines Mili's internal model probabilities with sportsbook odds to find edges
// All output is analytical — never betting advice

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SupabaseClient = any;

import {
  fetchSportOdds, extractConsensusOdds, americanToProb, toOddsSport,
  type OddsSport, type OddsApiEvent, type SportsbookOdds,
} from './the-odds-api';
import { getEloRatings, eloTeamList } from './analytics';
import {
  expectedValue, kellyCriterion, americanToDecimal, removeVig,
  type EVResult, type KellyResult,
} from './math';

// ============================================================
// Types
// ============================================================

export interface BookmakerLine {
  book: string;
  homeOdds: number;      // American odds
  awayOdds: number;
  homeImplied: number;   // Implied probability (with vig)
  awayImplied: number;
  vig: number;           // Overround percentage
  spread?: number;
  total?: number;
}

export interface MarketAnalysis {
  homeTeam: string;
  awayTeam: string;
  commenceTime: string;
  bookCount: number;
  consensus: {
    homeWinProb: number;
    awayWinProb: number;
    drawProb: number | null;
    spread: number | null;
    total: number | null;
  };
  bestLines: {
    bestHome: { book: string; odds: number; implied: number } | null;
    bestAway: { book: string; odds: number; implied: number } | null;
  };
  vigAnalysis: {
    averageVig: number;
    lowestVig: { book: string; vig: number } | null;
    highestVig: { book: string; vig: number } | null;
  };
  books: BookmakerLine[];
}

export interface ModelVsMarket {
  gameId: string;
  gameDate: string;
  homeTeam: string;
  awayTeam: string;
  model: {
    homeWinProb: number;
    awayWinProb: number;
    source: string;
    eloHome?: number;
    eloAway?: number;
  };
  market: {
    homeWinProb: number;
    awayWinProb: number;
    bookCount: number;
    spread: number | null;
    total: number | null;
  };
  bestLine: {
    home: { book: string; odds: number } | null;
    away: { book: string; odds: number } | null;
  };
  comparison: {
    homeEdge: number;       // model - market (positive = model thinks home is undervalued)
    awayEdge: number;
    agreement: 'strong' | 'moderate' | 'disagree'; // How much model and market agree
    favoriteAgree: boolean; // Do model and market agree on who's favored?
  };
  homeEV: EVResult | null;
  awayEV: EVResult | null;
  homeKelly: KellyResult | null;
  awayKelly: KellyResult | null;
  valueSide: 'home' | 'away' | 'none';
  valueMagnitude: 'strong' | 'moderate' | 'marginal' | 'none';
}

// ============================================================
// Market Analysis — detailed breakdown of all bookmaker lines
// ============================================================

/**
 * Analyze all bookmaker lines for a single event
 * Returns per-book breakdown with vig, best lines, and consensus
 */
function analyzeEvent(event: OddsApiEvent, sportKey?: string): MarketAnalysis | null {
  const books: BookmakerLine[] = [];
  const vigs: { book: string; vig: number }[] = [];

  for (const bk of event.bookmakers) {
    const h2h = bk.markets.find(m => m.key === 'h2h');
    if (!h2h) continue;

    const homeOutcome = h2h.outcomes.find(o => o.name === event.home_team);
    const awayOutcome = h2h.outcomes.find(o => o.name === event.away_team);
    if (!homeOutcome || !awayOutcome) continue;

    const homeImpl = americanToProb(homeOutcome.price);
    const awayImpl = americanToProb(awayOutcome.price);
    const vig = Math.round((homeImpl + awayImpl - 1) * 10000) / 100;

    const spreadMkt = bk.markets.find(m => m.key === 'spreads');
    const totalMkt = bk.markets.find(m => m.key === 'totals');
    const homeSpread = spreadMkt?.outcomes.find(o => o.name === event.home_team)?.point;
    const totalLine = totalMkt?.outcomes.find(o => o.name === 'Over')?.point;

    books.push({
      book: bk.title,
      homeOdds: homeOutcome.price,
      awayOdds: awayOutcome.price,
      homeImplied: Math.round(homeImpl * 10000) / 100,
      awayImplied: Math.round(awayImpl * 10000) / 100,
      vig,
      spread: homeSpread ?? undefined,
      total: totalLine ?? undefined,
    });

    vigs.push({ book: bk.title, vig });
  }

  if (books.length === 0) return null;

  // Get consensus from existing extraction
  const consensus = extractConsensusOdds(event, sportKey);
  if (!consensus) return null;

  // Sort vigs
  vigs.sort((a, b) => a.vig - b.vig);

  // Find best lines (highest American odds = best price for bettor)
  const bestHome = books.reduce((best, b) =>
    !best || b.homeOdds > best.homeOdds ? b : best, null as BookmakerLine | null);
  const bestAway = books.reduce((best, b) =>
    !best || b.awayOdds > best.awayOdds ? b : best, null as BookmakerLine | null);

  return {
    homeTeam: event.home_team,
    awayTeam: event.away_team,
    commenceTime: event.commence_time,
    bookCount: books.length,
    consensus: {
      homeWinProb: Math.round(consensus.homeWinProb * 1000) / 10,
      awayWinProb: Math.round(consensus.awayWinProb * 1000) / 10,
      drawProb: consensus.drawProb ? Math.round(consensus.drawProb * 1000) / 10 : null,
      spread: consensus.spread,
      total: consensus.total,
    },
    bestLines: {
      bestHome: bestHome ? {
        book: bestHome.book,
        odds: bestHome.homeOdds,
        implied: bestHome.homeImplied,
      } : null,
      bestAway: bestAway ? {
        book: bestAway.book,
        odds: bestAway.awayOdds,
        implied: bestAway.awayImplied,
      } : null,
    },
    vigAnalysis: {
      averageVig: Math.round(vigs.reduce((s, v) => s + v.vig, 0) / vigs.length * 100) / 100,
      lowestVig: vigs[0] || null,
      highestVig: vigs[vigs.length - 1] || null,
    },
    books: books.sort((a, b) => a.vig - b.vig), // Sort by vig (sharpest first)
  };
}

// ============================================================
// Model vs. Market — compare Mili's model to sportsbook odds
// ============================================================

/**
 * Compare model probability to market odds for a single game
 * Returns edge analysis, EV, and Kelly for both sides
 */
function compareModelToMarket(
  modelHomeProb: number,
  modelAwayProb: number,
  market: MarketAnalysis,
  gameId: string,
  modelSource: string,
  eloHome?: number,
  eloAway?: number,
): ModelVsMarket {
  const marketHomeProb = market.consensus.homeWinProb / 100;
  const marketAwayProb = market.consensus.awayWinProb / 100;

  const homeEdge = modelHomeProb - marketHomeProb;
  const awayEdge = modelAwayProb - marketAwayProb;

  // Agreement classification
  const maxEdge = Math.max(Math.abs(homeEdge), Math.abs(awayEdge));
  const agreement = maxEdge < 0.03 ? 'strong' : maxEdge < 0.08 ? 'moderate' : 'disagree';
  const favoriteAgree = (modelHomeProb > 0.5) === (marketHomeProb > 0.5);

  // Calculate EV and Kelly using best available odds
  let homeEV: EVResult | null = null;
  let awayEV: EVResult | null = null;
  let homeKelly: KellyResult | null = null;
  let awayKelly: KellyResult | null = null;

  if (market.bestLines.bestHome) {
    const decOdds = americanToDecimal(market.bestLines.bestHome.odds);
    homeEV = expectedValue(modelHomeProb, decOdds);
    homeKelly = kellyCriterion(modelHomeProb, decOdds);
  }
  if (market.bestLines.bestAway) {
    const decOdds = americanToDecimal(market.bestLines.bestAway.odds);
    awayEV = expectedValue(modelAwayProb, decOdds);
    awayKelly = kellyCriterion(modelAwayProb, decOdds);
  }

  // Determine value side
  const homeHasValue = homeEV && homeEV.isPositiveEV && homeEdge > 0.02;
  const awayHasValue = awayEV && awayEV.isPositiveEV && awayEdge > 0.02;

  let valueSide: 'home' | 'away' | 'none' = 'none';
  let valueMagnitude: 'strong' | 'moderate' | 'marginal' | 'none' = 'none';

  if (homeHasValue && awayHasValue) {
    valueSide = (homeEV!.ev > awayEV!.ev) ? 'home' : 'away';
  } else if (homeHasValue) {
    valueSide = 'home';
  } else if (awayHasValue) {
    valueSide = 'away';
  }

  if (valueSide !== 'none') {
    const ev = valueSide === 'home' ? homeEV!.ev : awayEV!.ev;
    valueMagnitude = ev >= 0.08 ? 'strong' : ev >= 0.03 ? 'moderate' : 'marginal';
  }

  return {
    gameId,
    gameDate: market.commenceTime.slice(0, 10),
    homeTeam: market.homeTeam,
    awayTeam: market.awayTeam,
    model: {
      homeWinProb: Math.round(modelHomeProb * 1000) / 10,
      awayWinProb: Math.round(modelAwayProb * 1000) / 10,
      source: modelSource,
      eloHome,
      eloAway,
    },
    bestLine: {
      home: market.bestLines.bestHome ? {
        book: market.bestLines.bestHome.book,
        odds: market.bestLines.bestHome.odds,
      } : null,
      away: market.bestLines.bestAway ? {
        book: market.bestLines.bestAway.book,
        odds: market.bestLines.bestAway.odds,
      } : null,
    },
    market: {
      homeWinProb: market.consensus.homeWinProb,
      awayWinProb: market.consensus.awayWinProb,
      bookCount: market.bookCount,
      spread: market.consensus.spread,
      total: market.consensus.total,
    },
    comparison: {
      homeEdge: Math.round(homeEdge * 1000) / 10,
      awayEdge: Math.round(awayEdge * 1000) / 10,
      agreement,
      favoriteAgree,
    },
    homeEV,
    awayEV,
    homeKelly,
    awayKelly,
    valueSide,
    valueMagnitude,
  };
}

// ============================================================
// Public API
// ============================================================

/**
 * Get detailed market analysis for all games in a sport
 * Returns per-book breakdown, best lines, vig analysis
 */
export async function getMarketOdds(
  sport: string,
): Promise<{ sport: string; games: MarketAnalysis[]; budgetNote: string } | { error: string }> {
  const oddsSport = toOddsSport(sport);
  if (!oddsSport) return { error: `Unsupported sport for odds: ${sport}` };

  const events = await fetchSportOdds(oddsSport);
  if (!events) return { error: `No odds available for ${sport}. API key may be missing or budget exhausted.` };

  const games: MarketAnalysis[] = [];
  for (const event of events) {
    const analysis = analyzeEvent(event);
    if (analysis) games.push(analysis);
  }

  // Sort by tip time
  games.sort((a, b) => new Date(a.commenceTime).getTime() - new Date(b.commenceTime).getTime());

  return {
    sport,
    games,
    budgetNote: `Analyzed ${games.length} games from ${games[0]?.bookCount || 0} books.`,
  };
}

/**
 * Compare Mili's model to market odds for all games in a sport
 * Uses Elo as the model source, compares to sportsbook consensus
 */
export async function getModelVsMarket(
  supabase: SupabaseClient,
  sport: string,
): Promise<{
  sport: string;
  comparisons: ModelVsMarket[];
  summary: { totalGames: number; valueFound: number; strongValue: number };
} | { error: string }> {
  const oddsSport = toOddsSport(sport);
  if (!oddsSport) return { error: `Unsupported sport for odds: ${sport}` };

  // Fetch odds and Elo in parallel
  const [events, eloData] = await Promise.all([
    fetchSportOdds(oddsSport),
    getEloRatings(supabase, sport),
  ]);

  if (!events) return { error: `No odds available for ${sport}.` };
  if (eloData.error) return { error: `Elo data unavailable: ${eloData.error}` };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const allTeams = eloTeamList(eloData);

  const ELO_HOME_ADVANTAGE: Record<string, number> = {
    nba: 65, nfl: 50, mlb: 30, ncaab: 65, cfb: 75, nhl: 40,
  };
  const homeAdv = ELO_HOME_ADVANTAGE[sport] || 50;

  const comparisons: ModelVsMarket[] = [];

  for (const event of events) {
    const market = analyzeEvent(event);
    if (!market) continue;

    // Find teams in Elo
    const homeElo = allTeams.find((t: { name: string }) =>
      t.name.toLowerCase().includes(event.home_team.toLowerCase().split(' ')[0]));
    const awayElo = allTeams.find((t: { name: string }) =>
      t.name.toLowerCase().includes(event.away_team.toLowerCase().split(' ')[0]));

    if (!homeElo || !awayElo) continue;

    // Elo-based model probability
    const expected = 1 / (1 + Math.pow(10, (awayElo.elo - (homeElo.elo + homeAdv)) / 400));

    const comparison = compareModelToMarket(
      expected,
      1 - expected,
      market,
      event.id,
      `Elo Model (${homeElo.elo} vs ${awayElo.elo})`,
      homeElo.elo,
      awayElo.elo,
    );

    comparisons.push(comparison);
  }

  // Sort by absolute edge (biggest discrepancies first)
  comparisons.sort((a, b) => {
    const aEdge = Math.max(Math.abs(a.comparison.homeEdge), Math.abs(a.comparison.awayEdge));
    const bEdge = Math.max(Math.abs(b.comparison.homeEdge), Math.abs(b.comparison.awayEdge));
    return bEdge - aEdge;
  });

  return {
    sport,
    comparisons,
    summary: {
      totalGames: comparisons.length,
      valueFound: comparisons.filter(c => c.valueSide !== 'none').length,
      strongValue: comparisons.filter(c => c.valueMagnitude === 'strong').length,
    },
  };
}

/**
 * Scan for value opportunities across a sport's slate
 * Only returns games where the model finds meaningful edge (EV > 3%)
 */
export async function scanForValue(
  supabase: SupabaseClient,
  sport: string,
): Promise<{
  sport: string;
  opportunities: ModelVsMarket[];
  totalGamesScanned: number;
  disclaimer: string;
} | { error: string }> {
  const result = await getModelVsMarket(supabase, sport);
  if ('error' in result) return result;

  const opportunities = result.comparisons.filter(c =>
    c.valueSide !== 'none' && c.valueMagnitude !== 'none',
  );

  return {
    sport,
    opportunities,
    totalGamesScanned: result.summary.totalGames,
    disclaimer: 'This is statistical analysis, not betting advice. Model probabilities are estimates with uncertainty. Past performance does not guarantee future results.',
  };
}
