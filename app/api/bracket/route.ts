import { NextRequest } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getMarchMadnessBracket } from '../../../src/lib/march-madness';
import { buildTournamentProfiles } from '../../../src/lib/tournament-profile';
import { getEloRatings } from '../../../src/lib/analytics';
import { getAggregatedOdds } from '../../../src/lib/odds-aggregator';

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

// Standard normal CDF (Phi) — Abramowitz & Stegun approximation
// Used by KenPom and FiveThirtyEight for spread → probability
function normalCDF(x: number): number {
  const a1 = 0.254829592, a2 = -0.284496736, a3 = 1.421413741;
  const a4 = -1.453152027, a5 = 1.061405429, p = 0.3275911;
  const sign = x < 0 ? -1 : 1;
  x = Math.abs(x) / Math.sqrt(2);
  const t = 1.0 / (1.0 + p * x);
  const y = 1.0 - (((((a5 * t + a4) * t) + a3) * t + a2) * t + a1) * t * Math.exp(-x * x);
  return 0.5 * (1.0 + sign * y);
}

// College basketball scoring margin standard deviation: 10.4 points
// Source: FiveThirtyEight (10.36), empirical studies (~10.4), KenPom (~11)
// We use 10.4 as the consensus value
const SCORING_MARGIN_SD = 10.4;

// Convert point spread to win probability using normal CDF
// P(favorite wins) = Phi(spread / sigma)
// Source: KenPom methodology, FiveThirtyEight SBCB model
function spreadToProb(spread: number): number {
  return normalCDF(spread / SCORING_MARGIN_SD);
}

// Convert Elo difference to equivalent point spread
// In FiveThirtyEight's model: 400 Elo points ≈ 10:1 odds
// Empirically, ~25 Elo points ≈ 1 point of spread in college basketball
const ELO_TO_SPREAD = 1 / 25;

function eloToSpread(eloDiff: number): number {
  return eloDiff * ELO_TO_SPREAD;
}

// Logarithmic opinion pooling (geometric mean of odds)
// The mathematically correct way to combine probability estimates
// Source: Genest 1984, Satopaa et al. 2014
// logit(P_combined) = Σ(w_i * logit(P_i))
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

// Historical seed-vs-seed win rates (higher seed wins %)
// Source: NCAA.com, BracketOdds.cs.illinois.edu, 1985-2025 data
const SEED_MATCHUP_HISTORY: Record<string, number> = {
  // Round of 64
  '1v16': 98.8, '2v15': 93.1, '3v14': 85.6, '4v13': 79.4,
  '5v12': 64.4, '6v11': 61.3, '7v10': 61.3, '8v9': 48.1,
  // Round of 32 (selected)
  '1v8': 79.2, '1v9': 92.6, '2v7': 70.7, '2v10': 66.7,
  '3v6': 59.8, '3v11': 63.6, '4v5': 54.9, '4v12': 71.1,
  // Sweet 16 (selected)
  '1v4': 71.0, '1v5': 78.0, '2v3': 62.7, '2v6': 78.1,
  // Elite 8 (selected)
  '1v2': 52.9, '1v3': 64.3,
};

// For non-standard matchups, convert seed to approximate Elo equivalent
// and use the spread-to-probability formula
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
    return {
      prob: topWin,
      desc: `${higher} vs ${lower} seeds: ${rate}% for the ${higher}-seed (1985-2025, ${key})`,
    };
  }

  // Non-standard matchup — derive from seed-based Elo equivalents
  const eloTop = SEED_TO_ELO[seedTop] ?? 1500;
  const eloBottom = SEED_TO_ELO[seedBottom] ?? 1500;
  const spread = eloToSpread(eloTop - eloBottom);
  const prob = spreadToProb(spread);
  return {
    prob,
    desc: `Seed ${seedTop} vs ${seedBottom}: derived from historical seed strength`,
  };
}

// ============================================================
// Odds computation
// ============================================================

export interface OddsSource {
  name: string;   // 'History' | 'Elo' | 'Market'
  topWin: number; // percentage (0-100)
  desc: string;
}

export interface GameOdds {
  topWin: number;
  bottomWin: number;
  sources: OddsSource[];
  confidence: 'high' | 'medium' | 'low';
  method: string; // explanation of how odds were combined
}

// Source weights for log-odds pooling
// Market gets highest weight — real money is the best predictor (Spann & Skiera 2009)
// When market unavailable, Elo and History share the weight
const WEIGHTS = {
  market: 0.55,   // Polymarket prediction market prices
  elo: 0.25,      // Our Elo model (neutral site)
  history: 0.20,  // 40 years of seed-vs-seed data
};

export async function GET(_req: NextRequest) {
  try {
    const sb = getSupabase();

    const [bracket, profiles, eloData] = await Promise.all([
      getMarchMadnessBracket(sb),
      buildTournamentProfiles(sb),
      getEloRatings(sb, 'ncaab'),
    ]);

    // Build Elo lookup map
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const eloMap = new Map<string, any>();
    if (eloData?.topTeams) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const t of eloData.topTeams as any[]) {
        eloMap.set(t.name.toLowerCase(), t);
      }
    }

    // Compute odds per R64 game
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const oddsMap: Record<string, GameOdds> = {};

    if (bracket?.rounds) {
      const r64Games = bracket.rounds['Round of 64'] || [];

      const oddsPromises = r64Games.map(async (g: {
        homeTeam: string; awayTeam: string; homeSeed: number | null; awaySeed: number | null;
        homeAbbrev: string | null; awayAbbrev: string | null; gameId: string; date: string;
      }) => {
        const sources: OddsSource[] = [];
        const poolInputs: { prob: number; weight: number }[] = [];

        // Determine top/bottom (lower seed number = higher seed = top)
        const hSeed = g.homeSeed ?? 99, aSeed = g.awaySeed ?? 99;
        const topIsHome = hSeed <= aSeed;
        const topName = topIsHome ? g.homeTeam : g.awayTeam;
        const bottomName = topIsHome ? g.awayTeam : g.homeTeam;
        const topSeed = topIsHome ? g.homeSeed : g.awaySeed;
        const bottomSeed = topIsHome ? g.awaySeed : g.homeSeed;

        // --- Source 1: Historical seed-vs-seed (always available) ---
        if (topSeed && bottomSeed) {
          const hist = getHistoricalProb(topSeed, bottomSeed);
          const pct = Math.round(hist.prob * 1000) / 10;
          sources.push({ name: 'History', topWin: pct, desc: hist.desc });
          poolInputs.push({ prob: hist.prob, weight: WEIGHTS.history });
        }

        // --- Source 2: Elo model (neutral site for tournament) ---
        const topElo = eloMap.get(topName.toLowerCase());
        const bottomElo = eloMap.get(bottomName.toLowerCase());
        if (topElo && bottomElo) {
          const eloDiff = topElo.elo - bottomElo.elo;
          const spread = eloToSpread(eloDiff);
          const prob = spreadToProb(spread);
          const pct = Math.round(prob * 1000) / 10;
          sources.push({
            name: 'Elo',
            topWin: pct,
            desc: `${topElo.elo.toFixed(0)} vs ${bottomElo.elo.toFixed(0)} (spread: ${spread > 0 ? '+' : ''}${spread.toFixed(1)}, neutral site, SD=10.4)`,
          });
          poolInputs.push({ prob, weight: WEIGHTS.elo });
        }

        // --- Source 3: Polymarket (real money market) ---
        try {
          const agg = await getAggregatedOdds(
            sb, 'ncaab',
            g.homeTeam, g.awayTeam, g.date,
            g.homeAbbrev || undefined, g.awayAbbrev || undefined,
            true, // neutral site
          );
          const polySrc = agg.sources.find(s => s.name === 'Polymarket');
          if (polySrc) {
            const topWinRaw = topIsHome ? polySrc.homeWin : polySrc.awayWin;
            const topWin = Math.round(topWinRaw * 10) / 10;
            sources.push({
              name: 'Market',
              topWin,
              desc: 'Polymarket prediction price (devigged)',
            });
            poolInputs.push({ prob: topWinRaw / 100, weight: WEIGHTS.market });
          }
        } catch { /* skip market odds if unavailable */ }

        // --- Combine using logarithmic opinion pooling ---
        let topWinProb: number;
        let method: string;

        if (poolInputs.length === 0) {
          topWinProb = 0.5;
          method = 'No data — defaulting to 50/50';
        } else if (poolInputs.length === 1) {
          topWinProb = poolInputs[0].prob;
          method = `Single source: ${sources[0].name}`;
        } else {
          // Renormalize weights for available sources
          topWinProb = logOddsPool(poolInputs);
          const srcNames = sources.map(s => `${s.name} (${(poolInputs[sources.indexOf(s)]?.weight ?? 0) * 100 / poolInputs.reduce((a, b) => a + b.weight, 0)}%)`);
          method = `Log-odds pooling: ${srcNames.join(', ')}`;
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
