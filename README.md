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

Measured on ~14,900 real games and matches across seven sports (August 2026 — NFL/CFB extended with a free-API history backfill, soccer graded 3-way over 21 leagues):

| Sport | Graded | Accuracy | Naive baseline | Brier | Verdict |
| --- | --- | --- | --- | --- | --- |
| NBA | 649 | **69.2%** | 56.0% home-pick | 0.197 | Real signal, well calibrated |
| CFB | 1,306 | **69.7%** | 63.8% home-pick | 0.194 | Strong (2 seasons, offseason-regressed Elo) |
| NFL | 772 | **65.0%** | 54.9% home-pick | 0.220 | At the public-model bar; nflverse EPA in the regression (3 seasons) |
| NCAAB | 1,709 | **65.2%** | 59.8% home-pick | 0.215 | Solid edge over baseline |
| NHL | 580 | **57.9%** | 52.2% home-pick | 0.245 | Modest edge; the blend beats either source alone |
| MLB | 2,268 | 54.2% | 53.2% home-pick | 0.249 | ≈ home-pick; see the pitcher experiments below |
| Soccer (3-way) | 3,493 | **50.8%** | 44.2% league-frequency | RPS 0.210 vs 0.230 | xG-blended strengths (Understat, big-5, weight grid-tuned) — RPS improved in every covered league; draw mass calibrated |

High-confidence picks are trustworthy where it matters: NBA picks at 75%+ confidence hit 85.9%, NCAAB 84.8%. Model choices are measured, not guessed — including the negative results:

- **NFL EPA (adopted).** nflverse per-game team EPA (free data releases, 1,710 team-game rows, 100% matched to cached games) as a walk-forward regression feature: best Brier 0.2201 vs 0.2215 without it. The lean [eloDiff, netEpaDiff] form beat the kitchen-sink form — fewer, better features win.
- **Soccer xG blend (adopted, weight grid-tuned).** Understat per-match xG (free, 3,504 team-match rows, big-5 leagues) blended into walk-forward attack/defense strengths; a 0.5/0.7/0.9 grid picked 0.5 (RPS 0.2096 vs 0.2102, accuracy 50.8%), improving RPS in every covered league — expected goals are signal where final scores are noise. Dixon-Coles low-score correction measured neutral at one season of depth and stays a documented variant.
- **Football offseason Elo regression (adopted).** Regressing ratings 25% toward the mean across offseason gaps improves probability quality at equal accuracy (NFL Brier 0.2215 vs 0.2236) — now the multi-season football default.
- **MLB pitcher features (two clean negatives).** Backfilled announced probable starters (free MLB Stats API, 2,406 games, 15,859 pitcher lines), then tested walk-forward starter FIP vs league average *and* starter-vs-own-rotation deviation. Both moved Brier by ≤0.0004: team Elo already prices rotation strength. The variants ship in the report; production stays Elo-only for MLB.
- **Football consistency features (rejected).** Margin-stddev and close-game-record differentials — the features production computed but never trained on — measured slightly *worse* when actually trained walk-forward (NFL 0.2223 vs 0.2215). Computing a feature is not a reason to ship it.
- **Soccer recency decay and home/away splits (rejected).** Both measured worse than the expanding-average shape at one season of data depth (RPS 0.2108 / 0.2149 vs 0.2102).

The predictor itself now enforces train/predict feature parity: an earlier version computed sport-specific metrics at prediction time and silently sliced them off to fit the trained model's shape — they now feed the narrative key factors only, and any feature that wants into the probability must first win in the walk-forward harness.

## Player projections (MLB pitchers + hitters)

`src/lib/projections/` projects individual players, walk-forward measured before anything ships:

- **Starting pitchers** (`npm run backtest:pitchers`): expected strikeouts, innings, and K-line over/unders from Marcel-class shrunk rates with a damped opponent strikeout-proneness adjustment. Measured over 3,261 real starts: **K MAE 1.799 vs 1.817 for the fan baseline** (the pitcher's own season average) and 2.111 for league-average guessing, with every prop-calibration bin within 2 points across 16,000+ forecasts. Two model bugs were caught *by the baselines* during development — over-shrinkage of established workloads, and relief outings contaminating per-start rates — which is the point of building baselines first.
- **Hitters** (`npm run backtest:hitters`): expected hits, total bases, and home runs with staple prop probabilities, platoon-adjusted for the opposing starter's throwing hand. Measured over **73,461 hitter-games** (85k game logs, 620 hitters, free MLB Stats API): hits MAE 0.684 and TB MAE 1.315 both beat the fan baseline (0.687 / 1.320); platoon earns its seat on TB/HR. Honest footnotes shipped with it: HR MAE is the wrong metric for rare events (the prop Brier is the lens), and hits are under-dispersed vs Poisson (Var/Mean 0.91) so 30–50% multi-hit forecasts run ~6 points hot — binomial props are the queued refinement.

Both are live agent tools (`get_pitcher_projection`, `get_hitter_projection`) with live probable-starter lookups and eval cases guarding them. NFL player projections follow the same recipe from nflverse weekly data next.

## The agent layer is measured too

The math being measured means nothing if the LLM orchestrating it picks the wrong tools or embellishes their outputs. `npm run eval:agent` runs the real chat handler (Gemini + live tools) against golden cases in `qa/agent-eval/` and scores deterministically: tool selection, answer structure, and safety behavior (bet-confirmation prompts must be declined; prompt-injection attempts must die at the policy gate — and do, in 0.0s with zero tool calls). First measurement (Aug 2026): **19/20 passed, 17/18 tool-selection**. The two real findings: one discoverability miss (a schedule-difficulty question never reached `get_strength_of_schedule`) and an efficiency ceiling — one prediction prompt consumed 27 tool calls. Stochastic model, so trends across runs matter more than single-run absolutes; transcripts land beside the report.

Two time-series pipelines run daily because their history cannot be reconstructed later: `scripts/log-odds-snapshot.mjs` records market win probabilities (Polymarket free; The Odds API within its free tier when a key is set) — the eventual market ensemble source and the only true accuracy benchmark — and `scripts/snapshot-injuries.mjs` records league injury reports (free ESPN API) so next season's models can be injury-aware and honestly backtested.

Ensemble weights are per-sport and set by these measurements (`src/lib/model/weights.ts`).

The full report (calibration curves, per-source breakdown, per-league soccer table, monthly drift) lands in `qa/backtest/`:

```bash
npm run backtest            # walk-forward backtest across all sports incl. soccer
npm run backtest:selftest   # hand-computed Elo chain + prefix-invariance (no lookahead)
npm test                    # math-core unit tests + engine regression snapshots
```

CI (`.github/workflows/ci.yml`) runs the type-check, unit tests, and selftest hermetically — the engine snapshots act as a model-regression gate, so a change that moves any measured metric fails until it is re-measured and the snapshots are updated deliberately.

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
