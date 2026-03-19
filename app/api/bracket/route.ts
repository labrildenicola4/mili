import { NextRequest } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getMarchMadnessBracket } from '../../../src/lib/march-madness';
import { buildTournamentProfiles } from '../../../src/lib/tournament-profile';
import { getEloRatings } from '../../../src/lib/analytics';
import { getAggregatedOdds } from '../../../src/lib/odds-aggregator';
import { matchOddsToBracket } from '../../../src/lib/the-odds-api';

let supabase: ReturnType<typeof createClient> | null = null;

function getSupabase() {
  if (supabase) return supabase;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Missing Supabase env vars');
  supabase = createClient(url, key);
  return supabase;
}

// ============================================================
// Mathematical foundations
// ============================================================

function normalCDF(x: number): number {
  const a1 = 0.254829592, a2 = -0.284496736, a3 = 1.421413741;
  const a4 = -1.453152027, a5 = 1.061405429, p = 0.3275911;
  const sign = x < 0 ? -1 : 1;
  x = Math.abs(x) / Math.sqrt(2);
  const t = 1.0 / (1.0 + p * x);
  const y = 1.0 - (((((a5 * t + a4) * t) + a3) * t + a2) * t + a1) * t * Math.exp(-x * x);
  return 0.5 * (1.0 + sign * y);
}

const SCORING_MARGIN_SD = 10.4;

function spreadToProb(spread: number): number {
  return normalCDF(spread / SCORING_MARGIN_SD);
}

const ELO_TO_SPREAD = 1 / 25;

function eloToSpread(eloDiff: number): number {
  return eloDiff * ELO_TO_SPREAD;
}

function logit(p: number): number {
  const clamped = Math.max(0.001, Math.min(0.999, p));
  return Math.log(clamped / (1 - clamped));
}

function invLogit(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

function logOddsPool(sources: { prob: number; weight: number }[]): number {
  if (sources.length === 0) return 0.5;
  const totalWeight = sources.reduce((s, src) => s + src.weight, 0);
  if (totalWeight === 0) return 0.5;
  const combinedLogOdds = sources.reduce((s, src) => s + (src.weight / totalWeight) * logit(src.prob), 0);
  return invLogit(combinedLogOdds);
}

// Historical seed-vs-seed win rates (1985-2025)
const SEED_MATCHUP_HISTORY: Record<string, number> = {
  '1v16': 98.8, '2v15': 93.1, '3v14': 85.6, '4v13': 79.4,
  '5v12': 64.4, '6v11': 61.3, '7v10': 61.3, '8v9': 48.1,
  '1v8': 79.2, '1v9': 92.6, '2v7': 70.7, '2v10': 66.7,
  '3v6': 59.8, '3v11': 63.6, '4v5': 54.9, '4v12': 71.1,
  '1v4': 71.0, '1v5': 78.0, '2v3': 62.7, '2v6': 78.1,
  '1v2': 52.9, '1v3': 64.3,
};

const SEED_TO_ELO: Record<number, number> = {
  1: 1820, 2: 1760, 3: 1710, 4: 1670, 5: 1630, 6: 1600, 7: 1570, 8: 1545,
  9: 1530, 10: 1510, 11: 1490, 12: 1470, 13: 1440, 14: 1410, 15: 1370, 16: 1320,
};

function getHistoricalProb(seedTop: number, seedBottom: number): { prob: number; desc: string } {
  const higher = Math.min(seedTop, seedBottom);
  const lower = Math.max(seedTop, seedBottom);
  const key = `${higher}v${lower}`;
  const rate = SEED_MATCHUP_HISTORY[key];

  if (rate != null) {
    const topWin = seedTop === higher ? rate / 100 : (100 - rate) / 100;
    return { prob: topWin, desc: `${higher} vs ${lower} seeds: ${rate}% for the ${higher}-seed (1985-2025)` };
  }

  const eloTop = SEED_TO_ELO[seedTop] ?? 1500;
  const eloBottom = SEED_TO_ELO[seedBottom] ?? 1500;
  const spread = eloToSpread(eloTop - eloBottom);
  const prob = spreadToProb(spread);
  return { prob, desc: `Seed ${seedTop} vs ${seedBottom}: derived from historical seed strength` };
}

// ============================================================
// Odds types
// ============================================================

export interface OddsSource {
  name: string;   // 'Sportsbook' | 'Market' | 'Elo' | 'History'
  topWin: number; // percentage (0-100)
  desc: string;
  color: string;  // hex color for frontend display
}

export interface GameOdds {
  topWin: number;
  bottomWin: number;
  sources: OddsSource[];
  confidence: 'high' | 'medium' | 'low';
  method: string;
}

// ============================================================
// Weight scheme with explicit fallback logic
// ============================================================

// Colors per source
const SOURCE_COLORS = {
  sportsbook: '#5a8c5a', // green
  market: '#5a8c5a',     // green (same family as sportsbook)
  elo: '#5a7a9c',        // blue
  history: '#c4a35a',    // gold
};

function getWeights(available: { sportsbook: boolean; market: boolean; elo: boolean; history: boolean }) {
  const { sportsbook, market } = available;
  // Weights calibrated to predictive accuracy + source independence.
  // Markets are the best single predictor (Brier ~0.19). Our Elo is basic
  // (no preseason priors, single K-factor) and correlated with History,
  // so both get reduced weight to avoid double-counting the same signal.
  if (sportsbook && market)   return { sportsbook: 0.50, market: 0.20, elo: 0.10, history: 0.20 };
  if (sportsbook && !market)  return { sportsbook: 0.60, market: 0,    elo: 0.15, history: 0.25 };
  if (!sportsbook && market)  return { sportsbook: 0,    market: 0.55, elo: 0.15, history: 0.30 };
  // No market data — History is better calibrated than our basic Elo,
  // but Elo can distinguish within seeds (strong 5-seed vs weak 5-seed).
  return { sportsbook: 0, market: 0, elo: 0.40, history: 0.60 };
}

// ============================================================
// GET handler
// ============================================================

export async function GET(_req: NextRequest) {
  try {
    const sb = getSupabase();

    const [bracket, profiles, eloData] = await Promise.all([
      getMarchMadnessBracket(sb),
      buildTournamentProfiles(sb),
      getEloRatings(sb, 'ncaab'),
    ]);

    // Build Elo lookup map — key by name, abbrev, and first word for fuzzy matching
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const eloMap = new Map<string, any>();
    if (eloData?.topTeams) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const t of eloData.topTeams as any[]) {
        eloMap.set(t.name.toLowerCase(), t);
        if (t.abbrev) eloMap.set(t.abbrev.toLowerCase(), t);
        // Also key by first word (e.g. "duke" from "Duke Blue Devils")
        const first = t.name.toLowerCase().split(' ')[0];
        if (first.length >= 4 && !eloMap.has(first)) eloMap.set(first, t);
      }
    }

    // Lookup helper: tries exact name, abbrev, then first word
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    function findElo(name: string, abbrev?: string | null): any | null {
      const n = name.toLowerCase();
      if (eloMap.has(n)) return eloMap.get(n);
      if (abbrev && eloMap.has(abbrev.toLowerCase())) return eloMap.get(abbrev.toLowerCase());
      const first = n.split(' ')[0];
      if (first.length >= 4 && eloMap.has(first)) return eloMap.get(first);
      return null;
    }

    const oddsMap: Record<string, GameOdds> = {};

    if (bracket?.rounds) {
      const r64Games = bracket.rounds['Round of 64'] || [];

      // Fetch sportsbook odds ONCE (single API call, cached 30 min)
      let sportsbookMap: Map<string, { topWinProb: number; desc: string }>;
      try {
        sportsbookMap = await matchOddsToBracket(r64Games);
      } catch {
        sportsbookMap = new Map();
      }

      const oddsPromises = r64Games.map(async (g: {
        homeTeam: string; awayTeam: string; homeSeed: number | null; awaySeed: number | null;
        homeAbbrev: string | null; awayAbbrev: string | null; gameId: string; date: string;
      }) => {
        const sources: OddsSource[] = [];
        const available = { sportsbook: false, market: false, elo: false, history: false };

        // Determine top/bottom (lower seed number = top)
        const hSeed = g.homeSeed ?? 99, aSeed = g.awaySeed ?? 99;
        const topIsHome = hSeed <= aSeed;
        const topName = topIsHome ? g.homeTeam : g.awayTeam;
        const bottomName = topIsHome ? g.awayTeam : g.homeTeam;
        const topSeed = topIsHome ? g.homeSeed : g.awaySeed;
        const bottomSeed = topIsHome ? g.awaySeed : g.homeSeed;
        const topAbbrev = topIsHome ? g.homeAbbrev : g.awayAbbrev;
        const bottomAbbrev = topIsHome ? g.awayAbbrev : g.homeAbbrev;

        // Collect raw probabilities per source (for pooling after weight determination)
        const rawProbs: Record<string, number> = {};

        // --- Source 1: Historical seed-vs-seed ---
        if (topSeed && bottomSeed) {
          const hist = getHistoricalProb(topSeed, bottomSeed);
          const pct = Math.round(hist.prob * 1000) / 10;
          sources.push({ name: 'History', topWin: pct, desc: hist.desc, color: SOURCE_COLORS.history });
          rawProbs.history = hist.prob;
          available.history = true;
        }

        // --- Source 2: Elo model (neutral site) ---
        const topElo = findElo(topName, topAbbrev);
        const bottomElo = findElo(bottomName, bottomAbbrev);
        if (topElo && bottomElo) {
          const eloDiff = topElo.elo - bottomElo.elo;
          const spread = eloToSpread(eloDiff);
          const prob = spreadToProb(spread);
          const pct = Math.round(prob * 1000) / 10;
          sources.push({
            name: 'Elo',
            topWin: pct,
            desc: `${topElo.elo.toFixed(0)} vs ${bottomElo.elo.toFixed(0)} (spread: ${spread > 0 ? '+' : ''}${spread.toFixed(1)})`,
            color: SOURCE_COLORS.elo,
          });
          rawProbs.elo = prob;
          available.elo = true;
        }

        // --- Source 3: Polymarket ---
        try {
          const agg = await getAggregatedOdds(
            sb, 'ncaab', g.homeTeam, g.awayTeam, g.date,
            g.homeAbbrev || undefined, g.awayAbbrev || undefined, true,
          );
          const polySrc = agg.sources.find(s => s.name === 'Polymarket');
          if (polySrc) {
            const topWinRaw = topIsHome ? polySrc.homeWin : polySrc.awayWin;
            sources.push({
              name: 'Market',
              topWin: Math.round(topWinRaw * 10) / 10,
              desc: 'Polymarket prediction price (devigged)',
              color: SOURCE_COLORS.market,
            });
            rawProbs.market = topWinRaw / 100;
            available.market = true;
          }
        } catch { /* Polymarket unavailable */ }

        // --- Source 4: Sportsbook (The Odds API) ---
        const sbOdds = sportsbookMap.get(g.gameId);
        if (sbOdds) {
          sources.push({
            name: 'Sportsbook',
            topWin: Math.round(sbOdds.topWinProb * 1000) / 10,
            desc: sbOdds.desc,
            color: SOURCE_COLORS.sportsbook,
          });
          rawProbs.sportsbook = sbOdds.topWinProb;
          available.sportsbook = true;
        }

        // --- Combine using log-odds pooling with context-aware weights ---
        const weights = getWeights(available);
        const poolInputs: { prob: number; weight: number }[] = [];

        if (available.sportsbook && weights.sportsbook > 0) poolInputs.push({ prob: rawProbs.sportsbook, weight: weights.sportsbook });
        if (available.market && weights.market > 0) poolInputs.push({ prob: rawProbs.market, weight: weights.market });
        if (available.elo && weights.elo > 0) poolInputs.push({ prob: rawProbs.elo, weight: weights.elo });
        if (available.history && weights.history > 0) poolInputs.push({ prob: rawProbs.history, weight: weights.history });

        let topWinProb: number;
        let method: string;

        if (poolInputs.length === 0) {
          topWinProb = 0.5;
          method = 'No data';
        } else if (poolInputs.length === 1) {
          topWinProb = poolInputs[0].prob;
          method = `Single source: ${sources[0].name}`;
        } else {
          topWinProb = logOddsPool(poolInputs);
          const tw = poolInputs.reduce((s, i) => s + i.weight, 0);
          const parts = sources.map((s, i) => `${s.name} ${Math.round((poolInputs[i]?.weight ?? 0) / tw * 100)}%`);
          method = `Log-odds pool: ${parts.join(' · ')}`;
        }

        const topWin = Math.round(topWinProb * 1000) / 10;

        oddsMap[g.gameId] = {
          topWin,
          bottomWin: Math.round((100 - topWin) * 10) / 10,
          sources,
          confidence: sources.length >= 3 ? 'high' : sources.length === 2 ? 'medium' : 'low',
          method,
        };
      });

      await Promise.all(oddsPromises);
    }

    return Response.json({ bracket, profiles, odds: oddsMap });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Unknown error';
    return Response.json({ error: msg }, { status: 500 });
  }
}
