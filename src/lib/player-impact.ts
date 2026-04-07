// Player Impact Engine — Moneyball Core
// Models the Elo impact of player absences (injuries, rest, suspensions)
// Integrates with the predictor as an optional Elo adjustment layer

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SupabaseClient = any;

import { getEloRatings } from './analytics';
import { getScheduleFactors } from './metrics';

// ============================================================
// Types
// ============================================================

export interface PlayerAbsence {
  player: string;
  status: string;           // 'Out', 'Doubtful', 'Questionable', 'Day-to-Day', 'Suspended'
  tier: 'superstar' | 'all-star' | 'starter' | 'rotation' | 'role';
  eloAdjustment: number;    // Negative = team gets worse without this player
  impact: string;           // Human-readable impact description
}

export interface PlayerImpact {
  team: string;
  sport: string;
  injuries: PlayerAbsence[];
  totalEloAdjustment: number;     // Sum of all absent player adjustments
  restFactor: {
    days: number;
    impact: string;
    eloAdjustment: number;        // Rest-based Elo tweak (B2B = -15, extra rest = +10)
  } | null;
  adjustedElo: number;            // Base Elo + injury adjustments + rest
  baseElo: number;                // Original Elo without adjustments
  summary: string;
}

// ============================================================
// Elo adjustment constants per sport and player tier
// ============================================================

/** How many Elo points a team loses when a player of this tier is absent */
const ABSENCE_ELO_IMPACT: Record<string, Record<string, number>> = {
  nba: { superstar: -55, 'all-star': -30, starter: -15, rotation: -8, role: -3 },
  nfl: { superstar: -90, 'all-star': -35, starter: -20, rotation: -10, role: -5 },
  mlb: { superstar: -40, 'all-star': -25, starter: -15, rotation: -8, role: -3 },
  nhl: { superstar: -50, 'all-star': -30, starter: -20, rotation: -10, role: -5 },
  ncaab: { superstar: -50, 'all-star': -28, starter: -14, rotation: -7, role: -3 },
  cfb: { superstar: -80, 'all-star': -35, starter: -18, rotation: -9, role: -4 },
};

/** Status probability multipliers — Questionable players aren't definitely out */
const STATUS_MULTIPLIERS: Record<string, number> = {
  'Out': 1.0,
  'Suspended': 1.0,
  'Doubtful': 0.85,
  'Day-to-Day': 0.5,
  'Questionable': 0.4,
  'Probable': 0.1,
};

/** Rest day Elo adjustments */
const REST_ELO_ADJUSTMENTS: Record<string, { b2b: number; shortRest: number; longRest: number }> = {
  nba: { b2b: -15, shortRest: -5, longRest: 10 },
  nfl: { b2b: -20, shortRest: -10, longRest: 5 },  // Short week (Thu games)
  mlb: { b2b: -3, shortRest: -2, longRest: 3 },     // Smaller impact in baseball
  nhl: { b2b: -12, shortRest: -5, longRest: 8 },
  ncaab: { b2b: -12, shortRest: -5, longRest: 8 },
  cfb: { b2b: -15, shortRest: -8, longRest: 5 },
};

// ============================================================
// Player tier classification
// ============================================================

/**
 * Classify a player's tier based on their stats relative to the team.
 * Uses points/goals/yards per game as the primary sorting metric.
 */
function classifyPlayerTier(
  sport: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  player: any,
  rankOnTeam: number,    // 1 = team's top player by primary stat
  totalPlayers: number,
): 'superstar' | 'all-star' | 'starter' | 'rotation' | 'role' {
  if (rankOnTeam === 1) return 'superstar';
  if (rankOnTeam <= 3) return 'all-star';

  // Sport-specific starter cutoffs
  const starterCutoff = sport === 'nba' || sport === 'ncaab' ? 5
    : sport === 'nfl' || sport === 'cfb' ? 11
    : sport === 'mlb' ? 9
    : sport === 'nhl' ? 6
    : 5;

  if (rankOnTeam <= starterCutoff) return 'starter';
  if (rankOnTeam <= starterCutoff + 3) return 'rotation';
  return 'role';
}

/**
 * Get the primary stat key for ranking players by sport
 */
function getPrimarySortKey(sport: string): string {
  switch (sport) {
    case 'nba': case 'ncaab': return 'points';
    case 'nfl': case 'cfb': return 'passingYards'; // QBs dominate impact
    case 'mlb': return 'battingAverage';
    case 'nhl': return 'goals';
    default: return 'points';
  }
}

// ============================================================
// Main player impact function
// ============================================================

/**
 * Compute the Elo impact of player absences and rest for a team.
 *
 * Data flow:
 * 1. Query player_cache for the team roster with per-player stats
 * 2. Filter for injured/absent players
 * 3. Classify each absent player's tier (superstar, all-star, starter, rotation, role)
 * 4. Compute per-player Elo adjustments weighted by absence probability
 * 5. Add rest/fatigue factor
 * 6. Return total Elo adjustment for integration with predictor
 */
export async function getPlayerImpact(
  supabase: SupabaseClient,
  sport: string,
  teamName: string,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _opponent?: string,
): Promise<PlayerImpact | { error: string }> {
  const impactMap = ABSENCE_ELO_IMPACT[sport];
  if (!impactMap) return { error: `Unknown sport: ${sport}` };

  // Get Elo data for base rating
  const eloData = await getEloRatings(supabase, sport);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const allTeams = ((eloData as any).topTeams || []) as any[];
  const team = allTeams.find((t: { name: string }) =>
    t.name.toLowerCase().includes(teamName.toLowerCase()));
  const baseElo = team?.elo ?? 1500;

  // Get player data from player_cache
  const { data: players, error: playerError } = await supabase
    .from('player_cache')
    .select('*')
    .ilike('team_name', `%${teamName}%`);

  // Get schedule factors for rest
  const scheduleResult = await getScheduleFactors(supabase, sport, teamName).catch(() => null);

  // Process injuries
  const injuries: PlayerAbsence[] = [];

  if (players?.length) {
    const primaryKey = getPrimarySortKey(sport);

    // Sort players by primary stat to determine tier
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sorted = [...players].sort((a: any, b: any) => {
      const aVal = Number(a.stats?.[primaryKey] ?? a[primaryKey] ?? 0);
      const bVal = Number(b.stats?.[primaryKey] ?? b[primaryKey] ?? 0);
      return bVal - aVal;
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    sorted.forEach((player: any, idx: number) => {
      const injuryStatus = player.injury_status || player.injuryStatus || player.status;
      if (!injuryStatus || injuryStatus === 'Active' || injuryStatus === 'Healthy') return;

      // Normalize status
      const normalizedStatus = normalizeInjuryStatus(injuryStatus);
      const statusMult = STATUS_MULTIPLIERS[normalizedStatus] ?? 0.5;

      const tier = classifyPlayerTier(sport, player, idx + 1, sorted.length);
      const rawAdjustment = impactMap[tier] ?? -5;
      const eloAdjustment = Math.round(rawAdjustment * statusMult);

      const playerName = player.player_name || player.name || `Player #${idx + 1}`;
      const impact = eloAdjustment <= -40 ? 'Massive — this changes the game'
        : eloAdjustment <= -20 ? 'Significant — notable downgrade'
        : eloAdjustment <= -10 ? 'Moderate — rotation adjustments needed'
        : 'Minor — depth impact only';

      injuries.push({
        player: playerName,
        status: normalizedStatus,
        tier,
        eloAdjustment,
        impact,
      });
    });
  }

  // Rest factor
  let restFactor: PlayerImpact['restFactor'] = null;
  if (scheduleResult && !('error' in scheduleResult) && scheduleResult.nextGame) {
    const restDays = scheduleResult.nextGame.restDays;
    const restConfig = REST_ELO_ADJUSTMENTS[sport] || REST_ELO_ADJUSTMENTS.nba;

    let eloAdj = 0;
    let impact = 'Normal rest';

    if (restDays === 0) {
      eloAdj = restConfig.b2b;
      impact = 'Back-to-back — fatigue penalty';
    } else if (restDays === 1) {
      eloAdj = restConfig.shortRest;
      impact = 'Short rest — slight fatigue';
    } else if (restDays >= 3) {
      eloAdj = restConfig.longRest;
      impact = 'Well-rested — freshness bonus';
    }

    if (eloAdj !== 0 || restDays !== 2) {
      restFactor = { days: restDays, impact, eloAdjustment: eloAdj };
    }
  }

  // Total adjustment
  const injuryAdjustment = injuries.reduce((sum, inj) => sum + inj.eloAdjustment, 0);
  const restAdjustment = restFactor?.eloAdjustment ?? 0;
  const totalEloAdjustment = injuryAdjustment + restAdjustment;

  // Summary
  const absentCount = injuries.filter(i => STATUS_MULTIPLIERS[i.status] >= 0.85).length;
  const questionableCount = injuries.filter(i => STATUS_MULTIPLIERS[i.status] < 0.85).length;
  const hasSuperstarOut = injuries.some(i => i.tier === 'superstar' && STATUS_MULTIPLIERS[i.status] >= 0.85);

  let summary: string;
  if (injuries.length === 0 && !restFactor) {
    summary = `${teamName} is at full strength with no notable absences.`;
  } else {
    const parts: string[] = [];
    if (hasSuperstarOut) parts.push('missing their top player');
    if (absentCount > 0) parts.push(`${absentCount} player${absentCount > 1 ? 's' : ''} out`);
    if (questionableCount > 0) parts.push(`${questionableCount} questionable`);
    if (restFactor && restFactor.eloAdjustment !== 0) parts.push(restFactor.impact.toLowerCase());

    summary = `${teamName}: ${parts.join(', ')}. Net Elo adjustment: ${totalEloAdjustment > 0 ? '+' : ''}${totalEloAdjustment}.`;
  }

  return {
    team: teamName,
    sport,
    injuries,
    totalEloAdjustment,
    restFactor,
    adjustedElo: baseElo + totalEloAdjustment,
    baseElo,
    summary,
  };
}

// ============================================================
// Helpers
// ============================================================

function normalizeInjuryStatus(status: string): string {
  const s = status.toLowerCase().trim();
  if (s.includes('out') || s.includes('injured reserve') || s.includes('ir')) return 'Out';
  if (s.includes('suspend')) return 'Suspended';
  if (s.includes('doubtful')) return 'Doubtful';
  if (s.includes('day-to-day') || s.includes('dtd')) return 'Day-to-Day';
  if (s.includes('questionable')) return 'Questionable';
  if (s.includes('probable')) return 'Probable';
  // Default: treat unknown statuses as questionable
  return 'Questionable';
}
