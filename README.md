# MILI — AI Sports Analyst Engine

MILI is a TypeScript sports-analytics engine wrapped in a conversational agent. Ask it a question in plain English — *"is this hot streak real?"*, *"Perdomo vs Lindor this season"*, *"who takes the best shots in the NBA?"* — and it plans the tool calls, pulls live data, runs the statistical models, and streams back an answer with charts.

It is built as a dual-entry npm package (`@ball-knowledge/mili` with separate `./client` and `./server` exports) plus a Next.js harness for development and QA. It powers **Ask Mili** inside [Stat Grounds](https://apps.apple.com/us/app/stat-grounds/id6761238220), the sports app on the iOS App Store.

![MLB hitter comparison rendered by the chart engine](docs/previews/perdomo-lindor-mili-preview.svg)

## How it works

**Agentic tool-calling, end to end.** A Gemini model runs a bounded reasoning loop (max 8 iterations) over **99 typed tool definitions** spanning NBA, NFL, MLB, college basketball, college football, soccer, and betting markets. Each tool maps to a cached Supabase-backed handler that hits live data sources:

- MLB Stats API + Baseball Savant (Statcast expected stats, percentiles, sprint speed)
- stats.nba.com (shot zones, clutch splits, ratings)
- Understat (soccer xG)
- The Odds API, Polymarket, and sportsbook aggregation for market prices

There are no embeddings and no retrieval index by design — sports data goes stale in minutes, so every answer is computed from live sources at ask time.

## The math core

`src/lib/math/` is ~1,900 lines of dependency-free statistics used by every model above it:

| Module | What's inside |
|---|---|
| `bayesian.ts` | Beta-Binomial conjugate updating, informative priors, empirical-Bayes shrinkage, Bayesian Elo |
| `distributions.ts` | Normal/Poisson machinery for scoring models |
| `regression.ts` | Regression-to-mean estimators used by the "is it sustainable?" tools |
| `statistics.ts` | Descriptive stats, league-relative z-scoring |
| `value.ts` | Expected value and edge calculation against market odds |

On top of that sit per-sport metrics (`nba-shot-value.ts` decomposes offense into shot *quality* vs shot *making* via expected points per shot; `nba-clutch.ts` flags unsustainable close-game records), a game predictor (`model/predictor.ts`), and a four-source odds engine that blends sportsbook and prediction-market prices, weighted toward market consensus.

## Predictions grade themselves

Every forecast the system makes can be logged with its win probability (`qa/prediction-snapshots/`), then scored against real results:

```bash
npm run score:snapshot   # grades a snapshot against actual outcomes
```

Snapshot grading normalizes team names fuzzily, marks each pick right or wrong, and reports calibration — so model changes are judged on recorded predictions, not vibes. Supabase tables (`mili_predictions`, `mili_value_log`) keep the audit trail.

## Backtested, per sport

`src/lib/backtest/` replays every finished game in the cache in date order, predicting each one from state built only from earlier games (incremental Elo + a periodically refit logistic regression — the same math the live predictor uses), then grading against the real result. No lookahead by construction: `npm run backtest:selftest` asserts that the prediction for game *k* is byte-identical whether the engine sees games `[0..k]` or the full season, alongside a hand-computed Elo chain that locks the arithmetic to the production engine.

Measured on ~6,500 real games (August 2026):

| Sport | Graded | Accuracy | Home-pick baseline | Brier | Verdict |
| --- | --- | --- | --- | --- | --- |
| NBA | 649 | **69.2%** | 56.0% | 0.197 | Real signal, well calibrated |
| NCAAB | 1,709 | **65.2%** | 59.8% | 0.215 | Solid edge over baseline |
| NHL | 580 | **57.9%** | 52.2% | 0.245 | Modest edge; ensemble beats either source alone |
| MLB | 2,251 | 53.9% | 53.2% | 0.249 | ≈ home-pick — game-level features can't see starting pitchers |
| NFL / CFB | 0 | — | — | — | Not enough cached history to grade honestly |

High-confidence picks are trustworthy where it matters: NBA picks at 75%+ confidence hit 85.9%, NCAAB 84.8%. The full report (calibration curves, per-source breakdown, monthly drift) lands in `qa/backtest/`:

```bash
npm run backtest   # walk-forward backtest across all cached sports
```

## Charts are first-class output

`src/components/MiliVisualization.tsx` is a from-scratch SVG chart renderer — no charting library — that draws four chart kinds: grouped bars, donut, single-player radial profiles, and multi-player radar overlays. The model emits a typed visualization payload (a discriminated union over the four kinds) as part of its streamed response, and the client renders it. Light and dark themes supported.

## Guardrails

`src/lib/security.ts` treats cost and safety as product features:

- Sliding-window per-user rate limits and per-tier daily caps
- **Global hourly ceilings on Gemini and Polymarket calls** — the whole system fails closed before a bill can run away
- Output scrubbing that redacts key names and secret-shaped strings from model responses
- Postgres RLS with service-role separation (`sql/migration.sql`)

## Stack

TypeScript · Gemini (function calling) · Supabase (Postgres + RLS) · Next.js 14 harness · tsup dual-entry build

## Status

Private beta. MILI is the analytics engine behind Ask Mili in [Stat Grounds](https://apps.apple.com/us/app/stat-grounds/id6761238220), built by [Studio Mili](https://studiomili.com).
