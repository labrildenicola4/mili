// Tiered Odds Aggregator
// Combines multiple odds sources: Elo (always available) → Polymarket → implied line
// Ensures every game has at least an Elo-based probability estimate

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SupabaseClient = any;

import { getEloRatings } from './analytics';
import { checkGlobalBudget } from './security';
import { oddsCache, buildOddsCacheKey } from './cache';

const SPORT_TYPE_MAP: Record<string, string> = {
  nba: 'basketball_nba',
  nfl: 'football_nfl',
  mlb: 'baseball',
  ncaab: 'basketball',
  cfb: 'football_college',
  nhl: 'hockey_nhl',
};

const ELO_HOME_ADVANTAGE: Record<string, number> = {
  basketball_nba: 65,
  football_nfl: 50,
  baseball: 30,
  basketball: 65,
  football_college: 75,
  hockey_nhl: 40,
};

export interface AggregatedOdds {
  homeTeam: string;
  awayTeam: string;
  gameDate: string;
  sources: OddsSource[];
  consensus: {
    homeWin: number;
    awayWin: number;
    draw: number | null;
  };
  confidence: 'high' | 'medium' | 'low';
  edgeAnalysis: string | null;
}

interface OddsSource {
  name: string;
  homeWin: number;
  awayWin: number;
  draw: number | null;
  weight: number;
}

/**
 * Get tiered odds for a single game.
 * Always returns at least Elo-based odds, enriched with Polymarket when available.
 */
export async function getAggregatedOdds(
  supabase: SupabaseClient,
  sport: string,
  homeTeam: string,
  awayTeam: string,
  gameDate: string,
  homeAbbrev?: string,
  awayAbbrev?: string,
  neutralSite?: boolean,
): Promise<AggregatedOdds> {
  const sportType = SPORT_TYPE_MAP[sport];
  const sources: OddsSource[] = [];

  // --- Source 1: Elo (always available, weight 0.5) ---
  try {
    const eloData = await getEloRatings(supabase, sport);
    if (eloData.topTeams) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const allTeams = eloData.topTeams as any[];
      const home = allTeams.find((t: { name: string }) =>
        t.name.toLowerCase().includes(homeTeam.toLowerCase()));
      const away = allTeams.find((t: { name: string }) =>
        t.name.toLowerCase().includes(awayTeam.toLowerCase()));

      if (home && away) {
        const homeAdv = neutralSite ? 0 : (ELO_HOME_ADVANTAGE[sportType || ''] || 50);
        const expected = 1 / (1 + Math.pow(10, (away.elo - (home.elo + homeAdv)) / 400));
        sources.push({
          name: 'Elo Model',
          homeWin: Math.round(expected * 1000) / 10,
          awayWin: Math.round((1 - expected) * 1000) / 10,
          draw: null,
          weight: 0.5,
        });
      }
    }
  } catch { /* Elo failed — continue */ }

  // --- Source 2: Polymarket (if budget allows, weight 0.5) ---
  const cacheKey = buildOddsCacheKey(sport, homeTeam, awayTeam, gameDate);
  const cached = oddsCache.get(cacheKey);
  if (cached) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const c = cached as any;
    sources.push({
      name: 'Polymarket',
      homeWin: c.homeWin,
      awayWin: c.awayWin,
      draw: c.draw ?? null,
      weight: 0.5,
    });
  } else if (checkGlobalBudget('polymarket') && homeAbbrev && awayAbbrev) {
    try {
      // Dynamic import to avoid circular dependency
      const GAMMA_API = 'https://gamma-api.polymarket.com';
      const prefix: Record<string, string> = { nba: 'nba', ncaab: 'cbb', nfl: 'nfl', mlb: 'mlb', cfb: 'cfb' };
      const slug = `${prefix[sport]}-${awayAbbrev.toLowerCase()}-${homeAbbrev.toLowerCase()}-${new Date(gameDate).toISOString().split('T')[0]}`;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(`${GAMMA_API}/events?slug=${slug}`, {
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (res.ok) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const events: any[] = await res.json();
        if (events.length && events[0].markets?.length) {
          const market = events[0].markets[0];
          const outcomes: string[] = JSON.parse(market.outcomes || '[]');
          const prices: string[] = JSON.parse(market.outcomePrices || '[]');
          if (outcomes.length === 2) {
            const p0 = parseFloat(prices[0]) || 0;
            const p1 = parseFloat(prices[1]) || 0;
            const total = p0 + p1;
            if (total > 0.3) {
              const homeWin = Math.round((p1 / total) * 1000) / 10;
              const awayWin = Math.round((p0 / total) * 1000) / 10;
              sources.push({
                name: 'Polymarket',
                homeWin,
                awayWin,
                draw: null,
                weight: 0.5,
              });
              oddsCache.set(cacheKey, { homeWin, awayWin, draw: null, source: 'polymarket' });
            }
          }
        }
      }
    } catch { /* Polymarket failed — Elo is the fallback */ }
  }

  // --- Build consensus ---
  const totalWeight = sources.reduce((s, src) => s + src.weight, 0);
  let consensusHome = 55; // Default home advantage
  let consensusAway = 45;
  let consensusDraw: number | null = null;

  if (totalWeight > 0) {
    consensusHome = Math.round(sources.reduce((s, src) => s + src.homeWin * src.weight, 0) / totalWeight * 10) / 10;
    consensusAway = Math.round(sources.reduce((s, src) => s + src.awayWin * src.weight, 0) / totalWeight * 10) / 10;
    const drawSources = sources.filter(s => s.draw !== null);
    if (drawSources.length) {
      const drawWeight = drawSources.reduce((s, src) => s + src.weight, 0);
      consensusDraw = Math.round(drawSources.reduce((s, src) => s + (src.draw || 0) * src.weight, 0) / drawWeight * 10) / 10;
    }
  }

  // --- Confidence level ---
  const confidence: 'high' | 'medium' | 'low' = sources.length >= 2 ? 'high' : sources.length === 1 ? 'medium' : 'low';

  // --- Edge analysis (compare sources for discrepancies) ---
  let edgeAnalysis: string | null = null;
  if (sources.length >= 2) {
    const eloSource = sources.find(s => s.name === 'Elo Model');
    const polySource = sources.find(s => s.name === 'Polymarket');
    if (eloSource && polySource) {
      const diff = Math.abs(eloSource.homeWin - polySource.homeWin);
      if (diff >= 10) {
        const eloFav = eloSource.homeWin > 50 ? homeTeam : awayTeam;
        const polyFav = polySource.homeWin > 50 ? homeTeam : awayTeam;
        if (eloFav !== polyFav) {
          edgeAnalysis = `Sources disagree: Elo favors ${eloFav} while Polymarket favors ${polyFav}. ${diff.toFixed(1)}% spread suggests potential value.`;
        } else {
          edgeAnalysis = `Both sources favor ${eloFav} but differ by ${diff.toFixed(1)}%. ${eloSource.homeWin > polySource.homeWin ? 'Elo is more bullish on ' + homeTeam : 'Market is more bullish on ' + homeTeam}.`;
        }
      }
    }
  }

  return {
    homeTeam,
    awayTeam,
    gameDate,
    sources,
    consensus: { homeWin: consensusHome, awayWin: consensusAway, draw: consensusDraw },
    confidence,
    edgeAnalysis,
  };
}

/**
 * Get aggregated odds for all games on a date.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function getAggregatedOddsForDay(supabase: SupabaseClient, sport: string, date?: string): Promise<any> {
  const sportType = SPORT_TYPE_MAP[sport];
  if (!sportType) return { error: `Unknown sport: ${sport}` };

  const gameDate = date || new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

  const { data: games, error } = await supabase
    .from('espn_games_cache')
    .select('*')
    .eq('sport_type', sportType)
    .eq('game_date', gameDate)
    .order('kickoff', { ascending: true });

  if (error) return { error: error.message };
  if (!games?.length) return { message: `No ${sport.toUpperCase()} games scheduled for ${gameDate}.` };

  // Limit to 10 games to control costs
  const gamesToProcess = games.slice(0, 10);

  const results = await Promise.all(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    gamesToProcess.map((game: any) =>
      getAggregatedOdds(
        supabase, sport,
        game.home_team_name, game.away_team_name, gameDate,
        game.home_team_abbrev, game.away_team_abbrev,
        game.neutral_site,
      ),
    ),
  );

  return {
    sport,
    date: gameDate,
    totalGames: games.length,
    analyzed: results.length,
    games: results,
    highConfidence: results.filter(r => r.confidence === 'high').length,
    edgesFound: results.filter(r => r.edgeAnalysis).length,
  };
}
