// Convince Me Mode — Moneyball Edition
// "Convince me [team] will/won't win" — builds a structured argument
// Uses Elo, trends, splits, model probability, player impact, and market data

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SupabaseClient = any;

import { getEloRatings, eloTeamList, getSituationalSplits, detectTrends } from './analytics';
import { predictGame } from './model';
import { getPlayerImpact } from './player-impact';

const SPORT_TYPE_MAP: Record<string, string> = {
  nba: 'basketball_nba',
  nfl: 'football_nfl',
  mlb: 'baseball',
  ncaab: 'basketball',
  cfb: 'football_college',
  nhl: 'hockey_nhl',
};

interface Argument {
  point: string;
  strength: 'strong' | 'moderate' | 'weak';
  source: string;
}

interface ConvinceMeResult {
  team: string;
  sport: string;
  position: 'will win' | 'will not win';
  arguments: Argument[];
  counterArguments: Argument[];
  overallStrength: 'compelling' | 'reasonable' | 'shaky';
  summary: string;
  // Moneyball additions
  modelProbability?: number;         // Ensemble model win probability
  marketDisagreement?: string;       // Model vs market edge description
  injuryImpact?: string;            // Player absence summary
}

/**
 * Build a structured argument for or against a team winning.
 * Enhanced with Moneyball data: model probability, player impact, market edges.
 */
export async function convinceMe(
  supabase: SupabaseClient,
  sport: string,
  teamName: string,
  willWin: boolean,
  opponent?: string,
): Promise<ConvinceMeResult | { error: string }> {
  const sportType = SPORT_TYPE_MAP[sport];
  if (!sportType) return { error: `Unknown sport: ${sport}` };

  const position = willWin ? 'will win' : 'will not win';
  const args: Argument[] = [];
  const counterArgs: Argument[] = [];

  // Gather all data in parallel — including Moneyball sources
  const [eloData, splitsData, trendsData, prediction, teamImpact, oppImpact] = await Promise.all([
    getEloRatings(supabase, sport),
    getSituationalSplits(supabase, sport, teamName),
    detectTrends(supabase, sport, teamName),
    opponent ? predictGame(supabase, sport, teamName, opponent).catch(() => null) : null,
    getPlayerImpact(supabase, sport, teamName).catch(() => null),
    opponent ? getPlayerImpact(supabase, sport, opponent).catch(() => null) : null,
  ]);

  // Track Moneyball metadata
  let modelProbability: number | undefined;
  let marketDisagreement: string | undefined;
  let injuryImpact: string | undefined;

  // --- Model probability arguments (Moneyball core) ---
  if (prediction && !('error' in prediction)) {
    // Determine if teamName is home or away in the prediction
    const isHome = prediction.homeTeam.toLowerCase().includes(teamName.toLowerCase());
    const teamProb = isHome ? prediction.model.homeWinProb : prediction.model.awayWinProb;
    modelProbability = teamProb;

    if (willWin && teamProb >= 65) {
      args.push({ point: `Mili's ensemble model gives them a ${teamProb}% win probability (${prediction.model.method})`, strength: 'strong', source: 'Ensemble Model' });
    } else if (willWin && teamProb >= 55) {
      args.push({ point: `Model favors them at ${teamProb}% — a lean, not a lock`, strength: 'moderate', source: 'Ensemble Model' });
    } else if (willWin && teamProb < 45) {
      counterArgs.push({ point: `Model only gives them ${teamProb}% — the math says they're underdogs`, strength: 'strong', source: 'Ensemble Model' });
    }

    if (!willWin && teamProb < 40) {
      args.push({ point: `Model only gives them ${teamProb}% — they're a clear underdog`, strength: 'strong', source: 'Ensemble Model' });
    } else if (!willWin && teamProb > 60) {
      counterArgs.push({ point: `Model actually has them at ${teamProb}% — hard to argue against that`, strength: 'strong', source: 'Ensemble Model' });
    }

    // Model-market disagreement
    if (prediction.sources.market) {
      const modelProb = isHome ? prediction.sources.elo!.homeWinProb : (100 - prediction.sources.elo!.homeWinProb);
      const marketProb = isHome ? prediction.sources.market.homeWinProb : (100 - prediction.sources.market.homeWinProb);
      const edge = modelProb - marketProb;

      if (Math.abs(edge) >= 5) {
        if (willWin && edge > 0) {
          args.push({ point: `Model-market disagreement: model has them ${edge.toFixed(1)}% higher than the market — potential value`, strength: 'strong', source: 'Market Analysis' });
          marketDisagreement = `Model ${modelProb.toFixed(1)}% vs Market ${marketProb.toFixed(1)}% — ${edge.toFixed(1)}% edge`;
        } else if (willWin && edge < 0) {
          counterArgs.push({ point: `Market has them ${Math.abs(edge).toFixed(1)}% lower than the model — sharp money may disagree`, strength: 'moderate', source: 'Market Analysis' });
        } else if (!willWin && edge < 0) {
          args.push({ point: `Market values them ${Math.abs(edge).toFixed(1)}% lower than the model — books see something`, strength: 'strong', source: 'Market Analysis' });
          marketDisagreement = `Model ${modelProb.toFixed(1)}% vs Market ${marketProb.toFixed(1)}% — market is skeptical`;
        }
      }
    }
  }

  // --- Player impact arguments (Moneyball core) ---
  if (teamImpact && !('error' in teamImpact)) {
    if (teamImpact.injuries.length > 0) {
      const superstarOut = teamImpact.injuries.find(i => i.tier === 'superstar' && i.eloAdjustment <= -40);
      const totalAdj = teamImpact.totalEloAdjustment;
      injuryImpact = teamImpact.summary;

      if (superstarOut) {
        if (willWin) {
          counterArgs.push({ point: `Missing ${superstarOut.player} (${superstarOut.status}) — ${superstarOut.impact.toLowerCase()}. Elo adjustment: ${superstarOut.eloAdjustment}`, strength: 'strong', source: 'Player Impact' });
        } else {
          args.push({ point: `Missing ${superstarOut.player} (${superstarOut.status}) — ${superstarOut.impact.toLowerCase()}`, strength: 'strong', source: 'Player Impact' });
        }
      } else if (Math.abs(totalAdj) >= 20) {
        if (willWin) {
          counterArgs.push({ point: `Injury concerns: ${totalAdj} total Elo adjustment from ${teamImpact.injuries.length} absence(s)`, strength: 'moderate', source: 'Player Impact' });
        } else {
          args.push({ point: `Depleted: ${totalAdj} Elo from ${teamImpact.injuries.length} absence(s)`, strength: 'moderate', source: 'Player Impact' });
        }
      }
    }

    // Rest factor
    if (teamImpact.restFactor && teamImpact.restFactor.eloAdjustment !== 0) {
      const restAdj = teamImpact.restFactor.eloAdjustment;
      if (willWin && restAdj > 0) {
        args.push({ point: `${teamImpact.restFactor.impact} (+${restAdj} Elo)`, strength: 'weak', source: 'Rest Factor' });
      } else if (willWin && restAdj < 0) {
        counterArgs.push({ point: `${teamImpact.restFactor.impact} (${restAdj} Elo)`, strength: 'moderate', source: 'Rest Factor' });
      }
    }
  }

  // --- Opponent injury advantage ---
  if (oppImpact && !('error' in oppImpact) && oppImpact.injuries.length > 0) {
    const oppSuperstarOut = oppImpact.injuries.find(i => i.tier === 'superstar' && i.eloAdjustment <= -40);
    if (oppSuperstarOut) {
      if (willWin) {
        args.push({ point: `Opponent missing ${oppSuperstarOut.player} — massive advantage`, strength: 'strong', source: 'Player Impact' });
      } else {
        counterArgs.push({ point: `Opponent is also missing ${oppSuperstarOut.player} — less of a mismatch`, strength: 'moderate', source: 'Player Impact' });
      }
    }
  }

  // --- Elo-based arguments ---
  if (eloData.topTeams) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const allTeams = eloTeamList(eloData);
    const team = allTeams.find((t: { name: string }) =>
      t.name.toLowerCase().includes(teamName.toLowerCase()));

    if (team) {
      const isElite = team.elo >= 1580;
      const isStrong = team.elo >= 1530;
      const isWeak = team.elo < 1470;
      const isHot = team.recentForm > 25;
      const isCold = team.recentForm < -25;

      if (willWin) {
        if (isElite) args.push({ point: `Elo rating of ${team.elo} ranks them #${team.rank} — they're one of the best teams in the league`, strength: 'strong', source: 'Elo Model' });
        else if (isStrong) args.push({ point: `Solid Elo rating of ${team.elo} (rank #${team.rank}) — they're above average`, strength: 'moderate', source: 'Elo Model' });
        if (isHot) args.push({ point: `On fire recently — Elo up ${team.recentForm} over the last 5 games`, strength: 'strong', source: 'Elo Model' });
        if (isWeak) counterArgs.push({ point: `Low Elo rating of ${team.elo} suggests they're one of the weaker teams`, strength: 'strong', source: 'Elo Model' });
        if (isCold) counterArgs.push({ point: `Cold stretch — Elo has dropped ${Math.abs(team.recentForm)} over the last 5`, strength: 'moderate', source: 'Elo Model' });
      } else {
        if (isWeak) args.push({ point: `Elo rating of ${team.elo} (rank #${team.rank}) puts them in the bottom tier`, strength: 'strong', source: 'Elo Model' });
        if (isCold) args.push({ point: `Slumping badly — Elo down ${Math.abs(team.recentForm)} over the last 5`, strength: 'strong', source: 'Elo Model' });
        if (isElite) counterArgs.push({ point: `But their ${team.elo} Elo rating (#${team.rank}) says they're elite — hard to bet against`, strength: 'strong', source: 'Elo Model' });
        if (isHot) counterArgs.push({ point: `Actually trending up — Elo gained ${team.recentForm} over last 5`, strength: 'moderate', source: 'Elo Model' });
      }

      // Compare with opponent if provided
      if (opponent) {
        const opp = allTeams.find((t: { name: string }) =>
          t.name.toLowerCase().includes(opponent.toLowerCase()));
        if (opp) {
          const eloDiff = team.elo - opp.elo;
          if (willWin && eloDiff > 50) {
            args.push({ point: `${Math.abs(eloDiff)}-point Elo advantage over ${opp.name} — substantial edge`, strength: 'strong', source: 'Elo Matchup' });
          } else if (willWin && eloDiff < -50) {
            counterArgs.push({ point: `${opp.name} actually has a ${Math.abs(eloDiff)}-point Elo advantage`, strength: 'strong', source: 'Elo Matchup' });
          } else if (!willWin && eloDiff < -50) {
            args.push({ point: `${opp.name} has a ${Math.abs(eloDiff)}-point Elo edge — tough matchup`, strength: 'strong', source: 'Elo Matchup' });
          } else if (!willWin && eloDiff > 50) {
            counterArgs.push({ point: `Actually has a ${eloDiff}-point Elo advantage over ${opp.name}`, strength: 'strong', source: 'Elo Matchup' });
          }
        }
      }
    }
  }

  // --- Pythagorean regression arguments (Moneyball signature) ---
  if (prediction && !('error' in prediction) && prediction.features) {
    const luck = prediction.features.pythLuckHome; // Works when team is home
    if (Math.abs(luck) >= 3) {
      if (willWin && luck > 0) {
        counterArgs.push({ point: `Pythagorean regression warning: ${luck.toFixed(1)} wins above expected — historically these teams regress`, strength: 'moderate', source: 'Pythagorean Model' });
      } else if (willWin && luck < 0) {
        args.push({ point: `Due for positive regression: ${Math.abs(luck).toFixed(1)} wins below Pythagorean expectation — they should be better than their record`, strength: 'moderate', source: 'Pythagorean Model' });
      } else if (!willWin && luck > 0) {
        args.push({ point: `Pythagorean fraud alert: ${luck.toFixed(1)} wins above expected — their record is lying`, strength: 'strong', source: 'Pythagorean Model' });
      }
    }
  }

  // --- Splits-based arguments ---
  if (splitsData.splits) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const split of splitsData.splits as any[]) {
      const pct = split.winPct;
      if (split.situation === 'Last 5 games') {
        if (willWin && pct >= 70) args.push({ point: `${split.record} in the last 5 games — rolling right now`, strength: 'moderate', source: 'Recent Splits' });
        if (willWin && pct <= 30) counterArgs.push({ point: `Only ${split.record} in the last 5 — not great form`, strength: 'moderate', source: 'Recent Splits' });
        if (!willWin && pct <= 30) args.push({ point: `${split.record} in the last 5 — they can't buy a win`, strength: 'moderate', source: 'Recent Splits' });
        if (!willWin && pct >= 70) counterArgs.push({ point: `${split.record} in the last 5 suggests they're in good form`, strength: 'moderate', source: 'Recent Splits' });
      }
      if (split.situation.includes('Close') || split.situation.includes('decided by')) {
        if (willWin && pct >= 65) args.push({ point: `${split.record} in close games — clutch factor`, strength: 'moderate', source: 'Clutch Splits' });
        if (!willWin && pct >= 65) counterArgs.push({ point: `They're actually clutch: ${split.record} in close games`, strength: 'moderate', source: 'Clutch Splits' });
        if (willWin && pct <= 35) counterArgs.push({ point: `${split.record} in close games — they fold under pressure`, strength: 'moderate', source: 'Clutch Splits' });
        if (!willWin && pct <= 35) args.push({ point: `${split.record} in close games — can't close out tight ones`, strength: 'moderate', source: 'Clutch Splits' });
      }
    }
  }

  // --- Trend-based arguments ---
  if (trendsData.trends) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const trend of trendsData.trends.slice(0, 4) as any[]) {
      const isPositive = trend.description.includes('hot') || trend.description.includes('winning') ||
        trend.description.includes('locked in') || trend.description.includes('Dominant');
      const isNegative = trend.description.includes('cold') || trend.description.includes('losing') ||
        trend.description.includes('struggling') || trend.description.includes('dangerously');

      const strength = trend.strength === 'extreme' ? 'strong' : trend.strength === 'strong' ? 'moderate' : 'weak';

      if (willWin && isPositive) args.push({ point: trend.description, strength, source: 'Trend Analysis' });
      if (willWin && isNegative) counterArgs.push({ point: trend.description, strength, source: 'Trend Analysis' });
      if (!willWin && isNegative) args.push({ point: trend.description, strength, source: 'Trend Analysis' });
      if (!willWin && isPositive) counterArgs.push({ point: trend.description, strength, source: 'Trend Analysis' });
    }
  }

  // --- Overall strength ---
  const strongArgs = args.filter(a => a.strength === 'strong').length;
  const strongCounter = counterArgs.filter(a => a.strength === 'strong').length;
  const overallStrength: 'compelling' | 'reasonable' | 'shaky' =
    strongArgs >= 3 && strongCounter <= 1 ? 'compelling' :
    strongArgs >= 1 && strongArgs > strongCounter ? 'reasonable' : 'shaky';

  // --- Summary (Moneyball-enhanced) ---
  let summary: string;
  if (overallStrength === 'compelling') {
    summary = `The case that ${teamName} ${position} is strong — ${args.length} supporting arguments with only ${counterArgs.length} counterpoints.`;
  } else if (overallStrength === 'reasonable') {
    summary = `There's a reasonable case that ${teamName} ${position}, but ${counterArgs.length} counterargument${counterArgs.length !== 1 ? 's' : ''} weaken${counterArgs.length === 1 ? 's' : ''} it.`;
  } else {
    summary = `Honestly, the case that ${teamName} ${position} is thin — the counterarguments are just as strong.`;
  }

  if (modelProbability != null) {
    summary += ` Model probability: ${modelProbability}%.`;
  }

  return {
    team: teamName,
    sport,
    position,
    arguments: args,
    counterArguments: counterArgs,
    overallStrength,
    summary,
    modelProbability,
    marketDisagreement,
    injuryImpact,
  };
}
