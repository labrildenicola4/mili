# Per-Sport Backtest Report

- Generated: 2026-08-09
- Dataset: 6546 final games from espn_games_cache across 6 sport(s), as of 2026-08-09
- Method: walk-forward replay. Each game is predicted from state built only from
  earlier games (incremental Elo + periodically refit logistic regression), then the
  result updates state. No lookahead; see `scripts/backtest-selftest.mjs` for the
  prefix-invariance check that enforces this.
- Model under test: the production ensemble from `src/lib/model/predictor.ts`
  (Elo 0.4 + logistic regression 0.35, renormalized). The market-odds source never
  activates because historical odds were not captured — these numbers measure the
  model alone.

## Summary: how good is the model at each sport?

| Sport | Graded games | Model accuracy | Home-pick baseline | Edge | Brier | Brier skill | Rating |
| --- | --- | --- | --- | --- | --- | --- | --- |
| NBA | 649 | 69.2% | 56.0% | +13.2 pts | 0.1974 | 0.200 | good |
| MLB | 2251 | 53.9% | 53.2% | +0.7 pts | 0.2489 | 0.000 | acceptable |
| NHL | 580 | 57.9% | 52.2% | +5.7 pts | 0.2445 | 0.021 | acceptable |
| NCAA Basketball | 1709 | 65.2% | 59.8% | +5.4 pts | 0.2145 | 0.102 | acceptable |
| College Football | 0 | — | — | — | — | — | insufficient data |
| NFL | 0 | — | — | — | — | — | insufficient data |

*Home-pick baseline = the home team's win rate over the graded games (what "always
pick home" scores). Brier: 0 is perfect, 0.25 is a coin flip. Brier skill > 0 beats
always predicting the base rate. Ratings use the thresholds in `src/lib/math/statistics.ts`.*

## NBA

- Games in dataset: 738 (replayed 738, skipped 0 score-less)
- Graded: 649 — warm-up excluded 89 (either team under 5 prior games)
- Home win rate (graded window basis): 56.0%
- Regression: 12 refits over 649 training rows; active for 599/649 graded games

| Source | n | Accuracy | 90% CI | Brier | Brier skill | Log loss | ECE |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Elo | 649 | 69.0% (448-201) | 66.0%–72.0% | 0.1972 | 0.201 | 0.5781 | 5.33% |
| Regression | 599 | 68.4% (410-189) | 65.3%–71.6% | 0.1986 | 0.195 | 0.5812 | 3.84% |
| **Ensemble** | 649 | 69.2% (449-200) | 66.2%–72.2% | 0.1974 | 0.200 | 0.5781 | 4.01% |
| Home-rate baseline | 649 | 55.6% (361-288) | 52.4%–58.8% | 0.2476 | -0.003 | 0.6883 | 1.08% |

### Calibration (ensemble)

| Forecast bin | n | Avg forecast | Observed home-win rate | Gap |
| --- | --- | --- | --- | --- |
| 0%–10% | 7 | 8.0% | 0.0% | 8.0% |
| 10%–20% | 32 | 14.5% | 12.5% | 2.0% |
| 20%–30% | 43 | 25.7% | 14.0% | 11.7% |
| 30%–40% | 69 | 35.0% | 34.8% | 0.2% |
| 40%–50% | 89 | 45.9% | 47.2% | 1.2% |
| 50%–60% | 115 | 55.4% | 50.4% | 5.0% |
| 60%–70% | 112 | 64.6% | 69.6% | 5.0% |
| 70%–80% | 92 | 74.6% | 79.3% | 4.7% |
| 80%–90% | 56 | 84.3% | 82.1% | 2.2% |
| 90%–100% | 34 | 93.0% | 88.2% | 4.7% |

### Accuracy by pick confidence (ensemble)

| Confidence | n | Accuracy | Avg confidence |
| --- | --- | --- | --- |
| 50%–55% | 105 | 57.1% | 52.5% |
| 55%–65% | 195 | 58.5% | 59.9% |
| 65%–75% | 158 | 70.3% | 69.6% |
| 75%–100% | 191 | 85.9% | 84.0% |

### By month (ensemble)

| Month | n | Accuracy | Brier |
| --- | --- | --- | --- |
| 2026-01 | 57 | 57.9% | 0.2418 |
| 2026-02 | 166 | 62.0% | 0.2271 |
| 2026-03 | 239 | 76.2% | 0.1719 |
| 2026-04 | 144 | 74.3% | 0.1805 |
| 2026-05 | 38 | 60.5% | 0.2122 |
| 2026-06 | 5 | 20.0% | 0.2968 |

## MLB

- Games in dataset: 2357 (replayed 2355, skipped 2 score-less)
- Graded: 2251 — warm-up excluded 81 (either team under 5 prior games), tied finals excluded 23
- Home win rate (graded window basis): 53.2%
- Regression: 45 refits over 2272 training rows; active for 2201/2251 graded games

| Source | n | Accuracy | 90% CI | Brier | Brier skill | Log loss | ECE |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Elo | 2251 | 54.1% (1218-1033) | 52.4%–55.8% | 0.2495 | -0.002 | 0.6924 | 3.11% |
| Regression | 2201 | 52.1% (1147-1054) | 50.4%–53.9% | 0.2532 | -0.017 | 0.7008 | 4.21% |
| **Ensemble** | 2251 | 53.9% (1213-1038) | 52.2%–55.6% | 0.2489 | 0.000 | 0.6911 | 2.35% |
| Home-rate baseline | 2251 | 52.9% (1190-1061) | 51.1%–54.6% | 0.2494 | -0.002 | 0.6920 | 0.92% |

### Calibration (ensemble)

| Forecast bin | n | Avg forecast | Observed home-win rate | Gap |
| --- | --- | --- | --- | --- |
| 30%–40% | 61 | 37.8% | 31.1% | 6.7% |
| 40%–50% | 564 | 46.2% | 50.5% | 4.3% |
| 50%–60% | 1328 | 54.6% | 54.6% | 0.0% |
| 60%–70% | 283 | 63.2% | 55.1% | 8.0% |
| 70%–80% | 14 | 71.9% | 78.6% | 6.7% |
| 80%–90% | 1 | 80.0% | 0.0% | 80.0% |

### Accuracy by pick confidence (ensemble)

| Confidence | n | Accuracy | Avg confidence |
| --- | --- | --- | --- |
| 50%–55% | 1127 | 52.4% | 52.4% |
| 55%–65% | 1036 | 55.6% | 58.5% |
| 65%–75% | 85 | 52.9% | 67.3% |
| 75%–100% | 3 | 33.3% | 77.0% |

### By month (ensemble)

| Month | n | Accuracy | Brier |
| --- | --- | --- | --- |
| 2025-04 | 2 | 50.0% | 0.2376 |
| 2025-06 | 4 | 75.0% | 0.2129 |
| 2025-07 | 27 | 44.4% | 0.2549 |
| 2025-08 | 15 | 40.0% | 0.2657 |
| 2025-09 | 15 | 46.7% | 0.2756 |
| 2025-10 | 1 | 0.0% | 0.3387 |
| 2026-02 | 124 | 54.0% | 0.2562 |
| 2026-03 | 380 | 56.1% | 0.2469 |
| 2026-04 | 392 | 52.8% | 0.2499 |
| 2026-05 | 419 | 54.9% | 0.2455 |
| 2026-06 | 394 | 49.5% | 0.2536 |
| 2026-07 | 371 | 56.6% | 0.2464 |
| 2026-08 | 107 | 57.9% | 0.2417 |

## NHL

- Games in dataset: 672 (replayed 672, skipped 0 score-less)
- Graded: 580 — warm-up excluded 92 (either team under 5 prior games)
- Home win rate (graded window basis): 52.2%
- Regression: 11 refits over 580 training rows; active for 530/580 graded games

| Source | n | Accuracy | 90% CI | Brier | Brier skill | Log loss | ECE |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Elo | 580 | 56.4% (327-253) | 53.0%–59.8% | 0.2437 | 0.024 | 0.6805 | 4.10% |
| Regression | 530 | 54.7% (290-240) | 51.2%–58.3% | 0.2542 | -0.018 | 0.7032 | 5.54% |
| **Ensemble** | 580 | 57.9% (336-244) | 54.6%–61.3% | 0.2445 | 0.021 | 0.6822 | 4.60% |
| Home-rate baseline | 580 | 51.7% (300-280) | 48.3%–55.1% | 0.2508 | -0.004 | 0.6947 | 1.66% |

### Calibration (ensemble)

| Forecast bin | n | Avg forecast | Observed home-win rate | Gap |
| --- | --- | --- | --- | --- |
| 20%–30% | 1 | 29.7% | 0.0% | 29.7% |
| 30%–40% | 13 | 38.3% | 23.1% | 15.2% |
| 40%–50% | 148 | 46.1% | 40.5% | 5.6% |
| 50%–60% | 275 | 55.0% | 56.7% | 1.7% |
| 60%–70% | 130 | 63.9% | 55.4% | 8.5% |
| 70%–80% | 13 | 72.0% | 69.2% | 2.8% |

### Accuracy by pick confidence (ensemble)

| Confidence | n | Accuracy | Avg confidence |
| --- | --- | --- | --- |
| 50%–55% | 230 | 54.3% | 52.3% |
| 55%–65% | 292 | 60.6% | 59.1% |
| 65%–75% | 57 | 57.9% | 67.9% |
| 75%–100% | 1 | 100.0% | 75.4% |

### By month (ensemble)

| Month | n | Accuracy | Brier |
| --- | --- | --- | --- |
| 2026-01 | 57 | 57.9% | 0.2375 |
| 2026-02 | 74 | 58.1% | 0.2340 |
| 2026-03 | 242 | 55.8% | 0.2526 |
| 2026-04 | 166 | 60.8% | 0.2406 |
| 2026-05 | 35 | 57.1% | 0.2429 |
| 2026-06 | 6 | 66.7% | 0.2319 |

## NCAA Basketball

- Games in dataset: 2706 (replayed 2705, skipped 1 score-less)
- Graded: 1709 — warm-up excluded 996 (either team under 5 prior games)
- Home win rate (graded window basis): 59.8%
- Regression: 34 refits over 1709 training rows; active for 1659/1709 graded games

| Source | n | Accuracy | 90% CI | Brier | Brier skill | Log loss | ECE |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Elo | 1709 | 65.8% (1125-584) | 63.9%–67.7% | 0.2167 | 0.093 | 0.6225 | 3.24% |
| Regression | 1659 | 64.9% (1077-582) | 63.0%–66.8% | 0.2168 | 0.094 | 0.6215 | 4.11% |
| **Ensemble** | 1709 | 65.2% (1114-595) | 63.3%–67.1% | 0.2145 | 0.102 | 0.6169 | 2.81% |
| Home-rate baseline | 1709 | 60.6% (1035-674) | 58.6%–62.5% | 0.2391 | -0.001 | 0.6713 | 1.90% |

### Calibration (ensemble)

| Forecast bin | n | Avg forecast | Observed home-win rate | Gap |
| --- | --- | --- | --- | --- |
| 10%–20% | 5 | 18.1% | 0.0% | 18.1% |
| 20%–30% | 55 | 26.4% | 23.6% | 2.7% |
| 30%–40% | 143 | 35.6% | 33.6% | 2.1% |
| 40%–50% | 266 | 45.4% | 50.4% | 4.9% |
| 50%–60% | 378 | 55.1% | 57.7% | 2.6% |
| 60%–70% | 432 | 64.9% | 63.7% | 1.3% |
| 70%–80% | 314 | 74.9% | 77.4% | 2.5% |
| 80%–90% | 106 | 83.2% | 88.7% | 5.5% |
| 90%–100% | 10 | 91.9% | 100.0% | 8.1% |

### Accuracy by pick confidence (ensemble)

| Confidence | n | Accuracy | Avg confidence |
| --- | --- | --- | --- |
| 50%–55% | 322 | 54.3% | 52.4% |
| 55%–65% | 622 | 56.9% | 59.8% |
| 65%–75% | 475 | 71.4% | 69.5% |
| 75%–100% | 290 | 84.8% | 80.1% |

### By month (ensemble)

| Month | n | Accuracy | Brier |
| --- | --- | --- | --- |
| 2026-01 | 3 | 100.0% | 0.1025 |
| 2026-02 | 1080 | 66.0% | 0.2129 |
| 2026-03 | 613 | 64.1% | 0.2168 |
| 2026-04 | 13 | 38.5% | 0.2731 |

## College Football

- Games in dataset: 52 (replayed 52, skipped 0 score-less)
- Graded: 0 — warm-up excluded 52 (either team under 5 prior games)
- Home win rate (graded window basis): 67.3%
- Regression: 0 refits over 0 training rows; active for 0/0 graded games

Not enough graded games to score this sport.

## NFL

- Games in dataset: 21 (replayed 21, skipped 0 score-less)
- Graded: 0 — warm-up excluded 21 (either team under 5 prior games)
- Home win rate (graded window basis): 47.6%
- Regression: 0 refits over 0 training rows; active for 0/0 graded games

Not enough graded games to score this sport.

## Limitations

- The cache holds roughly one season per sport (less for NFL/CFB), so small-sample
  sports have wide confidence intervals — read the CI column, not just the point estimate.
- Cache coverage is thin before January 2026, so graded games concentrate in the
  2026 portion of each season — treat these as current-season measurements, not
  multi-season averages.
- Elo carries across the season boundary inside the cache window, and the earliest
  weeks lean on the warm-up gate rather than mature ratings.
- No injuries, lineups, travel, or market odds: this is the pure statistical core.
- Neutral-site games get no home-Elo bonus here (matches the Elo updater; the live
  `predictGame` currently always adds the bonus — a known discrepancy this backtest sidesteps).
- Teams are keyed by ESPN id, so the live fuzzy team-name matching layer is not measured here.

