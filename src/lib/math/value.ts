// Betting value mathematics
// Expected value, Kelly criterion, CLV, ROI
// All output is analytical — never betting advice
// Pure TypeScript, zero dependencies

// ============================================================
// Odds Conversion Utilities
// ============================================================

/** American odds to decimal odds (e.g., -150 → 1.667, +200 → 3.0) */
export function americanToDecimal(american: number): number {
  if (american < 0) return 1 + 100 / Math.abs(american);
  return 1 + american / 100;
}

/** Decimal odds to American */
export function decimalToAmerican(decimal: number): number {
  if (decimal >= 2) return Math.round((decimal - 1) * 100);
  return Math.round(-100 / (decimal - 1));
}

/** American odds to implied probability (includes vig) */
export function americanToImplied(american: number): number {
  if (american < 0) return Math.abs(american) / (Math.abs(american) + 100);
  return 100 / (american + 100);
}

/** Decimal odds to implied probability */
export function decimalToImplied(decimal: number): number {
  return 1 / decimal;
}

/** Remove vig from two-way market: multiplicative method */
export function removeVig(
  impliedA: number,
  impliedB: number,
): { fairA: number; fairB: number; vig: number } {
  const total = impliedA + impliedB;
  const vig = total - 1;
  if (total === 0) return { fairA: 0.5, fairB: 0.5, vig: 0 };
  return {
    fairA: impliedA / total,
    fairB: impliedB / total,
    vig: Math.round(vig * 10000) / 100, // vig as percentage (e.g., 4.5%)
  };
}

/** Remove vig from three-way market (soccer: home/draw/away) */
export function removeVig3Way(
  impliedHome: number,
  impliedDraw: number,
  impliedAway: number,
): { fairHome: number; fairDraw: number; fairAway: number; vig: number } {
  const total = impliedHome + impliedDraw + impliedAway;
  const vig = total - 1;
  return {
    fairHome: impliedHome / total,
    fairDraw: impliedDraw / total,
    fairAway: impliedAway / total,
    vig: Math.round(vig * 10000) / 100,
  };
}

// ============================================================
// Expected Value
// ============================================================

export interface EVResult {
  ev: number;               // Expected value per unit wagered (e.g., +0.05 = 5% edge)
  evPercent: number;         // EV as percentage
  modelProb: number;
  impliedProb: number;
  edge: number;              // modelProb - impliedProb
  decimalOdds: number;
  breakEvenProb: number;     // Probability needed to break even at these odds
  isPositiveEV: boolean;
  rating: 'strong' | 'moderate' | 'marginal' | 'negative';
}

/**
 * Calculate expected value of a wager
 *
 * modelProb: your model's estimated probability of winning (0-1)
 * decimalOdds: the odds being offered (e.g., 2.10 for +110)
 *
 * EV = (modelProb × (decimalOdds - 1)) - (1 - modelProb)
 *    = (modelProb × decimalOdds) - 1
 *
 * Positive EV means long-term profit at these odds with this probability.
 */
export function expectedValue(modelProb: number, decimalOdds: number): EVResult {
  const ev = modelProb * decimalOdds - 1;
  const impliedProb = 1 / decimalOdds;
  const edge = modelProb - impliedProb;

  const rating = ev >= 0.08 ? 'strong'
    : ev >= 0.03 ? 'moderate'
    : ev >= 0 ? 'marginal'
    : 'negative';

  return {
    ev: Math.round(ev * 10000) / 10000,
    evPercent: Math.round(ev * 10000) / 100,
    modelProb,
    impliedProb,
    edge: Math.round(edge * 10000) / 10000,
    decimalOdds,
    breakEvenProb: impliedProb,
    isPositiveEV: ev > 0,
    rating,
  };
}

/**
 * Calculate EV from American odds
 */
export function expectedValueAmerican(modelProb: number, americanOdds: number): EVResult {
  return expectedValue(modelProb, americanToDecimal(americanOdds));
}

// ============================================================
// Kelly Criterion
// ============================================================

export interface KellyResult {
  fullKelly: number;      // Optimal fraction of bankroll (0-1)
  halfKelly: number;      // Conservative: 50% Kelly
  quarterKelly: number;   // Very conservative: 25% Kelly
  edge: number;           // Model probability - break-even probability
  isPositive: boolean;    // Whether any bet is warranted
  recommendation: string; // Human-readable sizing guidance (analytical, not advice)
}

/**
 * Kelly Criterion: optimal fraction of bankroll to wager
 *
 * f* = (b × p - q) / b
 *
 * where:
 *   b = decimal odds - 1 (net odds)
 *   p = model probability of winning
 *   q = 1 - p
 *
 * Full Kelly maximizes long-run growth rate but has high variance.
 * Half-Kelly and Quarter-Kelly reduce variance at the cost of lower growth.
 *
 * This is analytical information, NOT betting advice.
 */
export function kellyCriterion(modelProb: number, decimalOdds: number): KellyResult {
  const b = decimalOdds - 1; // net odds (profit per unit risked)
  const p = modelProb;
  const q = 1 - p;

  const fullKelly = b > 0 ? (b * p - q) / b : 0;
  const clampedKelly = Math.max(0, Math.min(fullKelly, 0.25)); // Cap at 25% of bankroll

  const edge = p - (1 / decimalOdds);
  const isPositive = fullKelly > 0;

  const recommendation = !isPositive
    ? 'Model does not find value at these odds.'
    : clampedKelly < 0.01
    ? 'Marginal edge — model suggests less than 1% of bankroll.'
    : clampedKelly < 0.05
    ? `Small edge — Kelly suggests ${(clampedKelly * 100).toFixed(1)}% of bankroll.`
    : `Meaningful edge — Kelly suggests ${(clampedKelly * 100).toFixed(1)}% of bankroll.`;

  return {
    fullKelly: Math.round(clampedKelly * 10000) / 10000,
    halfKelly: Math.round(clampedKelly * 0.5 * 10000) / 10000,
    quarterKelly: Math.round(clampedKelly * 0.25 * 10000) / 10000,
    edge: Math.round(edge * 10000) / 10000,
    isPositive,
    recommendation,
  };
}

/**
 * Kelly from American odds
 */
export function kellyCriterionAmerican(modelProb: number, americanOdds: number): KellyResult {
  return kellyCriterion(modelProb, americanToDecimal(americanOdds));
}

// ============================================================
// Closing Line Value (CLV)
// ============================================================

export interface CLVResult {
  openingImplied: number;
  closingImplied: number;
  clv: number;                  // Closing line value (positive = you beat the close)
  clvPercent: number;
  beatTheClose: boolean;
  interpretation: string;
}

/**
 * Closing Line Value: compare the odds you "got" vs. where the line closed
 *
 * CLV is the single best predictor of long-term betting success.
 * Consistently beating the closing line means you're identifying value
 * before the market does.
 *
 * openingOdds: the odds when first available (American format)
 * closingOdds: the odds at game time (American format)
 * side: which side you're analyzing ('home' or 'away')
 */
export function closingLineValue(
  openingOdds: number,
  closingOdds: number,
): CLVResult {
  const openingImplied = americanToImplied(openingOdds);
  const closingImplied = americanToImplied(closingOdds);

  // CLV: if the closing probability is HIGHER than opening, the line moved
  // in favor of that side — if you had it at the opening, you got value
  const clv = closingImplied - openingImplied;

  return {
    openingImplied,
    closingImplied,
    clv: Math.round(clv * 10000) / 10000,
    clvPercent: Math.round(clv * 10000) / 100,
    beatTheClose: clv > 0,
    interpretation: clv > 0.03
      ? `Strong CLV (+${(clv * 100).toFixed(1)}%) — line moved significantly in this direction.`
      : clv > 0
      ? `Positive CLV (+${(clv * 100).toFixed(1)}%) — modest line movement in this direction.`
      : clv > -0.02
      ? 'Neutral CLV — line didn\'t move meaningfully.'
      : `Negative CLV (${(clv * 100).toFixed(1)}%) — line moved against this side.`,
  };
}

// ============================================================
// ROI & Performance Tracking
// ============================================================

export interface PerformanceMetrics {
  totalEdges: number;
  wins: number;
  losses: number;
  hitRate: number;           // wins / total
  totalEV: number;           // Sum of EV across all edges
  averageEV: number;         // Mean EV per edge
  roi: number;               // (profit / total_risked) as percentage
  avgCLV: number;            // Average closing line value
  profitUnits: number;       // Profit in "units" (flat bet)
  longestWinStreak: number;
  longestLossStreak: number;
}

/**
 * Calculate performance metrics from a series of edges
 *
 * edges: array of { ev: number, won: boolean, clv?: number }
 */
export function calculatePerformance(
  edges: Array<{ ev: number; won: boolean; clv?: number; decimalOdds?: number }>,
): PerformanceMetrics {
  if (edges.length === 0) {
    return {
      totalEdges: 0, wins: 0, losses: 0, hitRate: 0,
      totalEV: 0, averageEV: 0, roi: 0, avgCLV: 0, profitUnits: 0,
      longestWinStreak: 0, longestLossStreak: 0,
    };
  }

  const wins = edges.filter(e => e.won).length;
  const losses = edges.length - wins;

  // Profit in units (flat bet: 1 unit per edge)
  let profitUnits = 0;
  for (const edge of edges) {
    if (edge.won) {
      profitUnits += (edge.decimalOdds || 2.0) - 1; // net profit
    } else {
      profitUnits -= 1; // lost 1 unit
    }
  }

  const clvEdges = edges.filter(e => e.clv != null);

  // Streak tracking
  let currentStreak = 0, longestWinStreak = 0, longestLossStreak = 0;
  let lastWon: boolean | null = null;
  for (const edge of edges) {
    if (edge.won === lastWon) {
      currentStreak++;
    } else {
      currentStreak = 1;
      lastWon = edge.won;
    }
    if (edge.won && currentStreak > longestWinStreak) longestWinStreak = currentStreak;
    if (!edge.won && currentStreak > longestLossStreak) longestLossStreak = currentStreak;
  }

  return {
    totalEdges: edges.length,
    wins,
    losses,
    hitRate: wins / edges.length,
    totalEV: edges.reduce((s, e) => s + e.ev, 0),
    averageEV: edges.reduce((s, e) => s + e.ev, 0) / edges.length,
    roi: (profitUnits / edges.length) * 100,
    avgCLV: clvEdges.length > 0 ? clvEdges.reduce((s, e) => s + (e.clv || 0), 0) / clvEdges.length : 0,
    profitUnits: Math.round(profitUnits * 100) / 100,
    longestWinStreak,
    longestLossStreak,
  };
}
