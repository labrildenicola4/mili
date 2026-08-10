# Per-Sport Backtest Report

- Generated: 2026-08-10
- Dataset: 15421 finished games/matches, as of 2026-08-10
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
| MLB | 2268 | 54.2% | 53.2% | +1.1 pts | 0.2493 | -0.001 | acceptable |
| MLB (pitcher-adjusted) | 2268 | 54.1% | 53.2% | +0.9 pts | 0.2489 | 0.001 | acceptable |
| MLB (vs-rotation) | 2268 | 54.2% | 53.2% | +1.1 pts | 0.2489 | 0.001 | acceptable |
| MLB (vs-rotation-lean) | 2268 | 53.5% | 53.2% | +0.3 pts | 0.2492 | -0.000 | acceptable |
| NHL | 580 | 57.9% | 52.2% | +5.7 pts | 0.2445 | 0.021 | acceptable |
| NCAA Basketball | 1709 | 65.2% | 59.8% | +5.4 pts | 0.2145 | 0.102 | acceptable |
| College Football | 1306 | 69.7% | 63.8% | +5.9 pts | 0.1945 | 0.198 | good |
| NFL | 772 | 65.0% | 54.9% | +10.1 pts | 0.2201 | 0.108 | acceptable |
| NFL (epa full features) | 772 | 65.3% | 54.9% | +10.4 pts | 0.2212 | 0.104 | acceptable |
| NFL (base4 (no epa)) | 772 | 65.0% | 54.9% | +10.1 pts | 0.2215 | 0.102 | acceptable |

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

- Games in dataset: 2374 (replayed 2372, skipped 2 score-less)
- Graded: 2268 — warm-up excluded 81 (either team under 5 prior games), tied finals excluded 23
- Home win rate (graded window basis): 53.2%
- Regression: 45 refits over 2289 training rows; active for 2218/2268 graded games

| Source | n | Accuracy | 90% CI | Brier | Brier skill | Log loss | ECE |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Elo | 2268 | 54.2% (1230-1038) | 52.5%–56.0% | 0.2493 | -0.001 | 0.6921 | 3.03% |
| Regression | 2218 | 52.3% (1160-1058) | 51.1%–54.5% | 0.2530 | -0.016 | 0.7004 | 4.07% |
| **Ensemble** | 2268 | 54.2% (1230-1038) | 52.5%–56.0% | 0.2493 | -0.001 | 0.6921 | 3.03% |
| Home-rate baseline | 2268 | 52.8% (1198-1070) | 51.1%–54.5% | 0.2495 | -0.002 | 0.6921 | 0.96% |

### Calibration (ensemble)

| Forecast bin | n | Avg forecast | Observed home-win rate | Gap |
| --- | --- | --- | --- | --- |
| 30%–40% | 105 | 36.7% | 36.2% | 0.5% |
| 40%–50% | 511 | 46.0% | 50.3% | 4.3% |
| 50%–60% | 1158 | 55.0% | 53.6% | 1.3% |
| 60%–70% | 442 | 63.5% | 58.4% | 5.1% |
| 70%–80% | 50 | 72.9% | 58.0% | 14.9% |
| 80%–90% | 2 | 81.3% | 50.0% | 31.4% |

### Accuracy by pick confidence (ensemble)

| Confidence | n | Accuracy | Avg confidence |
| --- | --- | --- | --- |
| 50%–55% | 894 | 51.3% | 52.4% |
| 55%–65% | 1170 | 55.1% | 58.9% |
| 65%–75% | 191 | 62.3% | 68.0% |
| 75%–100% | 13 | 53.8% | 77.1% |

### By month (ensemble)

| Month | n | Accuracy | Brier |
| --- | --- | --- | --- |
| 2025-04 | 2 | 50.0% | 0.2376 |
| 2025-06 | 4 | 75.0% | 0.2129 |
| 2025-07 | 27 | 44.4% | 0.2549 |
| 2025-08 | 15 | 40.0% | 0.2657 |
| 2025-09 | 15 | 46.7% | 0.2587 |
| 2025-10 | 1 | 0.0% | 0.2746 |
| 2026-02 | 124 | 52.4% | 0.2553 |
| 2026-03 | 380 | 60.3% | 0.2444 |
| 2026-04 | 392 | 52.6% | 0.2498 |
| 2026-05 | 419 | 54.2% | 0.2456 |
| 2026-06 | 394 | 50.0% | 0.2570 |
| 2026-07 | 371 | 53.6% | 0.2507 |
| 2026-08 | 124 | 62.9% | 0.2373 |

## MLB (pitcher-adjusted)

- Variant config: features [eloDiff, momentumDiff, marginDiff, pythLuckDiff, pitcherFipDiff], blend elo=0.4/reg=0.35
- Games in dataset: 2374 (replayed 2372, skipped 2 score-less)
- Graded: 2268 — warm-up excluded 81 (either team under 5 prior games), tied finals excluded 23
- Home win rate (graded window basis): 53.2%
- Regression: 45 refits over 2289 training rows; active for 2218/2268 graded games

| Source | n | Accuracy | 90% CI | Brier | Brier skill | Log loss | ECE |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Elo | 2268 | 54.2% (1230-1038) | 52.5%–56.0% | 0.2493 | -0.001 | 0.6921 | 3.03% |
| Regression | 2218 | 52.3% (1161-1057) | 50.6%–54.1% | 0.2537 | -0.019 | 0.7031 | 4.30% |
| **Ensemble** | 2268 | 54.1% (1226-1042) | 52.3%–55.8% | 0.2489 | 0.001 | 0.6911 | 2.89% |
| Home-rate baseline | 2268 | 52.8% (1198-1070) | 51.1%–54.5% | 0.2495 | -0.002 | 0.6921 | 0.96% |

### Calibration (ensemble)

| Forecast bin | n | Avg forecast | Observed home-win rate | Gap |
| --- | --- | --- | --- | --- |
| 30%–40% | 77 | 37.9% | 29.9% | 8.0% |
| 40%–50% | 561 | 46.3% | 50.8% | 4.5% |
| 50%–60% | 1314 | 54.6% | 55.0% | 0.4% |
| 60%–70% | 296 | 63.1% | 54.4% | 8.7% |
| 70%–80% | 20 | 73.0% | 60.0% | 13.0% |

### Accuracy by pick confidence (ensemble)

| Confidence | n | Accuracy | Avg confidence |
| --- | --- | --- | --- |
| 50%–55% | 1131 | 51.6% | 52.4% |
| 55%–65% | 1044 | 56.8% | 58.6% |
| 65%–75% | 89 | 52.8% | 67.8% |
| 75%–100% | 4 | 50.0% | 77.6% |

### By month (ensemble)

| Month | n | Accuracy | Brier |
| --- | --- | --- | --- |
| 2025-04 | 2 | 50.0% | 0.2376 |
| 2025-06 | 4 | 75.0% | 0.2129 |
| 2025-07 | 27 | 44.4% | 0.2549 |
| 2025-08 | 15 | 40.0% | 0.2657 |
| 2025-09 | 15 | 46.7% | 0.2848 |
| 2025-10 | 1 | 0.0% | 0.4045 |
| 2026-02 | 124 | 54.0% | 0.2567 |
| 2026-03 | 380 | 56.6% | 0.2475 |
| 2026-04 | 392 | 53.1% | 0.2501 |
| 2026-05 | 419 | 56.1% | 0.2449 |
| 2026-06 | 394 | 49.7% | 0.2535 |
| 2026-07 | 371 | 53.9% | 0.2464 |
| 2026-08 | 124 | 61.3% | 0.2397 |

## MLB (vs-rotation)

- Variant config: features [eloDiff, momentumDiff, marginDiff, pythLuckDiff, pitcherVsRotationDiff], blend elo=0.4/reg=0.35
- Games in dataset: 2374 (replayed 2372, skipped 2 score-less)
- Graded: 2268 — warm-up excluded 81 (either team under 5 prior games), tied finals excluded 23
- Home win rate (graded window basis): 53.2%
- Regression: 45 refits over 2289 training rows; active for 2218/2268 graded games

| Source | n | Accuracy | 90% CI | Brier | Brier skill | Log loss | ECE |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Elo | 2268 | 54.2% (1230-1038) | 51.1%–54.5% | 0.2493 | -0.001 | 0.6921 | 3.03% |
| Regression | 2218 | 52.3% (1159-1059) | 51.1%–54.5% | 0.2539 | -0.020 | 0.7043 | 4.37% |
| **Ensemble** | 2268 | 54.2% (1230-1038) | 51.1%–54.5% | 0.2489 | 0.001 | 0.6912 | 2.29% |
| Home-rate baseline | 2268 | 52.8% (1198-1070) | 51.1%–54.5% | 0.2495 | -0.002 | 0.6921 | 0.96% |

### Calibration (ensemble)

| Forecast bin | n | Avg forecast | Observed home-win rate | Gap |
| --- | --- | --- | --- | --- |
| 30%–40% | 72 | 37.8% | 33.3% | 4.5% |
| 40%–50% | 578 | 46.3% | 49.8% | 3.5% |
| 50%–60% | 1302 | 54.6% | 54.9% | 0.3% |
| 60%–70% | 298 | 63.1% | 55.7% | 7.4% |
| 70%–80% | 18 | 73.4% | 61.1% | 12.3% |

### Accuracy by pick confidence (ensemble)

| Confidence | n | Accuracy | Avg confidence |
| --- | --- | --- | --- |
| 50%–55% | 1142 | 52.4% | 52.4% |
| 55%–65% | 1031 | 56.4% | 58.6% |
| 65%–75% | 91 | 53.8% | 67.7% |
| 75%–100% | 4 | 50.0% | 78.2% |

### By month (ensemble)

| Month | n | Accuracy | Brier |
| --- | --- | --- | --- |
| 2025-04 | 2 | 50.0% | 0.2376 |
| 2025-06 | 4 | 75.0% | 0.2129 |
| 2025-07 | 27 | 44.4% | 0.2549 |
| 2025-08 | 15 | 40.0% | 0.2657 |
| 2025-09 | 15 | 46.7% | 0.2935 |
| 2025-10 | 1 | 0.0% | 0.3832 |
| 2026-02 | 124 | 54.8% | 0.2565 |
| 2026-03 | 380 | 56.6% | 0.2476 |
| 2026-04 | 392 | 53.1% | 0.2495 |
| 2026-05 | 419 | 56.1% | 0.2452 |
| 2026-06 | 394 | 49.7% | 0.2538 |
| 2026-07 | 371 | 55.3% | 0.2463 |
| 2026-08 | 124 | 59.7% | 0.2397 |

## MLB (vs-rotation-lean)

- Variant config: features [eloDiff, pitcherVsRotationDiff], blend elo=0.4/reg=0.35
- Games in dataset: 2374 (replayed 2372, skipped 2 score-less)
- Graded: 2268 — warm-up excluded 81 (either team under 5 prior games), tied finals excluded 23
- Home win rate (graded window basis): 53.2%
- Regression: 45 refits over 2289 training rows; active for 2218/2268 graded games

| Source | n | Accuracy | 90% CI | Brier | Brier skill | Log loss | ECE |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Elo | 2268 | 54.2% (1230-1038) | 52.5%–56.0% | 0.2493 | -0.001 | 0.6921 | 3.03% |
| Regression | 2218 | 52.2% (1157-1061) | 51.1%–54.5% | 0.2519 | -0.012 | 0.6975 | 3.40% |
| **Ensemble** | 2268 | 53.5% (1213-1055) | 51.1%–54.5% | 0.2492 | -0.000 | 0.6916 | 2.18% |
| Home-rate baseline | 2268 | 52.8% (1198-1070) | 51.1%–54.5% | 0.2495 | -0.002 | 0.6921 | 0.96% |

### Calibration (ensemble)

| Forecast bin | n | Avg forecast | Observed home-win rate | Gap |
| --- | --- | --- | --- | --- |
| 30%–40% | 47 | 37.8% | 36.2% | 1.7% |
| 40%–50% | 622 | 46.4% | 50.3% | 3.9% |
| 50%–60% | 1323 | 54.7% | 53.9% | 0.8% |
| 60%–70% | 262 | 63.0% | 59.2% | 3.8% |
| 70%–80% | 14 | 72.5% | 42.9% | 29.7% |

### Accuracy by pick confidence (ensemble)

| Confidence | n | Accuracy | Avg confidence |
| --- | --- | --- | --- |
| 50%–55% | 1182 | 51.2% | 52.5% |
| 55%–65% | 1019 | 56.0% | 58.4% |
| 65%–75% | 63 | 55.6% | 67.4% |
| 75%–100% | 4 | 50.0% | 76.3% |

### By month (ensemble)

| Month | n | Accuracy | Brier |
| --- | --- | --- | --- |
| 2025-04 | 2 | 50.0% | 0.2376 |
| 2025-06 | 4 | 75.0% | 0.2129 |
| 2025-07 | 27 | 44.4% | 0.2549 |
| 2025-08 | 15 | 40.0% | 0.2657 |
| 2025-09 | 15 | 33.3% | 0.2972 |
| 2025-10 | 1 | 0.0% | 0.3036 |
| 2026-02 | 124 | 41.9% | 0.2586 |
| 2026-03 | 380 | 58.4% | 0.2465 |
| 2026-04 | 392 | 54.3% | 0.2492 |
| 2026-05 | 419 | 54.7% | 0.2452 |
| 2026-06 | 394 | 50.3% | 0.2545 |
| 2026-07 | 371 | 52.3% | 0.2481 |
| 2026-08 | 124 | 62.9% | 0.2393 |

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

- Games in dataset: 1853 (replayed 1853, skipped 0 score-less)
- Graded: 1306 — warm-up excluded 547 (either team under 5 prior games)
- Home win rate (graded window basis): 63.8%
- Regression: 26 refits over 1306 training rows; active for 1256/1306 graded games

| Source | n | Accuracy | 90% CI | Brier | Brier skill | Log loss | ECE |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Elo | 1306 | 68.5% (895-411) | 66.4%–70.6% | 0.1967 | 0.188 | 0.5745 | 3.45% |
| Regression | 1256 | 69.3% (870-386) | 67.1%–71.4% | 0.1968 | 0.188 | 0.5743 | 2.08% |
| **Ensemble** | 1306 | 69.7% (910-396) | 67.6%–71.8% | 0.1945 | 0.198 | 0.5689 | 1.66% |
| Home-rate baseline | 1306 | 58.7% (767-539) | 56.5%–61.0% | 0.2471 | -0.019 | 0.6880 | 6.69% |

### Calibration (ensemble)

| Forecast bin | n | Avg forecast | Observed home-win rate | Gap |
| --- | --- | --- | --- | --- |
| 0%–10% | 5 | 5.8% | 0.0% | 5.8% |
| 10%–20% | 32 | 16.8% | 15.6% | 1.2% |
| 20%–30% | 79 | 25.8% | 21.5% | 4.2% |
| 30%–40% | 132 | 35.1% | 34.8% | 0.3% |
| 40%–50% | 183 | 45.3% | 41.5% | 3.8% |
| 50%–60% | 228 | 55.0% | 54.8% | 0.2% |
| 60%–70% | 222 | 64.9% | 65.3% | 0.4% |
| 70%–80% | 210 | 74.6% | 75.2% | 0.6% |
| 80%–90% | 162 | 85.3% | 87.7% | 2.4% |
| 90%–100% | 53 | 93.0% | 100.0% | 7.0% |

### Accuracy by pick confidence (ensemble)

| Confidence | n | Accuracy | Avg confidence |
| --- | --- | --- | --- |
| 50%–55% | 213 | 53.1% | 52.4% |
| 55%–65% | 381 | 61.4% | 60.0% |
| 65%–75% | 337 | 69.4% | 69.9% |
| 75%–100% | 375 | 87.7% | 83.7% |

### By month (ensemble)

| Month | n | Accuracy | Brier |
| --- | --- | --- | --- |
| 2024-10 | 175 | 68.6% | 0.2022 |
| 2024-11 | 262 | 66.4% | 0.2056 |
| 2024-12 | 57 | 66.7% | 0.2164 |
| 2025-01 | 11 | 72.7% | 0.1987 |
| 2025-08 | 46 | 69.6% | 0.2231 |
| 2025-09 | 194 | 73.7% | 0.1824 |
| 2025-10 | 225 | 73.8% | 0.1801 |
| 2025-11 | 280 | 71.8% | 0.1826 |
| 2025-12 | 45 | 42.2% | 0.2429 |
| 2026-01 | 11 | 81.8% | 0.1815 |

## NFL

- Variant config: features [eloDiff, netEpaDiff]
- Games in dataset: 855 (replayed 855, skipped 0 score-less)
- Graded: 772 — warm-up excluded 82 (either team under 5 prior games), tied finals excluded 1
- Home win rate (graded window basis): 54.9%
- Regression: 15 refits over 773 training rows; active for 722/772 graded games

| Source | n | Accuracy | 90% CI | Brier | Brier skill | Log loss | ECE |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Elo | 772 | 65.5% (506-266) | 62.7%–68.4% | 0.2207 | 0.106 | 0.6330 | 3.95% |
| Regression | 722 | 65.8% (475-247) | 62.9%–68.7% | 0.2222 | 0.102 | 0.6375 | 3.66% |
| **Ensemble** | 772 | 65.0% (502-270) | 62.2%–67.8% | 0.2201 | 0.108 | 0.6317 | 4.69% |
| Home-rate baseline | 772 | 55.2% (426-346) | 52.2%–58.1% | 0.2481 | -0.005 | 0.6893 | 0.47% |

### Calibration (ensemble)

| Forecast bin | n | Avg forecast | Observed home-win rate | Gap |
| --- | --- | --- | --- | --- |
| 0%–10% | 1 | 8.0% | 100.0% | 92.0% |
| 10%–20% | 16 | 15.7% | 25.0% | 9.3% |
| 20%–30% | 45 | 25.7% | 28.9% | 3.2% |
| 30%–40% | 74 | 36.2% | 37.8% | 1.7% |
| 40%–50% | 128 | 45.0% | 39.1% | 6.0% |
| 50%–60% | 162 | 55.2% | 51.2% | 3.9% |
| 60%–70% | 147 | 65.0% | 70.1% | 5.1% |
| 70%–80% | 132 | 74.6% | 72.0% | 2.6% |
| 80%–90% | 56 | 84.3% | 75.0% | 9.3% |
| 90%–100% | 11 | 92.0% | 100.0% | 8.0% |

### Accuracy by pick confidence (ensemble)

| Confidence | n | Accuracy | Avg confidence |
| --- | --- | --- | --- |
| 50%–55% | 141 | 47.5% | 52.5% |
| 55%–65% | 276 | 63.8% | 59.8% |
| 65%–75% | 191 | 71.2% | 69.8% |
| 75%–100% | 164 | 75.0% | 81.5% |

### By month (ensemble)

| Month | n | Accuracy | Brier |
| --- | --- | --- | --- |
| 2023-10 | 40 | 57.5% | 0.2293 |
| 2023-11 | 58 | 67.2% | 0.2148 |
| 2023-12 | 75 | 64.0% | 0.2361 |
| 2024-01 | 29 | 58.6% | 0.2494 |
| 2024-02 | 1 | 0.0% | 0.2852 |
| 2024-09 | 63 | 52.4% | 0.2538 |
| 2024-10 | 60 | 63.3% | 0.2148 |
| 2024-11 | 60 | 76.7% | 0.1911 |
| 2024-12 | 73 | 76.7% | 0.1670 |
| 2025-01 | 28 | 60.7% | 0.2582 |
| 2025-02 | 1 | 100.0% | 0.1989 |
| 2025-09 | 63 | 69.8% | 0.2019 |
| 2025-10 | 58 | 65.5% | 0.2385 |
| 2025-11 | 70 | 62.9% | 0.2222 |
| 2025-12 | 64 | 60.9% | 0.2282 |
| 2026-01 | 28 | 64.3% | 0.2215 |
| 2026-02 | 1 | 100.0% | 0.1756 |

## NFL (epa full features)

- Variant config: features [eloDiff, momentumDiff, marginDiff, pythLuckDiff, netEpaDiff]
- Games in dataset: 855 (replayed 855, skipped 0 score-less)
- Graded: 772 — warm-up excluded 82 (either team under 5 prior games), tied finals excluded 1
- Home win rate (graded window basis): 54.9%
- Regression: 15 refits over 773 training rows; active for 722/772 graded games

| Source | n | Accuracy | 90% CI | Brier | Brier skill | Log loss | ECE |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Elo | 772 | 65.5% (506-266) | 62.7%–68.4% | 0.2207 | 0.106 | 0.6330 | 3.95% |
| Regression | 722 | 65.0% (469-253) | 62.0%–67.9% | 0.2259 | 0.087 | 0.6472 | 5.15% |
| **Ensemble** | 772 | 65.3% (504-268) | 62.5%–68.1% | 0.2212 | 0.104 | 0.6341 | 2.74% |
| Home-rate baseline | 772 | 55.2% (426-346) | 52.2%–58.1% | 0.2481 | -0.005 | 0.6893 | 0.47% |

### Calibration (ensemble)

| Forecast bin | n | Avg forecast | Observed home-win rate | Gap |
| --- | --- | --- | --- | --- |
| 0%–10% | 1 | 7.5% | 100.0% | 92.5% |
| 10%–20% | 18 | 15.3% | 16.7% | 1.4% |
| 20%–30% | 46 | 25.2% | 28.3% | 3.0% |
| 30%–40% | 84 | 35.7% | 38.1% | 2.4% |
| 40%–50% | 123 | 45.0% | 40.7% | 4.3% |
| 50%–60% | 151 | 55.2% | 55.0% | 0.2% |
| 60%–70% | 134 | 64.8% | 64.9% | 0.1% |
| 70%–80% | 137 | 74.9% | 73.7% | 1.2% |
| 80%–90% | 64 | 84.1% | 71.9% | 12.3% |
| 90%–100% | 14 | 91.8% | 100.0% | 8.2% |

### Accuracy by pick confidence (ensemble)

| Confidence | n | Accuracy | Avg confidence |
| --- | --- | --- | --- |
| 50%–55% | 133 | 52.6% | 52.4% |
| 55%–65% | 265 | 61.5% | 59.9% |
| 65%–75% | 187 | 71.1% | 69.9% |
| 75%–100% | 187 | 73.8% | 81.6% |

### By month (ensemble)

| Month | n | Accuracy | Brier |
| --- | --- | --- | --- |
| 2023-10 | 40 | 57.5% | 0.2293 |
| 2023-11 | 58 | 69.0% | 0.2168 |
| 2023-12 | 75 | 58.7% | 0.2378 |
| 2024-01 | 29 | 62.1% | 0.2566 |
| 2024-02 | 1 | 0.0% | 0.3434 |
| 2024-09 | 63 | 54.0% | 0.2571 |
| 2024-10 | 60 | 61.7% | 0.2180 |
| 2024-11 | 60 | 78.3% | 0.1923 |
| 2024-12 | 73 | 75.3% | 0.1664 |
| 2025-01 | 28 | 60.7% | 0.2571 |
| 2025-02 | 1 | 100.0% | 0.2034 |
| 2025-09 | 63 | 69.8% | 0.2023 |
| 2025-10 | 58 | 65.5% | 0.2390 |
| 2025-11 | 70 | 65.7% | 0.2245 |
| 2025-12 | 64 | 62.5% | 0.2253 |
| 2026-01 | 28 | 67.9% | 0.2176 |
| 2026-02 | 1 | 100.0% | 0.1832 |

## NFL (base4 (no epa))

- Games in dataset: 855 (replayed 855, skipped 0 score-less)
- Graded: 772 — warm-up excluded 82 (either team under 5 prior games), tied finals excluded 1
- Home win rate (graded window basis): 54.9%
- Regression: 15 refits over 773 training rows; active for 722/772 graded games

| Source | n | Accuracy | 90% CI | Brier | Brier skill | Log loss | ECE |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Elo | 772 | 65.5% (506-266) | 62.7%–68.4% | 0.2207 | 0.106 | 0.6330 | 3.95% |
| Regression | 722 | 65.1% (470-252) | 62.2%–68.0% | 0.2261 | 0.087 | 0.6477 | 5.29% |
| **Ensemble** | 772 | 65.0% (502-270) | 62.2%–67.8% | 0.2215 | 0.102 | 0.6350 | 3.46% |
| Home-rate baseline | 772 | 55.2% (426-346) | 52.2%–58.1% | 0.2481 | -0.005 | 0.6893 | 0.47% |

### Calibration (ensemble)

| Forecast bin | n | Avg forecast | Observed home-win rate | Gap |
| --- | --- | --- | --- | --- |
| 0%–10% | 1 | 7.3% | 100.0% | 92.7% |
| 10%–20% | 18 | 15.8% | 27.8% | 12.0% |
| 20%–30% | 46 | 25.3% | 28.3% | 3.0% |
| 30%–40% | 81 | 35.3% | 34.6% | 0.7% |
| 40%–50% | 126 | 45.1% | 42.1% | 3.1% |
| 50%–60% | 147 | 55.3% | 55.1% | 0.2% |
| 60%–70% | 139 | 64.6% | 66.9% | 2.3% |
| 70%–80% | 130 | 74.8% | 69.2% | 5.6% |
| 80%–90% | 74 | 84.2% | 75.7% | 8.5% |
| 90%–100% | 10 | 92.2% | 100.0% | 7.8% |

### Accuracy by pick confidence (ensemble)

| Confidence | n | Accuracy | Avg confidence |
| --- | --- | --- | --- |
| 50%–55% | 133 | 48.9% | 52.4% |
| 55%–65% | 257 | 62.6% | 59.8% |
| 65%–75% | 197 | 69.5% | 69.8% |
| 75%–100% | 185 | 75.1% | 81.7% |

### By month (ensemble)

| Month | n | Accuracy | Brier |
| --- | --- | --- | --- |
| 2023-10 | 40 | 57.5% | 0.2293 |
| 2023-11 | 58 | 67.2% | 0.2163 |
| 2023-12 | 75 | 60.0% | 0.2333 |
| 2024-01 | 29 | 62.1% | 0.2568 |
| 2024-02 | 1 | 0.0% | 0.3434 |
| 2024-09 | 63 | 57.1% | 0.2573 |
| 2024-10 | 60 | 63.3% | 0.2191 |
| 2024-11 | 60 | 75.0% | 0.1940 |
| 2024-12 | 73 | 75.3% | 0.1684 |
| 2025-01 | 28 | 60.7% | 0.2650 |
| 2025-02 | 1 | 100.0% | 0.2343 |
| 2025-09 | 63 | 69.8% | 0.2013 |
| 2025-10 | 58 | 62.1% | 0.2446 |
| 2025-11 | 70 | 65.7% | 0.2236 |
| 2025-12 | 64 | 62.5% | 0.2224 |
| 2026-01 | 28 | 64.3% | 0.2196 |
| 2026-02 | 1 | 100.0% | 0.1697 |

## Limitations

- Sample sizes differ by sport (NFL/CFB extended by the ESPN history backfill; the
  rest are roughly one cached season) — read the CI column, not just the point estimate.
- Cache coverage is thin before January 2026 for NBA/NHL/NCAAB/MLB, so their graded
  games concentrate in the 2026 portion of each season.
- Elo carries across season boundaries inside each dataset with no offseason
  regression-to-mean; the earliest weeks lean on the warm-up gate instead.
- No injuries, lineups, travel, or market odds: this is the pure statistical core
  (MLB variants add announced probable starters — pre-game knowledge only).
- Teams are keyed by ESPN id, so the live fuzzy team-name matching layer is not
  measured here.

## Soccer model variants (aggregate over all leagues)

| Variant | Graded | Accuracy | RPS | Log loss | Multiclass Brier |
| --- | --- | --- | --- | --- | --- |
| expanding (production) | 3493 | 50.2% | 0.2102 | 1.0185 | 0.6101 |
| xg-blend 0.5 **(best)** | 3493 | 50.8% | 0.2096 | 1.0166 | 0.6087 |
| xg-blend 0.7 | 3493 | 50.7% | 0.2096 | 1.0167 | 0.6088 |
| xg-blend 0.9 | 3493 | 50.7% | 0.2098 | 1.0172 | 0.6091 |
| xg 0.7 + dixon-coles | 3493 | 50.7% | 0.2096 | 1.0164 | 0.6089 |

Per-league detail below is the best variant by aggregate RPS: **xg-blend 0.5**.

## Soccer (3-way: home / draw / away)

Walk-forward Poisson attack/defense model (the production `simulateSoccerMatch`
shape, rebuilt incrementally so every match is predicted from strictly earlier
matches in its league). Grading is 3-way — a coin has no place here: RPS is the
soccer-standard ordered score (0 = perfect; lower is better), multiclass Brier
ranges 0-2 with 0.667 for uniform 1/3 guesses.

**Aggregate over 3493 graded matches:** accuracy 50.8%,
RPS 0.2096, log loss 1.0166, multiclass Brier 0.6087.
Draw probability mass 24.0% vs actual draw rate 25.5% (picked draw as most likely 1×).

| League | Graded | Model acc | Freq baseline acc | Model RPS | Baseline RPS | Log loss | Draws actual |
| --- | --- | --- | --- | --- | --- | --- | --- |
| ELC | 497 | 44.1% | 41.6% | 0.2228 | 0.2314 | 1.0584 | 26.5% |
| BSA | 367 | 51.0% | 50.7% | 0.2065 | 0.2143 | 1.0153 | 27.0% |
| PL | 330 | 50.3% | 42.1% | 0.2100 | 0.2297 | 1.0335 | 27.4% |
| SA | 330 | 53.3% | 38.8% | 0.2056 | 0.2346 | 1.0059 | 26.1% |
| PD | 329 | 52.9% | 48.9% | 0.2070 | 0.2251 | 0.9966 | 24.5% |
| DED | 269 | 49.8% | 44.2% | 0.2042 | 0.2273 | 1.0173 | 26.2% |
| PPL | 266 | 56.4% | 39.1% | 0.1829 | 0.2296 | 0.9545 | 27.8% |
| BL1 | 261 | 55.9% | 43.7% | 0.1966 | 0.2314 | 0.9887 | 24.7% |
| FL1 | 260 | 48.5% | 42.7% | 0.2107 | 0.2353 | 1.0253 | 24.6% |
| MLS | 193 | 47.7% | 47.2% | 0.2305 | 0.2264 | 1.0779 | 23.4% |
| EL | 106 | 57.5% | 48.1% | 0.2182 | 0.2382 | 0.9770 | 18.1% |
| CL | 103 | 60.2% | 49.5% | 0.2134 | 0.2369 | 0.9681 | 20.1% |
| MX | 84 | 41.7% | 44.0% | 0.2371 | 0.2334 | 1.0910 | 25.0% |
| ECL | 63 | 50.8% | 44.4% | 0.1974 | 0.2356 | 0.9703 | 23.1% |

*7 league(s) below 50 graded matches omitted from the table (CDF, CDR, CLI, DFB, FAC, INT, WC) — still counted in the aggregate.*

### Home-win calibration (aggregate)

| Forecast bin | n | Avg forecast | Observed home-win rate | Gap |
| --- | --- | --- | --- | --- |
| 0%–10% | 13 | 7.9% | 15.4% | 7.5% |
| 10%–20% | 98 | 15.8% | 9.2% | 6.6% |
| 20%–30% | 415 | 25.8% | 24.1% | 1.7% |
| 30%–40% | 835 | 35.5% | 36.6% | 1.1% |
| 40%–50% | 930 | 45.0% | 46.0% | 1.0% |
| 50%–60% | 699 | 54.5% | 55.2% | 0.8% |
| 60%–70% | 355 | 64.3% | 60.8% | 3.5% |
| 70%–80% | 111 | 74.5% | 81.1% | 6.6% |
| 80%–90% | 36 | 83.4% | 75.0% | 8.4% |
| 90%–100% | 1 | 90.0% | 100.0% | 10.0% |

*Goals-only model (no xG, no lineups); leagues are independent pools, so
cross-competition form is invisible; cup fields mix divisions. Draws are the
known hard class — argmax rarely picks them, which the draw-mass line above
makes explicit rather than hiding.*
