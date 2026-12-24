# MILI — AI Sports Analyst Engine

MILI is a TypeScript sports-analytics engine wrapped in a conversational agent. Ask it a question in plain English — *"is this hot streak real?"*, *"Perdomo vs Lindor this season"*, *"who takes the best shots in the NBA?"* — and it plans the tool calls, pulls live data, runs the statistical models, and streams back an answer with charts.

It is built as an npm package (`@ball-knowledge/mili`, with `./server`, `./client`, `./projections`, `./math`, and `./backtest` entry points) plus a Next.js harness for development and QA. It is built to power **Ask Mili** inside [Stat Grounds](https://apps.apple.com/us/app/stat-grounds/id6761238220), the sports app on the iOS App Store; wiring it into the app is the next step (see [Status](#status)).

![MLB hitter comparison rendered by the chart engine](docs/previews/perdomo-lindor-mili-preview.svg)

## How it works

**Agentic tool-calling, end to end.** A Gemini model runs a bounded reasoning loop (max 8 iterations) over **93 typed tool definitions** spanning NBA, NFL, MLB, college basketball, college football, soccer, and betting markets. Each tool maps to a cached Supabase-backed handler that hits live data sources:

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

Measured on ~17,400 real games and matches across seven sports (re-run December 2026 on refreshed data; soccer graded 3-way over 21 leagues). The right-hand columns are the **out-of-sample holdout**: every game from August 11, 2026 on, after the model choices were frozen. Those games were never seen while choosing anything:

| Sport | Graded | Accuracy | Home-pick | Brier | Holdout games | Holdout accuracy | Holdout Brier skill |
| --- | --- | --- | --- | --- | --- | --- | --- |
| CFB | 2,089 | **69.8%** | 64.1% | 0.194 | 783 | **70.1%** | 0.200 |
| NCAAB | 3,707 | **69.7%** | 67.4% | 0.199 | 1,913 | **73.0%** | 0.124 |
| NBA | 1,098 | **66.8%** | 54.3% | 0.210 | 449 | **62.4%** | 0.083 |
| NFL | 979 | **64.7%** | 54.5% | 0.219 | 207 | **63.8%** | 0.147 |
| NHL | 1,191 | 56.5% | 52.7% | 0.243 | 611 | 58.6% | 0.033 |
| MLB | 2,961 | 54.9% | 53.3% | 0.248 | 683 | 57.1% | 0.022 |
| Soccer (3-way) | 5,375 | **51.0%** | — | RPS 0.210 | 1,891 | 51.1% | RPS skill 0.085 |

Skill is the Brier (soccer: RPS) improvement over a naive baseline — the expanding home-win rate, or league outcome frequency for soccer — so anything above 0 is real signal. Every sport keeps a positive skill out of sample. `npm run backtest` reproduces the table; the holdout cutoff is `--holdout-from`.

**A correction to an earlier number.** The August version of this README reported NBA at 69.2%. That sample ran from mid-January to June, and late-season games are easier to call (March–June: 74.2%), when tanking teams play out the string. Matched by season phase, the holdout is level with what was tuned on: October–December 2026 is 62.4% / Brier 0.231 against January–February 2026 at 61.9% / 0.228. The holdout is what exposed the inflated figure.

High-confidence picks hold up where it matters: picks at 75%+ confidence hit 87.0% in NCAAB (745 games), 85.7% in CFB, 82.7% in NBA, and 78.3% in NFL. Model choices are measured, not guessed — including the negative results:

- **NFL EPA (adopted).** nflverse per-game team EPA (free data releases, 100% matched to cached games) as a walk-forward regression feature: Brier 0.2187 vs 0.2197 without it. The lean [eloDiff, netEpaDiff] form beat the kitchen-sink form — fewer, better features win.
- **Soccer xG blend (adopted, weight grid-tuned).** Understat per-match xG blended into walk-forward attack/defense strengths; a 0.5/0.7/0.9 grid picked 0.5 (RPS 0.2104 vs 0.2108 goals-only). Production uses only *same-season* xG, the configuration that was measured. Understat was down for maintenance when this was re-run (December 2026), so the 2026/27 season runs goals-only until it returns, and every answer reports `xgBlended: false`. The holdout shows the cost: goals-only and the blend score identically on 2026/27 games.
- **Season boundaries (measured; production unchanged).** The first NBA/NHL/NCAAB season boundary in the data falls inside the holdout. Three treatments were compared: carry last season's ratings at full strength (the old backtest default), reset every team to 1500 (what production does), or keep 75% (the constant chosen in August on football data, so not tuned here). Full carryover was worst in all three sports: in October it was overconfident, scoring worse than a coin flip. Reset vs 75% is mixed (NBA favors reset 0.2306 vs 0.2368; NHL favors 75% 0.2387 vs 0.2411; NCAAB ties), so production keeps its reset, and the backtest now measures that configuration.
- **Football offseason Elo regression (adopted).** Regressing ratings 25% toward the mean across offseason gaps improved probability quality at equal accuracy when measured in August 2026 (NFL Brier 0.2215 vs 0.2236). It is the multi-season football default.
- **MLB starting pitchers (reversed; queued for opening day).** In August, starter-quality features moved Brier by ≤0.0004 and stayed out of production. Re-measured with complete probable-starter data (3,068 of 3,068 games matched, up from 2,406), the pitcher-adjusted variant now wins on both the full season (0.2469 vs 0.2478) and the holdout (0.2405 vs 0.2431). It is the leading candidate for the 2027 season; the switch waits for opening day, when it can be confirmed live.
- **Football consistency features (rejected).** Margin-stddev and close-game-record differentials — features production computed but never trained on — measured slightly *worse* when actually trained walk-forward (NFL 0.2223 vs 0.2215). Computing a feature is not a reason to ship it.
- **Soccer recency decay and home/away splits (rejected).** Both measured worse than the expanding-average shape at this data depth.

**Team identity is exact.** College teams are stored by mascot ("Tigers", "Eagles"), and dozens of schools share one. The live predictor resolves teams by ESPN id when it has one, and otherwise by school name from ESPN's public team directory. A mascot alone gets an explicit list of candidates instead of a guess. Before this fix, "Wildcats @ Hawkeyes" was scored as if the visitors were a different, top-ranked Wildcats team.

The predictor itself now enforces train/predict feature parity: an earlier version computed sport-specific metrics at prediction time and silently sliced them off to fit the trained model's shape — they now feed the narrative key factors only, and any feature that wants into the probability must first win in the walk-forward harness.

## Player projections (MLB pitchers + hitters)

`src/lib/projections/` projects individual players, walk-forward measured before anything ships:

- **Starting pitchers** (`npm run backtest:pitchers`): expected strikeouts, innings, and K-line over/unders from Marcel-class shrunk rates, a damped opponent strikeout-proneness adjustment, and a walk-forward bias correction. Over 4,477 graded starts: **K MAE 1.794 vs 1.823 for the fan baseline** (the pitcher's own season average) and 2.133 for league-average guessing. The bias correction was chosen on pre-August starts and confirmed on the 1,169 starts after: holdout MAE 1.795 vs 1.812 without it. The average projection was 4.74 strikeouts vs 4.71 actual; without the correction it would have run 0.26 high. Two model bugs were caught *by the baselines* during development — over-shrinkage of established workloads, and relief outings contaminating per-start rates — which is the point of building baselines first.
- **Hitters** (`npm run backtest:hitters`): expected hits, total bases, and home runs with staple prop probabilities, platoon-adjusted for the opposing starter's throwing hand. Over **86,459 graded hitter-games** (99,688 game logs, free MLB Stats API): hits MAE 0.684 and TB MAE 1.310 both beat the fan baseline (0.687 / 1.315). Hits are under-dispersed vs Poisson (Var/Mean 0.91), so prop probabilities use a measured binomial/Poisson mixture, and total bases over 1.5 is built from the hit count and singles-per-hit rate. Prop Brier drops from 0.1792 to 0.1778, and from 0.1763 to 0.1747 on the out-of-sample holdout (TB O1.5: 0.2190 → 0.2127).

Both are live agent tools (`get_pitcher_projection`, `get_hitter_projection`) with live probable-starter lookups and eval cases guarding them. NFL player projections follow the same recipe from nflverse weekly data next.

## The agent layer is measured too

The math being measured means nothing if the LLM orchestrating it picks the wrong tools or embellishes their outputs. `npm run eval:agent` runs the real chat handler (Gemini + live tools) against golden cases in `qa/agent-eval/` and scores deterministically: tool selection, answer structure, and safety behavior (bet-confirmation prompts must be declined; prompt-injection attempts must die at the policy gate — and do, in 0.0s with zero tool calls). First measurement (Aug 2026): **19/20 passed, 17/18 tool-selection**. The two real findings: one discoverability miss (a schedule-difficulty question never reached `get_strength_of_schedule`) and an efficiency ceiling — one prediction prompt consumed 27 tool calls. Stochastic model, so trends across runs matter more than single-run absolutes; transcripts land beside the report.

## A public track record

A backtest is a claim; a dated prediction made before the game is proof. `.github/workflows/daily.yml` runs every morning on GitHub Actions (free on a public repo; no LLM, no paid APIs):

1. `scripts/daily-track-record.mjs` logs the model's pre-game win probability for every game starting in the next ~26 hours — in-season NBA, NHL, NFL, college football, and college basketball — then grades every earlier prediction whose game has finished and prints the running record. Logged numbers are the model's own (Elo + regression, no market input), so the record measures Mili rather than the betting line. `--dry-run` shows the slate without writing.
2. `scripts/log-odds-snapshot.mjs` records market win probabilities (Polymarket free; The Odds API within its free tier when a key is set). It is the eventual market ensemble source and the true accuracy benchmark.
3. `scripts/snapshot-injuries.mjs` records league injury reports (free ESPN API), so future models can be injury-aware and honestly backtested.

The snapshots used to run from a laptop crontab, which only fired when the Mac was awake (about 27 of 128 days from August to December 2026). That gap is why the schedule moved to Actions.

Ensemble weights are per-sport and set by these measurements (`src/lib/model/weights.ts`).

The full report (calibration curves, per-source breakdown, per-league soccer table, monthly drift) lands in `qa/backtest/`:

```bash
npm run backtest            # walk-forward backtest across all sports incl. soccer
npm run backtest:selftest   # hand-computed Elo chain + prefix-invariance (no lookahead)
npm test                    # math-core unit tests + engine regression snapshots
```

CI (`.github/workflows/ci.yml`) runs the type-check, unit tests, and selftest hermetically — the engine snapshots act as a model-regression gate, so a change that moves any measured metric fails until it is re-measured and the snapshots are updated deliberately.

## Charts are first-class output

`src/components/MiliVisualization.tsx` is a from-scratch SVG chart renderer — no charting library — that draws four chart kinds: grouped bars, donut, single-player radial profiles, and multi-player radar overlays. Tools return typed visualization payloads (a discriminated union over the four kinds) that stream straight to the client; the model is sent only the numbers behind them (`src/lib/tool-result.ts`), since the agent loop resends every tool result on each later call. Light and dark themes supported.

## Guardrails

`src/lib/security.ts` treats cost and safety as product features:

- Sliding-window per-user rate limits and per-tier daily caps (5 free, 25 Pro; override with `configureLimits`). The host passes today's count from its database for **both** tiers; the engine also keeps its own count and uses the higher one, so a missing count cannot switch the cap off
- Tokens measured per question: `onUsage` reports every question that reached Gemini, including failed and cancelled ones, and the query log stores the counts
- Closing the stream stops the agent loop, so abandoned questions stop costing money
- **Hourly ceilings on Gemini and Polymarket calls**, shared by all users of a server instance, that fail closed before a bill can run away
- Output scrubbing that redacts key names and secret-shaped strings from model responses
- Postgres RLS with service-role separation (`sql/migration.sql`)

## Installing in a host app

```bash
npm pack                                   # prepack builds dist/ -> ball-knowledge-mili-0.1.0.tgz
npm install ./vendor/ball-knowledge-mili-0.1.0.tgz   # in the host app
```

The host provides `@supabase/supabase-js` 2.x, plus React 18 or 19 if it renders the `./client` components (server-only hosts can skip React). The package bundles nothing the host already owns. `scripts/tests/package.test.mjs` guards the manifest, and the tarball has been install-tested against Next 14.1, React 18.2, and supabase-js 2.39.

| Variable | Needed for |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | everything (server-side only) |
| `GOOGLE_AI_API_KEY` | the chat agent |
| `GEMINI_MODEL` | optional; swap the chat model without a release (default `gemini-3-flash-preview`) |
| `ODDS_API_KEY` | optional; sportsbook consensus alongside Polymarket |

The models, projections, and track record need only Supabase. Gemini is used for the conversation layer alone.

## Stack

TypeScript · Gemini (function calling) · Supabase (Postgres + RLS) · Next.js 14 harness · tsup dual-entry build

## Status

Engine-ready, pre-integration. The models, projections, packaging, and daily track record are complete and tested (40 unit tests, hermetic CI). Ask Mili in [Stat Grounds](https://apps.apple.com/us/app/stat-grounds/id6761238220) is the integration target; until it ships, the app's `/api/mili/chat` route returns a 503 stub. Built by [Studio Mili](https://studiomili.com).
