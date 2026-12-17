// Out-of-sample holdout scoring for walk-forward backtest output.
//
// Walk-forward replay already keeps every single prediction honest (it only
// sees earlier games). What it cannot guard against is *model selection*
// leakage: variants and constants were picked by looking at results over a
// fixed window. Games played after that selection was locked are the clean
// test — nobody saw them when the choices were made. This module splits the
// engine's per-game predictions at a cutoff date and scores each side
// separately, so "does the model still beat the baseline on games it was
// never tuned on?" has a numeric answer.

/** First day after the August 2026 tuning commits (all variants locked by 2026-08-10). */
export const DEFAULT_HOLDOUT_FROM = '2026-08-11';

const EPSILON = 1e-6;

/** Wilson score interval at 90% for a binomial proportion. */
export function wilson90(successes, n) {
  if (n === 0) return { lower: 0, upper: 0 };
  const z = 1.6448536269514722;
  const p = successes / n;
  const denom = 1 + (z * z) / n;
  const center = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  return { lower: Math.max(0, center - half), upper: Math.min(1, center + half) };
}

function binaryMetrics(rows) {
  if (rows.length === 0) return null;
  let correct = 0;
  let brier = 0;
  let logLoss = 0;
  let eloBrier = 0;
  let homeBaseBrier = 0;
  for (const row of rows) {
    const y = row.homeWon ? 1 : 0;
    const p = row.pEnsemble;
    if ((p >= 0.5 ? 1 : 0) === y) correct += 1;
    brier += (p - y) ** 2;
    const clipped = Math.min(1 - EPSILON, Math.max(EPSILON, p));
    logLoss += -(y * Math.log(clipped) + (1 - y) * Math.log(1 - clipped));
    eloBrier += (row.pElo - y) ** 2;
    homeBaseBrier += (row.pHomeBase - y) ** 2;
  }
  const n = rows.length;
  return {
    n,
    accuracy: correct / n,
    accuracyCI90: wilson90(correct, n),
    brier: brier / n,
    logLoss: logLoss / n,
    eloBrier: eloBrier / n,
    homeBaseBrier: homeBaseBrier / n,
    /** Skill vs the expanding home-win-rate baseline: > 0 means the model adds information */
    brierSkill: homeBaseBrier > 0 ? 1 - brier / homeBaseBrier : 0,
  };
}

/**
 * Split binary (home/away) predictions at `from` (inclusive, YYYY-MM-DD).
 * Only graded, non-tie predictions count — the same population the engine grades.
 */
export function binarySplit(predictions, from = DEFAULT_HOLDOUT_FROM) {
  const tunedOn = [];
  const holdout = [];
  for (const prediction of predictions) {
    if (!prediction.graded || prediction.tie) continue;
    (prediction.date >= from ? holdout : tunedOn).push(prediction);
  }
  return { tunedOn: binaryMetrics(tunedOn), holdout: binaryMetrics(holdout) };
}

const OUTCOMES = ['home', 'draw', 'away'];

function rankedProbabilityScore(p, outcome) {
  const o = OUTCOMES.map(name => (name === outcome ? 1 : 0));
  const cum1 = p[0] - o[0];
  const cum2 = p[0] + p[1] - o[0] - o[1];
  return (cum1 * cum1 + cum2 * cum2) / 2;
}

function threeWayMetrics(rows) {
  if (rows.length === 0) return null;
  let correct = 0;
  let rps = 0;
  let baselineRps = 0;
  let logLoss = 0;
  for (const row of rows) {
    const pick = row.p.indexOf(Math.max(...row.p));
    if (OUTCOMES[pick] === row.outcome) correct += 1;
    rps += rankedProbabilityScore(row.p, row.outcome);
    baselineRps += rankedProbabilityScore(row.baseline, row.outcome);
    logLoss += -Math.log(Math.max(EPSILON, row.p[OUTCOMES.indexOf(row.outcome)]));
  }
  const n = rows.length;
  return {
    n,
    accuracy: correct / n,
    accuracyCI90: wilson90(correct, n),
    rps: rps / n,
    baselineRps: baselineRps / n,
    logLoss: logLoss / n,
    /** Skill vs the expanding league-frequency baseline: > 0 means the model adds information */
    rpsSkill: baselineRps > 0 ? 1 - rps / baselineRps : 0,
  };
}

/**
 * Split soccer 3-way predictions (array of per-league results, each with
 * date-ordered `predictions`) at `from`. The baseline is each league's
 * expanding outcome frequency (Laplace-smoothed), computed walk-forward from
 * every earlier fixture in that league — the same information set the model had.
 */
export function soccerSplit(leagueResults, from = DEFAULT_HOLDOUT_FROM) {
  const tunedOn = [];
  const holdout = [];
  for (const league of leagueResults) {
    const counts = { home: 1, draw: 1, away: 1 };
    const ordered = [...league.predictions].sort((a, b) => a.date.localeCompare(b.date));
    for (const record of ordered) {
      const total = counts.home + counts.draw + counts.away;
      if (record.graded) {
        const row = {
          p: [record.pHome, record.pDraw, record.pAway],
          baseline: [counts.home / total, counts.draw / total, counts.away / total],
          outcome: record.outcome,
        };
        (record.date >= from ? holdout : tunedOn).push(row);
      }
      counts[record.outcome] += 1;
    }
  }
  return { tunedOn: threeWayMetrics(tunedOn), holdout: threeWayMetrics(holdout) };
}
