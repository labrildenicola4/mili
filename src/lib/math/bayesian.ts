// Bayesian statistical methods for sports prediction
// Beta-Binomial updating, Bayesian Elo, Empirical Bayes shrinkage
// Pure TypeScript, zero dependencies

import { betaMean, betaVariance, betaCredibleInterval, betaQuantile } from './distributions';

// ============================================================
// Beta-Binomial Updating
// ============================================================

export interface BetaPrior {
  alpha: number;  // "wins" + prior
  beta: number;   // "losses" + prior
}

export interface BetaPosterior extends BetaPrior {
  mean: number;        // Point estimate (posterior mean)
  mode: number | null;  // Most likely value (null if alpha,beta <= 1)
  variance: number;
  credibleInterval: { lower: number; upper: number };
  sampleSize: number;  // Effective sample size (alpha + beta - prior)
}

/**
 * Create an uninformative prior: Beta(1, 1) = Uniform(0, 1)
 * Use when you have no prior belief about the probability
 */
export function uninformativePrior(): BetaPrior {
  return { alpha: 1, beta: 1 };
}

/**
 * Create a prior centered on a specific probability with given strength
 *
 * probability: your prior belief (e.g., 0.55 for a slight favorite)
 * strength: how many "virtual games" your belief is worth (higher = more confident)
 *   - 5: weak prior (easily overridden by data)
 *   - 20: moderate prior (equivalent to 20 games of evidence)
 *   - 50: strong prior (takes a lot of data to move)
 *
 * Example: informativePrior(0.6, 20) → Beta(12, 8) — you believe 60% win rate
 *   based on "20 games" of prior evidence (12 wins, 8 losses)
 */
export function informativePrior(probability: number, strength: number): BetaPrior {
  const p = Math.max(0.01, Math.min(0.99, probability));
  return {
    alpha: p * strength,
    beta: (1 - p) * strength,
  };
}

/**
 * Create a prior from league-average data
 * Use for regressing team stats toward the mean (Empirical Bayes)
 *
 * leagueWinRate: e.g., 0.50 for balanced leagues, 0.52 for home-team-biased
 * priorWeight: how strongly to pull toward league average (in "games" equivalent)
 */
export function leaguePrior(leagueWinRate: number, priorWeight = 10): BetaPrior {
  return informativePrior(leagueWinRate, priorWeight);
}

/**
 * Update prior with observed data: Beta(a + wins, b + losses)
 * This is the core Bayesian operation — conjugate update for binomial data
 */
export function updateBeta(
  prior: BetaPrior,
  wins: number,
  losses: number,
  confidence = 0.90,
): BetaPosterior {
  const alpha = prior.alpha + wins;
  const beta = prior.beta + losses;
  const mean = betaMean(alpha, beta);
  const variance = betaVariance(alpha, beta);
  const credibleInterval = betaCredibleInterval(alpha, beta, confidence);

  return {
    alpha,
    beta,
    mean,
    mode: (alpha > 1 && beta > 1) ? (alpha - 1) / (alpha + beta - 2) : null,
    variance,
    credibleInterval,
    sampleSize: wins + losses,
  };
}

/**
 * Compare two Beta posteriors: P(A > B)
 * Uses Monte Carlo sampling (fast and accurate for typical sports sample sizes)
 *
 * Returns: probability that team A's true win rate exceeds team B's
 */
export function probAGreaterThanB(
  posteriorA: BetaPrior,
  posteriorB: BetaPrior,
  samples = 10000,
): number {
  let aWins = 0;

  for (let i = 0; i < samples; i++) {
    // Sample from each Beta distribution using inverse CDF
    const u1 = Math.random();
    const u2 = Math.random();
    const sampleA = betaQuantile(u1, posteriorA.alpha, posteriorA.beta);
    const sampleB = betaQuantile(u2, posteriorB.alpha, posteriorB.beta);
    if (sampleA > sampleB) aWins++;
  }

  return aWins / samples;
}

// ============================================================
// Bayesian Elo
// ============================================================

export interface BayesianEloTeam {
  elo: number;
  uncertainty: number;  // Standard deviation of Elo estimate
  games: number;
}

/**
 * Bayesian Elo update: K-factor derived from uncertainty
 *
 * Traditional Elo uses fixed K (e.g., 20). Bayesian Elo starts with high K
 * (high uncertainty → big adjustments) and decreases as more games are played.
 *
 * K = baseK * (uncertainty / baseUncertainty)
 * After each game, uncertainty decreases: new_unc = sqrt(unc^2 * (1 - learningRate))
 *
 * This means:
 * - Early season: big Elo swings (lots of uncertainty)
 * - Late season: small Elo swings (model is more confident)
 * - New/unknown teams: react quickly to results
 */
export function bayesianEloUpdate(
  winner: BayesianEloTeam,
  loser: BayesianEloTeam,
  homeAdvantage: number,
  winnerIsHome: boolean,
  margin: number,
  options: {
    baseK?: number;
    baseUncertainty?: number;
    learningRate?: number;
    movMultiplier?: boolean;
  } = {},
): { winner: BayesianEloTeam; loser: BayesianEloTeam } {
  const {
    baseK = 20,
    baseUncertainty = 150,
    learningRate = 0.05,
    movMultiplier = true,
  } = options;

  // Adaptive K based on uncertainty
  const winnerK = baseK * (winner.uncertainty / baseUncertainty);
  const loserK = baseK * (loser.uncertainty / baseUncertainty);
  const K = (winnerK + loserK) / 2;

  // Expected score
  const homeAdj = winnerIsHome ? homeAdvantage : -homeAdvantage;
  const expected = 1 / (1 + Math.pow(10, (loser.elo - (winner.elo + homeAdj)) / 400));

  // Margin of victory multiplier (same as existing, but optional)
  const mov = movMultiplier ? Math.log(Math.max(margin, 1) + 1) * 0.7 + 0.6 : 1;

  // Elo change
  const change = Math.round(K * mov * (1 - expected));

  // Update uncertainty (decreases with more games)
  const newWinnerUnc = Math.sqrt(winner.uncertainty ** 2 * (1 - learningRate));
  const newLoserUnc = Math.sqrt(loser.uncertainty ** 2 * (1 - learningRate));

  return {
    winner: {
      elo: winner.elo + change,
      uncertainty: Math.max(newWinnerUnc, 30), // Floor uncertainty at 30
      games: winner.games + 1,
    },
    loser: {
      elo: loser.elo - change,
      uncertainty: Math.max(newLoserUnc, 30),
      games: loser.games + 1,
    },
  };
}

/**
 * Predict matchup using Bayesian Elo (accounts for uncertainty)
 * Returns: point estimate + credible interval for win probability
 */
export function bayesianEloPrediction(
  teamA: BayesianEloTeam,
  teamB: BayesianEloTeam,
  homeAdvantage: number,
  samples = 5000,
): {
  winProbA: number;
  credibleInterval: { lower: number; upper: number };
  uncertainty: string;
} {
  // Monte Carlo: sample from each team's Elo distribution, compute win prob
  const winProbs: number[] = [];

  for (let i = 0; i < samples; i++) {
    // Sample Elo from normal distribution centered on current Elo
    const eloA = teamA.elo + teamA.uncertainty * boxMullerRandom();
    const eloB = teamB.elo + teamB.uncertainty * boxMullerRandom();

    const prob = 1 / (1 + Math.pow(10, (eloB - (eloA + homeAdvantage)) / 400));
    winProbs.push(prob);
  }

  // Sort for percentiles
  winProbs.sort((a, b) => a - b);
  const mean = winProbs.reduce((s, v) => s + v, 0) / samples;
  const lower = winProbs[Math.floor(samples * 0.05)];
  const upper = winProbs[Math.floor(samples * 0.95)];

  // Classify uncertainty
  const spread = upper - lower;
  const uncertainty = spread > 0.25 ? 'high' : spread > 0.15 ? 'moderate' : 'low';

  return {
    winProbA: mean,
    credibleInterval: { lower, upper },
    uncertainty,
  };
}

/** Box-Muller transform: generate standard normal random variable */
function boxMullerRandom(): number {
  let u = 0, v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

// ============================================================
// Empirical Bayes Shrinkage
// ============================================================

/**
 * Shrink observed rate toward the population mean
 * James-Stein style shrinkage for binomial proportions
 *
 * Use case: A team is 5-0 in close games. Raw win% = 100%.
 * But small sample → shrink toward league average (say 50%).
 * With 5 games and league prior weight of 10: (5 + 5) / (5 + 10) = 66.7%
 *
 * This prevents overreacting to small samples.
 */
export function shrinkRate(
  observed: number,     // Observed success rate (0-1)
  sampleSize: number,   // Number of observations
  populationRate: number, // League/population average rate
  priorStrength = 10,    // How many "virtual observations" at population rate
): {
  shrunk: number;
  shrinkageAmount: number; // How much we moved toward the population rate
  effectiveSampleSize: number;
} {
  const shrunk = (observed * sampleSize + populationRate * priorStrength) /
    (sampleSize + priorStrength);

  return {
    shrunk,
    shrinkageAmount: Math.abs(observed - shrunk),
    effectiveSampleSize: sampleSize + priorStrength,
  };
}

/**
 * Regress a set of team statistics toward the mean
 * Each stat has its own "regression to mean" amount based on
 * how noisy that stat is (high variance → more regression)
 *
 * Returns adjusted values closer to the league average.
 */
export function regressToMean(
  values: number[],
  sampleSizes: number[],
  options: {
    leagueMean?: number;
    minSampleSize?: number;
  } = {},
): number[] {
  const { minSampleSize = 5 } = options;

  // Compute population mean if not provided
  const leagueMean = options.leagueMean ??
    (values.reduce((s, v) => s + v, 0) / values.length);

  // Compute population variance
  const popVariance = values.reduce((s, v) => s + (v - leagueMean) ** 2, 0) / values.length;
  if (popVariance < 1e-10) return values.slice(); // All same value

  return values.map((val, i) => {
    const n = sampleSizes[i];
    if (n < minSampleSize) {
      // Very small sample → regress heavily
      return leagueMean;
    }

    // Shrinkage factor: how much to trust the data vs. the prior
    // Higher sample size → trust data more
    const reliability = n / (n + popVariance);
    return leagueMean + reliability * (val - leagueMean);
  });
}
