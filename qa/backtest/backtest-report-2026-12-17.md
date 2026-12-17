# Per-Sport Backtest Report

- Generated: 2026-12-17
- Dataset: 23679 finished games/matches, as of 2026-12-17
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
| NBA (season reset) | 1098 | 66.8% | 54.3% | +12.6 pts | 0.2104 | 0.153 | acceptable |
| NBA (season-regressed 0.75) | 1098 | 66.6% | 54.3% | +12.3 pts | 0.2135 | 0.141 | acceptable |
| NBA (raw carryover) | 1098 | 65.7% | 54.3% | +11.4 pts | 0.2159 | 0.131 | acceptable |
| MLB | 2961 | 54.9% | 53.3% | +1.6 pts | 0.2478 | 0.005 | acceptable |
| MLB (pitcher-adjusted) | 2961 | 54.7% | 53.3% | +1.4 pts | 0.2469 | 0.008 | acceptable |
| MLB (vs-rotation) | 2961 | 55.0% | 53.3% | +1.7 pts | 0.2470 | 0.008 | acceptable |
| MLB (vs-rotation-lean) | 2961 | 54.5% | 53.3% | +1.2 pts | 0.2475 | 0.006 | acceptable |
| NHL (season reset) | 1191 | 56.5% | 52.7% | +3.8 pts | 0.2431 | 0.025 | acceptable |
| NHL (season-regressed 0.75) | 1191 | 57.3% | 52.7% | +4.6 pts | 0.2417 | 0.031 | acceptable |
| NHL (raw carryover) | 1191 | 58.4% | 52.7% | +5.7 pts | 0.2417 | 0.031 | acceptable |
| NCAA Basketball (season reset) | 3707 | 69.7% | 67.4% | +2.3 pts | 0.1991 | 0.117 | good |
| NCAA Basketball (season-regressed 0.75) | 3707 | 69.5% | 67.4% | +2.1 pts | 0.1991 | 0.118 | good |
| NCAA Basketball (raw carryover) | 3707 | 68.9% | 67.4% | +1.5 pts | 0.1998 | 0.114 | good |
| College Football | 2089 | 69.8% | 64.1% | +5.7 pts | 0.1941 | 0.196 | good |
| NFL | 979 | 64.7% | 54.5% | +10.2 pts | 0.2187 | 0.116 | acceptable |
| NFL (epa full features) | 979 | 64.8% | 54.5% | +10.3 pts | 0.2197 | 0.112 | acceptable |
| NFL (base4 (no epa)) | 979 | 65.0% | 54.5% | +10.5 pts | 0.2197 | 0.112 | acceptable |

*Home-pick baseline = the home team's win rate over the graded games (what "always
pick home" scores). Brier: 0 is perfect, 0.25 is a coin flip. Brier skill > 0 beats
always predicting the base rate. Ratings use the thresholds in `src/lib/math/statistics.ts`.*

## NBA (season reset)

- Games in dataset: 1188 (replayed 1188, skipped 0 score-less)
- Graded: 1098 — warm-up excluded 90 (either team under 5 prior games)
- Home win rate (graded window basis): 54.3%
- Regression: 21 refits over 1098 training rows; active for 1048/1098 graded games

| Source | n | Accuracy | 90% CI | Brier | Brier skill | Log loss | ECE |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Elo | 1098 | 66.0% (725-373) | 63.7%–68.4% | 0.2114 | 0.149 | 0.6100 | 4.42% |
| Regression | 1048 | 66.3% (695-353) | 63.9%–68.7% | 0.2110 | 0.151 | 0.6098 | 2.89% |
| **Ensemble** | 1098 | 66.8% (734-364) | 64.5%–69.2% | 0.2104 | 0.153 | 0.6078 | 2.95% |
| Home-rate baseline | 1098 | 53.9% (592-506) | 51.4%–56.4% | 0.2491 | -0.003 | 0.6914 | 0.91% |

### Calibration (ensemble)

| Forecast bin | n | Avg forecast | Observed home-win rate | Gap |
| --- | --- | --- | --- | --- |
| 0%–10% | 8 | 8.3% | 12.5% | 4.2% |
| 10%–20% | 45 | 14.7% | 13.3% | 1.3% |
| 20%–30% | 76 | 26.3% | 18.4% | 7.8% |
| 30%–40% | 98 | 35.5% | 34.7% | 0.8% |
| 40%–50% | 149 | 45.1% | 41.6% | 3.5% |
| 50%–60% | 228 | 55.4% | 56.1% | 0.7% |
| 60%–70% | 208 | 64.7% | 58.7% | 6.1% |
| 70%–80% | 146 | 74.5% | 74.0% | 0.5% |
| 80%–90% | 101 | 84.3% | 82.2% | 2.2% |
| 90%–100% | 39 | 92.9% | 87.2% | 5.7% |

### Accuracy by pick confidence (ensemble)

| Confidence | n | Accuracy | Avg confidence |
| --- | --- | --- | --- |
| 50%–55% | 174 | 60.3% | 52.5% |
| 55%–65% | 370 | 56.8% | 59.7% |
| 65%–75% | 276 | 68.5% | 69.8% |
| 75%–100% | 278 | 82.7% | 83.8% |

### By month (ensemble)

| Month | n | Accuracy | Brier |
| --- | --- | --- | --- |
| 2026-01 | 57 | 57.9% | 0.2395 |
| 2026-02 | 166 | 63.3% | 0.2242 |
| 2026-03 | 239 | 77.0% | 0.1715 |
| 2026-04 | 144 | 74.3% | 0.1809 |
| 2026-05 | 38 | 63.2% | 0.2131 |
| 2026-06 | 5 | 20.0% | 0.2978 |
| 2026-10 | 154 | 57.1% | 0.2441 |
| 2026-11 | 215 | 67.4% | 0.2143 |
| 2026-12 | 80 | 58.8% | 0.2486 |

## NBA (season-regressed 0.75)

- Games in dataset: 1188 (replayed 1188, skipped 0 score-less)
- Graded: 1098 — warm-up excluded 90 (either team under 5 prior games)
- Home win rate (graded window basis): 54.3%
- Regression: 21 refits over 1098 training rows; active for 1048/1098 graded games

| Source | n | Accuracy | 90% CI | Brier | Brier skill | Log loss | ECE |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Elo | 1098 | 66.5% (730-368) | 64.1%–68.8% | 0.2140 | 0.139 | 0.6189 | 4.59% |
| Regression | 1048 | 65.5% (686-362) | 63.0%–67.9% | 0.2146 | 0.136 | 0.6223 | 4.31% |
| **Ensemble** | 1098 | 66.6% (731-367) | 64.2%–68.9% | 0.2135 | 0.141 | 0.6176 | 2.93% |
| Home-rate baseline | 1098 | 53.9% (592-506) | 51.4%–56.4% | 0.2491 | -0.003 | 0.6914 | 0.91% |

### Calibration (ensemble)

| Forecast bin | n | Avg forecast | Observed home-win rate | Gap |
| --- | --- | --- | --- | --- |
| 0%–10% | 9 | 8.4% | 11.1% | 2.7% |
| 10%–20% | 52 | 14.8% | 17.3% | 2.5% |
| 20%–30% | 96 | 25.6% | 24.0% | 1.6% |
| 30%–40% | 108 | 34.9% | 36.1% | 1.2% |
| 40%–50% | 148 | 45.2% | 43.9% | 1.3% |
| 50%–60% | 173 | 55.4% | 54.3% | 1.1% |
| 60%–70% | 184 | 64.7% | 62.0% | 2.7% |
| 70%–80% | 155 | 74.7% | 67.7% | 7.0% |
| 80%–90% | 125 | 84.5% | 82.4% | 2.1% |
| 90%–100% | 48 | 92.7% | 81.3% | 11.4% |

### Accuracy by pick confidence (ensemble)

| Confidence | n | Accuracy | Avg confidence |
| --- | --- | --- | --- |
| 50%–55% | 153 | 58.2% | 52.5% |
| 55%–65% | 330 | 56.1% | 60.0% |
| 65%–75% | 274 | 68.2% | 70.2% |
| 75%–100% | 341 | 79.2% | 83.7% |

### By month (ensemble)

| Month | n | Accuracy | Brier |
| --- | --- | --- | --- |
| 2026-01 | 57 | 56.1% | 0.2405 |
| 2026-02 | 166 | 62.7% | 0.2273 |
| 2026-03 | 239 | 76.6% | 0.1717 |
| 2026-04 | 144 | 74.3% | 0.1807 |
| 2026-05 | 38 | 63.2% | 0.2127 |
| 2026-06 | 5 | 20.0% | 0.2973 |
| 2026-10 | 154 | 57.8% | 0.2649 |
| 2026-11 | 215 | 67.4% | 0.2111 |
| 2026-12 | 80 | 57.5% | 0.2519 |

## NBA (raw carryover)

- Games in dataset: 1188 (replayed 1188, skipped 0 score-less)
- Graded: 1098 — warm-up excluded 90 (either team under 5 prior games)
- Home win rate (graded window basis): 54.3%
- Regression: 21 refits over 1098 training rows; active for 1048/1098 graded games

| Source | n | Accuracy | 90% CI | Brier | Brier skill | Log loss | ECE |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Elo | 1098 | 65.9% (724-374) | 63.6%–68.3% | 0.2170 | 0.127 | 0.6301 | 6.26% |
| Regression | 1048 | 65.5% (686-362) | 63.0%–67.9% | 0.2180 | 0.123 | 0.6339 | 3.76% |
| **Ensemble** | 1098 | 65.7% (721-377) | 63.3%–68.0% | 0.2159 | 0.131 | 0.6269 | 4.48% |
| Home-rate baseline | 1098 | 53.9% (592-506) | 51.4%–56.4% | 0.2491 | -0.003 | 0.6914 | 0.91% |

### Calibration (ensemble)

| Forecast bin | n | Avg forecast | Observed home-win rate | Gap |
| --- | --- | --- | --- | --- |
| 0%–10% | 9 | 7.8% | 22.2% | 14.4% |
| 10%–20% | 57 | 14.8% | 21.1% | 6.3% |
| 20%–30% | 96 | 25.1% | 21.9% | 3.3% |
| 30%–40% | 109 | 34.8% | 34.9% | 0.1% |
| 40%–50% | 140 | 45.5% | 48.6% | 3.1% |
| 50%–60% | 181 | 55.3% | 49.2% | 6.2% |
| 60%–70% | 179 | 64.8% | 66.5% | 1.7% |
| 70%–80% | 155 | 74.6% | 67.1% | 7.5% |
| 80%–90% | 118 | 84.6% | 82.2% | 2.4% |
| 90%–100% | 54 | 92.7% | 77.8% | 14.9% |

### Accuracy by pick confidence (ensemble)

| Confidence | n | Accuracy | Avg confidence |
| --- | --- | --- | --- |
| 50%–55% | 161 | 52.2% | 52.5% |
| 55%–65% | 307 | 57.3% | 59.9% |
| 65%–75% | 268 | 67.5% | 69.8% |
| 75%–100% | 362 | 77.3% | 83.5% |

### By month (ensemble)

| Month | n | Accuracy | Brier |
| --- | --- | --- | --- |
| 2026-01 | 57 | 57.9% | 0.2418 |
| 2026-02 | 166 | 62.0% | 0.2271 |
| 2026-03 | 239 | 76.2% | 0.1719 |
| 2026-04 | 144 | 74.3% | 0.1805 |
| 2026-05 | 38 | 60.5% | 0.2122 |
| 2026-06 | 5 | 20.0% | 0.2968 |
| 2026-10 | 154 | 55.8% | 0.2760 |
| 2026-11 | 215 | 65.6% | 0.2149 |
| 2026-12 | 80 | 56.3% | 0.2530 |

## MLB

- Games in dataset: 3068 (replayed 3065, skipped 3 score-less)
- Graded: 2961 — warm-up excluded 81 (either team under 5 prior games), tied finals excluded 23
- Home win rate (graded window basis): 53.3%
- Regression: 59 refits over 2982 training rows; active for 2911/2961 graded games

| Source | n | Accuracy | 90% CI | Brier | Brier skill | Log loss | ECE |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Elo | 2961 | 54.9% (1626-1335) | 53.4%–56.4% | 0.2478 | 0.005 | 0.6889 | 2.81% |
| Regression | 2911 | 53.9% (1569-1342) | 52.4%–55.4% | 0.2503 | -0.006 | 0.6947 | 3.40% |
| **Ensemble** | 2961 | 54.9% (1626-1335) | 53.4%–56.4% | 0.2478 | 0.005 | 0.6889 | 2.81% |
| Home-rate baseline | 2961 | 53.1% (1571-1390) | 51.5%–54.6% | 0.2493 | -0.001 | 0.6917 | 0.61% |

### Calibration (ensemble)

| Forecast bin | n | Avg forecast | Observed home-win rate | Gap |
| --- | --- | --- | --- | --- |
| 20%–30% | 1 | 29.8% | 0.0% | 29.8% |
| 30%–40% | 149 | 36.6% | 34.2% | 2.4% |
| 40%–50% | 713 | 45.9% | 49.9% | 4.1% |
| 50%–60% | 1415 | 55.0% | 54.1% | 0.9% |
| 60%–70% | 594 | 63.6% | 58.2% | 5.3% |
| 70%–80% | 87 | 72.7% | 66.7% | 6.0% |
| 80%–90% | 2 | 81.3% | 50.0% | 31.4% |

### Accuracy by pick confidence (ensemble)

| Confidence | n | Accuracy | Avg confidence |
| --- | --- | --- | --- |
| 50%–55% | 1134 | 51.7% | 52.4% |
| 55%–65% | 1528 | 55.6% | 59.0% |
| 65%–75% | 284 | 64.1% | 68.4% |
| 75%–100% | 15 | 60.0% | 76.9% |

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
| 2026-08 | 417 | 57.3% | 0.2443 |
| 2026-09 | 368 | 57.9% | 0.2406 |
| 2026-10 | 32 | 68.8% | 0.2286 |

## MLB (pitcher-adjusted)

- Variant config: features [eloDiff, momentumDiff, marginDiff, pythLuckDiff, pitcherFipDiff], blend elo=0.4/reg=0.35
- Games in dataset: 3068 (replayed 3065, skipped 3 score-less)
- Graded: 2961 — warm-up excluded 81 (either team under 5 prior games), tied finals excluded 23
- Home win rate (graded window basis): 53.3%
- Regression: 59 refits over 2982 training rows; active for 2911/2961 graded games

| Source | n | Accuracy | 90% CI | Brier | Brier skill | Log loss | ECE |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Elo | 2961 | 54.9% (1626-1335) | 53.4%–56.4% | 0.2478 | 0.005 | 0.6889 | 2.81% |
| Regression | 2911 | 53.9% (1568-1343) | 52.3%–55.4% | 0.2506 | -0.007 | 0.6962 | 3.47% |
| **Ensemble** | 2961 | 54.7% (1621-1340) | 53.2%–56.2% | 0.2469 | 0.008 | 0.6870 | 2.53% |
| Home-rate baseline | 2961 | 53.1% (1571-1390) | 51.5%–54.6% | 0.2493 | -0.001 | 0.6917 | 0.61% |

### Calibration (ensemble)

| Forecast bin | n | Avg forecast | Observed home-win rate | Gap |
| --- | --- | --- | --- | --- |
| 20%–30% | 2 | 29.1% | 0.0% | 29.1% |
| 30%–40% | 115 | 37.7% | 31.3% | 6.4% |
| 40%–50% | 755 | 46.1% | 50.1% | 4.0% |
| 50%–60% | 1588 | 54.7% | 55.0% | 0.4% |
| 60%–70% | 469 | 63.3% | 56.9% | 6.4% |
| 70%–80% | 32 | 72.8% | 68.8% | 4.0% |

### Accuracy by pick confidence (ensemble)

| Confidence | n | Accuracy | Avg confidence |
| --- | --- | --- | --- |
| 50%–55% | 1379 | 51.4% | 52.4% |
| 55%–65% | 1412 | 57.2% | 58.8% |
| 65%–75% | 166 | 62.0% | 68.0% |
| 75%–100% | 4 | 50.0% | 77.7% |

### By month (ensemble)

| Month | n | Accuracy | Brier |
| --- | --- | --- | --- |
| 2025-04 | 2 | 50.0% | 0.2376 |
| 2025-06 | 4 | 75.0% | 0.2129 |
| 2025-07 | 27 | 44.4% | 0.2549 |
| 2025-08 | 15 | 40.0% | 0.2657 |
| 2025-09 | 15 | 46.7% | 0.2848 |
| 2025-10 | 1 | 0.0% | 0.4032 |
| 2026-02 | 124 | 54.0% | 0.2568 |
| 2026-03 | 380 | 56.6% | 0.2475 |
| 2026-04 | 392 | 53.1% | 0.2501 |
| 2026-05 | 419 | 56.1% | 0.2449 |
| 2026-06 | 394 | 49.7% | 0.2535 |
| 2026-07 | 371 | 53.9% | 0.2465 |
| 2026-08 | 417 | 56.1% | 0.2448 |
| 2026-09 | 368 | 59.2% | 0.2354 |
| 2026-10 | 32 | 59.4% | 0.2369 |

## MLB (vs-rotation)

- Variant config: features [eloDiff, momentumDiff, marginDiff, pythLuckDiff, pitcherVsRotationDiff], blend elo=0.4/reg=0.35
- Games in dataset: 3068 (replayed 3065, skipped 3 score-less)
- Graded: 2961 — warm-up excluded 81 (either team under 5 prior games), tied finals excluded 23
- Home win rate (graded window basis): 53.3%
- Regression: 59 refits over 2982 training rows; active for 2911/2961 graded games

| Source | n | Accuracy | 90% CI | Brier | Brier skill | Log loss | ECE |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Elo | 2961 | 54.9% (1626-1335) | 53.4%–56.4% | 0.2478 | 0.005 | 0.6889 | 2.81% |
| Regression | 2911 | 53.6% (1559-1352) | 52.0%–55.1% | 0.2508 | -0.008 | 0.6972 | 3.44% |
| **Ensemble** | 2961 | 55.0% (1629-1332) | 53.5%–56.5% | 0.2470 | 0.008 | 0.6872 | 2.21% |
| Home-rate baseline | 2961 | 53.1% (1571-1390) | 51.5%–54.6% | 0.2493 | -0.001 | 0.6917 | 0.61% |

### Calibration (ensemble)

| Forecast bin | n | Avg forecast | Observed home-win rate | Gap |
| --- | --- | --- | --- | --- |
| 30%–40% | 104 | 37.6% | 32.7% | 4.9% |
| 40%–50% | 782 | 46.1% | 49.0% | 2.8% |
| 50%–60% | 1583 | 54.7% | 55.3% | 0.6% |
| 60%–70% | 462 | 63.3% | 57.4% | 5.9% |
| 70%–80% | 30 | 72.6% | 66.7% | 5.9% |

### Accuracy by pick confidence (ensemble)

| Confidence | n | Accuracy | Avg confidence |
| --- | --- | --- | --- |
| 50%–55% | 1390 | 52.4% | 52.4% |
| 55%–65% | 1403 | 56.8% | 58.7% |
| 65%–75% | 164 | 62.2% | 67.7% |
| 75%–100% | 4 | 50.0% | 78.2% |

### By month (ensemble)

| Month | n | Accuracy | Brier |
| --- | --- | --- | --- |
| 2025-04 | 2 | 50.0% | 0.2376 |
| 2025-06 | 4 | 75.0% | 0.2129 |
| 2025-07 | 27 | 44.4% | 0.2549 |
| 2025-08 | 15 | 40.0% | 0.2657 |
| 2025-09 | 15 | 46.7% | 0.2937 |
| 2025-10 | 1 | 0.0% | 0.3819 |
| 2026-02 | 124 | 54.8% | 0.2565 |
| 2026-03 | 380 | 56.6% | 0.2476 |
| 2026-04 | 392 | 53.1% | 0.2495 |
| 2026-05 | 419 | 56.1% | 0.2452 |
| 2026-06 | 394 | 49.7% | 0.2538 |
| 2026-07 | 371 | 55.3% | 0.2463 |
| 2026-08 | 417 | 56.4% | 0.2447 |
| 2026-09 | 368 | 59.5% | 0.2366 |
| 2026-10 | 32 | 59.4% | 0.2324 |

## MLB (vs-rotation-lean)

- Variant config: features [eloDiff, pitcherVsRotationDiff], blend elo=0.4/reg=0.35
- Games in dataset: 3068 (replayed 3065, skipped 3 score-less)
- Graded: 2961 — warm-up excluded 81 (either team under 5 prior games), tied finals excluded 23
- Home win rate (graded window basis): 53.3%
- Regression: 59 refits over 2982 training rows; active for 2911/2961 graded games

| Source | n | Accuracy | 90% CI | Brier | Brier skill | Log loss | ECE |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Elo | 2961 | 54.9% (1626-1335) | 53.4%–56.4% | 0.2478 | 0.005 | 0.6889 | 2.81% |
| Regression | 2911 | 53.6% (1559-1352) | 52.0%–55.1% | 0.2496 | -0.003 | 0.6927 | 2.88% |
| **Ensemble** | 2961 | 54.5% (1614-1347) | 53.0%–56.0% | 0.2475 | 0.006 | 0.6882 | 1.69% |
| Home-rate baseline | 2961 | 53.1% (1571-1390) | 51.5%–54.6% | 0.2493 | -0.001 | 0.6917 | 0.61% |

### Calibration (ensemble)

| Forecast bin | n | Avg forecast | Observed home-win rate | Gap |
| --- | --- | --- | --- | --- |
| 30%–40% | 76 | 37.7% | 32.9% | 4.8% |
| 40%–50% | 819 | 46.3% | 49.3% | 3.0% |
| 50%–60% | 1639 | 54.8% | 54.7% | 0.0% |
| 60%–70% | 402 | 63.3% | 58.7% | 4.6% |
| 70%–80% | 25 | 72.2% | 60.0% | 12.2% |

### Accuracy by pick confidence (ensemble)

| Confidence | n | Accuracy | Avg confidence |
| --- | --- | --- | --- |
| 50%–55% | 1461 | 51.6% | 52.5% |
| 55%–65% | 1369 | 56.8% | 58.5% |
| 65%–75% | 126 | 62.7% | 67.7% |
| 75%–100% | 5 | 60.0% | 76.1% |

### By month (ensemble)

| Month | n | Accuracy | Brier |
| --- | --- | --- | --- |
| 2025-04 | 2 | 50.0% | 0.2376 |
| 2025-06 | 4 | 75.0% | 0.2129 |
| 2025-07 | 27 | 44.4% | 0.2549 |
| 2025-08 | 15 | 40.0% | 0.2657 |
| 2025-09 | 15 | 33.3% | 0.2974 |
| 2025-10 | 1 | 0.0% | 0.3036 |
| 2026-02 | 124 | 41.9% | 0.2586 |
| 2026-03 | 380 | 58.4% | 0.2465 |
| 2026-04 | 392 | 54.3% | 0.2492 |
| 2026-05 | 419 | 54.7% | 0.2452 |
| 2026-06 | 394 | 50.3% | 0.2545 |
| 2026-07 | 371 | 52.3% | 0.2481 |
| 2026-08 | 417 | 57.3% | 0.2444 |
| 2026-09 | 368 | 59.8% | 0.2392 |
| 2026-10 | 32 | 62.5% | 0.2334 |

## NHL (season reset)

- Games in dataset: 1283 (replayed 1283, skipped 0 score-less)
- Graded: 1191 — warm-up excluded 92 (either team under 5 prior games)
- Home win rate (graded window basis): 52.7%
- Regression: 23 refits over 1191 training rows; active for 1141/1191 graded games

| Source | n | Accuracy | 90% CI | Brier | Brier skill | Log loss | ECE |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Elo | 1191 | 56.0% (667-524) | 53.6%–58.4% | 0.2439 | 0.022 | 0.6810 | 3.50% |
| Regression | 1141 | 56.6% (646-495) | 54.2%–59.0% | 0.2459 | 0.014 | 0.6854 | 3.34% |
| **Ensemble** | 1191 | 56.5% (673-518) | 54.1%–58.9% | 0.2431 | 0.025 | 0.6793 | 2.66% |
| Home-rate baseline | 1191 | 52.5% (625-566) | 50.1%–54.9% | 0.2500 | -0.003 | 0.6932 | 0.96% |

### Calibration (ensemble)

| Forecast bin | n | Avg forecast | Observed home-win rate | Gap |
| --- | --- | --- | --- | --- |
| 20%–30% | 4 | 28.0% | 25.0% | 3.0% |
| 30%–40% | 62 | 36.2% | 25.8% | 10.4% |
| 40%–50% | 270 | 46.1% | 47.0% | 0.9% |
| 50%–60% | 537 | 54.9% | 53.4% | 1.5% |
| 60%–70% | 263 | 64.0% | 59.7% | 4.3% |
| 70%–80% | 52 | 73.2% | 67.3% | 5.9% |
| 80%–90% | 3 | 80.8% | 66.7% | 14.1% |

### Accuracy by pick confidence (ensemble)

| Confidence | n | Accuracy | Avg confidence |
| --- | --- | --- | --- |
| 50%–55% | 445 | 49.9% | 52.3% |
| 55%–65% | 577 | 59.8% | 59.2% |
| 65%–75% | 156 | 60.9% | 68.6% |
| 75%–100% | 13 | 84.6% | 78.3% |

### By month (ensemble)

| Month | n | Accuracy | Brier |
| --- | --- | --- | --- |
| 2026-01 | 57 | 50.9% | 0.2488 |
| 2026-02 | 74 | 55.4% | 0.2334 |
| 2026-03 | 242 | 50.8% | 0.2523 |
| 2026-04 | 166 | 58.4% | 0.2394 |
| 2026-05 | 35 | 60.0% | 0.2465 |
| 2026-06 | 6 | 66.7% | 0.2319 |
| 2026-09 | 73 | 61.6% | 0.2422 |
| 2026-10 | 218 | 61.5% | 0.2371 |
| 2026-11 | 209 | 52.2% | 0.2525 |
| 2026-12 | 111 | 63.1% | 0.2267 |

## NHL (season-regressed 0.75)

- Games in dataset: 1283 (replayed 1283, skipped 0 score-less)
- Graded: 1191 — warm-up excluded 92 (either team under 5 prior games)
- Home win rate (graded window basis): 52.7%
- Regression: 23 refits over 1191 training rows; active for 1141/1191 graded games

| Source | n | Accuracy | 90% CI | Brier | Brier skill | Log loss | ECE |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Elo | 1191 | 57.2% (681-510) | 54.8%–59.5% | 0.2411 | 0.033 | 0.6753 | 3.93% |
| Regression | 1141 | 56.5% (645-496) | 54.1%–58.9% | 0.2459 | 0.014 | 0.6853 | 3.25% |
| **Ensemble** | 1191 | 57.3% (682-509) | 54.9%–59.6% | 0.2417 | 0.031 | 0.6764 | 2.28% |
| Home-rate baseline | 1191 | 52.5% (625-566) | 50.1%–54.9% | 0.2500 | -0.003 | 0.6932 | 0.96% |

### Calibration (ensemble)

| Forecast bin | n | Avg forecast | Observed home-win rate | Gap |
| --- | --- | --- | --- | --- |
| 20%–30% | 14 | 26.4% | 14.3% | 12.1% |
| 30%–40% | 76 | 36.3% | 36.8% | 0.6% |
| 40%–50% | 287 | 45.8% | 45.3% | 0.5% |
| 50%–60% | 465 | 55.1% | 53.8% | 1.4% |
| 60%–70% | 273 | 64.3% | 59.7% | 4.6% |
| 70%–80% | 69 | 73.1% | 66.7% | 6.5% |
| 80%–90% | 7 | 83.1% | 85.7% | 2.6% |

### Accuracy by pick confidence (ensemble)

| Confidence | n | Accuracy | Avg confidence |
| --- | --- | --- | --- |
| 50%–55% | 388 | 51.3% | 52.4% |
| 55%–65% | 589 | 57.4% | 59.3% |
| 65%–75% | 187 | 66.8% | 68.9% |
| 75%–100% | 27 | 74.1% | 78.5% |

### By month (ensemble)

| Month | n | Accuracy | Brier |
| --- | --- | --- | --- |
| 2026-01 | 57 | 56.1% | 0.2410 |
| 2026-02 | 74 | 55.4% | 0.2367 |
| 2026-03 | 242 | 52.9% | 0.2523 |
| 2026-04 | 166 | 59.6% | 0.2398 |
| 2026-05 | 35 | 57.1% | 0.2436 |
| 2026-06 | 6 | 66.7% | 0.2324 |
| 2026-09 | 73 | 60.3% | 0.2426 |
| 2026-10 | 218 | 60.6% | 0.2327 |
| 2026-11 | 209 | 54.5% | 0.2515 |
| 2026-12 | 111 | 61.3% | 0.2238 |

## NHL (raw carryover)

- Games in dataset: 1283 (replayed 1283, skipped 0 score-less)
- Graded: 1191 — warm-up excluded 92 (either team under 5 prior games)
- Home win rate (graded window basis): 52.7%
- Regression: 23 refits over 1191 training rows; active for 1141/1191 graded games

| Source | n | Accuracy | 90% CI | Brier | Brier skill | Log loss | ECE |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Elo | 1191 | 57.9% (689-502) | 55.5%–60.2% | 0.2412 | 0.033 | 0.6755 | 4.02% |
| Regression | 1141 | 56.3% (642-499) | 53.9%–58.7% | 0.2468 | 0.010 | 0.6876 | 3.12% |
| **Ensemble** | 1191 | 58.4% (696-495) | 56.1%–60.8% | 0.2417 | 0.031 | 0.6764 | 3.21% |
| Home-rate baseline | 1191 | 52.5% (625-566) | 50.1%–54.9% | 0.2500 | -0.003 | 0.6932 | 0.96% |

### Calibration (ensemble)

| Forecast bin | n | Avg forecast | Observed home-win rate | Gap |
| --- | --- | --- | --- | --- |
| 10%–20% | 2 | 17.4% | 50.0% | 32.6% |
| 20%–30% | 22 | 26.4% | 18.2% | 8.2% |
| 30%–40% | 65 | 36.1% | 30.8% | 5.4% |
| 40%–50% | 288 | 45.8% | 44.4% | 1.3% |
| 50%–60% | 464 | 55.1% | 56.3% | 1.2% |
| 60%–70% | 268 | 64.4% | 57.5% | 6.9% |
| 70%–80% | 70 | 73.5% | 67.1% | 6.4% |
| 80%–90% | 12 | 82.9% | 83.3% | 0.5% |

### Accuracy by pick confidence (ensemble)

| Confidence | n | Accuracy | Avg confidence |
| --- | --- | --- | --- |
| 50%–55% | 395 | 52.7% | 52.4% |
| 55%–65% | 563 | 59.5% | 59.3% |
| 65%–75% | 192 | 64.6% | 68.9% |
| 75%–100% | 41 | 70.7% | 78.9% |

### By month (ensemble)

| Month | n | Accuracy | Brier |
| --- | --- | --- | --- |
| 2026-01 | 57 | 57.9% | 0.2375 |
| 2026-02 | 74 | 58.1% | 0.2340 |
| 2026-03 | 242 | 55.8% | 0.2526 |
| 2026-04 | 166 | 60.8% | 0.2406 |
| 2026-05 | 35 | 57.1% | 0.2429 |
| 2026-06 | 6 | 66.7% | 0.2319 |
| 2026-09 | 73 | 61.6% | 0.2446 |
| 2026-10 | 218 | 61.0% | 0.2326 |
| 2026-11 | 209 | 55.0% | 0.2517 |
| 2026-12 | 111 | 60.4% | 0.2239 |

## NCAA Basketball (season reset)

- Games in dataset: 5180 (replayed 5178, skipped 2 score-less)
- Graded: 3707 — warm-up excluded 1471 (either team under 5 prior games)
- Home win rate (graded window basis): 67.4%
- Regression: 74 refits over 3707 training rows; active for 3657/3707 graded games

| Source | n | Accuracy | 90% CI | Brier | Brier skill | Log loss | ECE |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Elo | 3707 | 69.4% (2573-1134) | 68.2%–70.7% | 0.2062 | 0.086 | 0.6006 | 7.02% |
| Regression | 3657 | 69.5% (2542-1115) | 68.3%–70.8% | 0.1976 | 0.123 | 0.5824 | 1.48% |
| **Ensemble** | 3707 | 69.7% (2583-1124) | 68.4%–70.9% | 0.1991 | 0.117 | 0.5831 | 4.22% |
| Home-rate baseline | 3707 | 65.6% (2433-1274) | 64.3%–66.9% | 0.2254 | 0.001 | 0.6430 | 3.30% |

### Calibration (ensemble)

| Forecast bin | n | Avg forecast | Observed home-win rate | Gap |
| --- | --- | --- | --- | --- |
| 10%–20% | 4 | 19.6% | 0.0% | 19.6% |
| 20%–30% | 79 | 26.5% | 32.9% | 6.5% |
| 30%–40% | 214 | 35.7% | 36.0% | 0.3% |
| 40%–50% | 455 | 45.4% | 43.5% | 1.9% |
| 50%–60% | 776 | 55.3% | 56.6% | 1.3% |
| 60%–70% | 1030 | 65.0% | 70.8% | 5.7% |
| 70%–80% | 798 | 74.7% | 79.9% | 5.2% |
| 80%–90% | 330 | 83.7% | 92.4% | 8.7% |
| 90%–100% | 21 | 91.5% | 100.0% | 8.5% |

### Accuracy by pick confidence (ensemble)

| Confidence | n | Accuracy | Avg confidence |
| --- | --- | --- | --- |
| 50%–55% | 613 | 54.6% | 52.5% |
| 55%–65% | 1249 | 62.0% | 60.1% |
| 65%–75% | 1100 | 75.0% | 69.6% |
| 75%–100% | 745 | 87.0% | 80.5% |

### By month (ensemble)

| Month | n | Accuracy | Brier |
| --- | --- | --- | --- |
| 2026-01 | 6 | 83.3% | 0.1570 |
| 2026-02 | 1162 | 66.7% | 0.2124 |
| 2026-03 | 613 | 65.3% | 0.2143 |
| 2026-04 | 13 | 46.2% | 0.2712 |
| 2026-11 | 1302 | 73.4% | 0.1867 |
| 2026-12 | 611 | 72.2% | 0.1840 |

## NCAA Basketball (season-regressed 0.75)

- Games in dataset: 5180 (replayed 5178, skipped 2 score-less)
- Graded: 3707 — warm-up excluded 1471 (either team under 5 prior games)
- Home win rate (graded window basis): 67.4%
- Regression: 74 refits over 3707 training rows; active for 3657/3707 graded games

| Source | n | Accuracy | 90% CI | Brier | Brier skill | Log loss | ECE |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Elo | 3707 | 68.0% (2522-1185) | 66.8%–69.3% | 0.2055 | 0.089 | 0.5974 | 5.97% |
| Regression | 3657 | 68.8% (2516-1141) | 67.5%–70.1% | 0.1988 | 0.118 | 0.5909 | 1.93% |
| **Ensemble** | 3707 | 69.5% (2577-1130) | 68.3%–70.8% | 0.1991 | 0.118 | 0.5820 | 3.50% |
| Home-rate baseline | 3707 | 65.6% (2433-1274) | 64.3%–66.9% | 0.2254 | 0.001 | 0.6430 | 3.30% |

### Calibration (ensemble)

| Forecast bin | n | Avg forecast | Observed home-win rate | Gap |
| --- | --- | --- | --- | --- |
| 10%–20% | 9 | 18.4% | 33.3% | 15.0% |
| 20%–30% | 94 | 26.4% | 29.8% | 3.4% |
| 30%–40% | 242 | 35.8% | 37.2% | 1.3% |
| 40%–50% | 461 | 45.4% | 45.6% | 0.2% |
| 50%–60% | 742 | 55.2% | 59.3% | 4.1% |
| 60%–70% | 919 | 65.1% | 67.2% | 2.1% |
| 70%–80% | 794 | 74.9% | 80.4% | 5.5% |
| 80%–90% | 393 | 83.9% | 89.8% | 6.0% |
| 90%–100% | 53 | 91.6% | 100.0% | 8.4% |

### Accuracy by pick confidence (ensemble)

| Confidence | n | Accuracy | Avg confidence |
| --- | --- | --- | --- |
| 50%–55% | 598 | 56.0% | 52.4% |
| 55%–65% | 1193 | 61.0% | 60.0% |
| 65%–75% | 1046 | 72.4% | 69.7% |
| 75%–100% | 870 | 87.0% | 81.2% |

### By month (ensemble)

| Month | n | Accuracy | Brier |
| --- | --- | --- | --- |
| 2026-01 | 6 | 83.3% | 0.1476 |
| 2026-02 | 1162 | 66.0% | 0.2125 |
| 2026-03 | 613 | 65.6% | 0.2148 |
| 2026-04 | 13 | 46.2% | 0.2695 |
| 2026-11 | 1302 | 73.3% | 0.1882 |
| 2026-12 | 611 | 72.5% | 0.1798 |

## NCAA Basketball (raw carryover)

- Games in dataset: 5180 (replayed 5178, skipped 2 score-less)
- Graded: 3707 — warm-up excluded 1471 (either team under 5 prior games)
- Home win rate (graded window basis): 67.4%
- Regression: 74 refits over 3707 training rows; active for 3657/3707 graded games

| Source | n | Accuracy | 90% CI | Brier | Brier skill | Log loss | ECE |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Elo | 3707 | 67.0% (2484-1223) | 65.7%–68.3% | 0.2072 | 0.081 | 0.6006 | 5.95% |
| Regression | 3657 | 68.7% (2514-1143) | 67.5%–70.0% | 0.1986 | 0.119 | 0.5849 | 2.25% |
| **Ensemble** | 3707 | 68.9% (2555-1152) | 67.7%–70.2% | 0.1998 | 0.114 | 0.5833 | 3.47% |
| Home-rate baseline | 3707 | 65.6% (2433-1274) | 64.3%–66.9% | 0.2254 | 0.001 | 0.6430 | 3.30% |

### Calibration (ensemble)

| Forecast bin | n | Avg forecast | Observed home-win rate | Gap |
| --- | --- | --- | --- | --- |
| 10%–20% | 11 | 18.1% | 27.3% | 9.1% |
| 20%–30% | 91 | 26.2% | 28.6% | 2.4% |
| 30%–40% | 253 | 35.7% | 37.5% | 1.9% |
| 40%–50% | 481 | 45.6% | 48.4% | 2.9% |
| 50%–60% | 725 | 55.3% | 58.8% | 3.4% |
| 60%–70% | 886 | 65.0% | 67.4% | 2.4% |
| 70%–80% | 783 | 74.9% | 79.8% | 5.0% |
| 80%–90% | 411 | 84.1% | 88.3% | 4.3% |
| 90%–100% | 66 | 92.0% | 98.5% | 6.5% |

### Accuracy by pick confidence (ensemble)

| Confidence | n | Accuracy | Avg confidence |
| --- | --- | --- | --- |
| 50%–55% | 593 | 54.3% | 52.4% |
| 55%–65% | 1210 | 59.8% | 59.9% |
| 65%–75% | 1012 | 72.4% | 69.8% |
| 75%–100% | 892 | 87.1% | 81.6% |

### By month (ensemble)

| Month | n | Accuracy | Brier |
| --- | --- | --- | --- |
| 2026-01 | 6 | 83.3% | 0.1452 |
| 2026-02 | 1162 | 65.8% | 0.2123 |
| 2026-03 | 613 | 65.7% | 0.2150 |
| 2026-04 | 13 | 46.2% | 0.2684 |
| 2026-11 | 1302 | 71.5% | 0.1904 |
| 2026-12 | 611 | 72.8% | 0.1797 |

## College Football

- Games in dataset: 2757 (replayed 2757, skipped 0 score-less)
- Graded: 2089 — warm-up excluded 668 (either team under 5 prior games)
- Home win rate (graded window basis): 64.1%
- Regression: 41 refits over 2089 training rows; active for 2039/2089 graded games

| Source | n | Accuracy | 90% CI | Brier | Brier skill | Log loss | ECE |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Elo | 2089 | 69.2% (1446-643) | 67.6%–70.9% | 0.1961 | 0.187 | 0.5749 | 2.79% |
| Regression | 2039 | 69.7% (1421-618) | 68.0%–71.4% | 0.1959 | 0.188 | 0.5741 | 2.97% |
| **Ensemble** | 2089 | 69.8% (1459-630) | 68.2%–71.5% | 0.1941 | 0.196 | 0.5696 | 1.60% |
| Home-rate baseline | 2089 | 59.3% (1239-850) | 57.5%–61.1% | 0.2451 | -0.016 | 0.6839 | 5.97% |

### Calibration (ensemble)

| Forecast bin | n | Avg forecast | Observed home-win rate | Gap |
| --- | --- | --- | --- | --- |
| 0%–10% | 8 | 6.4% | 12.5% | 6.1% |
| 10%–20% | 57 | 16.3% | 10.5% | 5.8% |
| 20%–30% | 138 | 25.8% | 23.2% | 2.7% |
| 30%–40% | 208 | 35.1% | 35.1% | 0.0% |
| 40%–50% | 263 | 45.3% | 43.7% | 1.6% |
| 50%–60% | 331 | 55.0% | 53.5% | 1.6% |
| 60%–70% | 353 | 65.1% | 65.4% | 0.3% |
| 70%–80% | 349 | 74.8% | 77.7% | 2.9% |
| 80%–90% | 284 | 85.1% | 84.2% | 1.0% |
| 90%–100% | 98 | 93.0% | 95.9% | 2.9% |

### Accuracy by pick confidence (ensemble)

| Confidence | n | Accuracy | Avg confidence |
| --- | --- | --- | --- |
| 50%–55% | 302 | 52.0% | 52.3% |
| 55%–65% | 566 | 59.9% | 60.0% |
| 65%–75% | 555 | 70.6% | 69.8% |
| 75%–100% | 666 | 85.7% | 83.7% |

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
| 2026-08 | 6 | 50.0% | 0.2724 |
| 2026-09 | 214 | 76.2% | 0.1685 |
| 2026-10 | 280 | 65.0% | 0.2110 |
| 2026-11 | 270 | 70.4% | 0.1938 |
| 2026-12 | 13 | 84.6% | 0.1796 |

## NFL

- Variant config: features [eloDiff, netEpaDiff]
- Games in dataset: 1063 (replayed 1063, skipped 0 score-less)
- Graded: 979 — warm-up excluded 82 (either team under 5 prior games), tied finals excluded 2
- Home win rate (graded window basis): 54.5%
- Regression: 19 refits over 981 training rows; active for 929/979 graded games

| Source | n | Accuracy | 90% CI | Brier | Brier skill | Log loss | ECE |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Elo | 979 | 64.8% (634-345) | 62.2%–67.3% | 0.2193 | 0.114 | 0.6282 | 2.53% |
| Regression | 929 | 64.7% (601-328) | 62.1%–67.3% | 0.2206 | 0.110 | 0.6328 | 3.27% |
| **Ensemble** | 979 | 64.7% (633-346) | 62.1%–67.2% | 0.2187 | 0.116 | 0.6273 | 2.60% |
| Home-rate baseline | 979 | 54.6% (535-444) | 52.0%–57.3% | 0.2485 | -0.004 | 0.6901 | 0.47% |

### Calibration (ensemble)

| Forecast bin | n | Avg forecast | Observed home-win rate | Gap |
| --- | --- | --- | --- | --- |
| 0%–10% | 1 | 8.1% | 100.0% | 91.9% |
| 10%–20% | 20 | 15.4% | 25.0% | 9.6% |
| 20%–30% | 59 | 25.3% | 27.1% | 1.9% |
| 30%–40% | 107 | 35.6% | 34.6% | 1.0% |
| 40%–50% | 151 | 45.0% | 41.7% | 3.3% |
| 50%–60% | 196 | 54.9% | 51.5% | 3.4% |
| 60%–70% | 197 | 65.0% | 64.0% | 1.1% |
| 70%–80% | 159 | 74.6% | 73.0% | 1.7% |
| 80%–90% | 76 | 84.3% | 80.3% | 4.1% |
| 90%–100% | 13 | 91.9% | 100.0% | 8.1% |

### Accuracy by pick confidence (ensemble)

| Confidence | n | Accuracy | Avg confidence |
| --- | --- | --- | --- |
| 50%–55% | 171 | 47.4% | 52.4% |
| 55%–65% | 338 | 61.8% | 59.8% |
| 65%–75% | 258 | 68.6% | 69.7% |
| 75%–100% | 212 | 78.3% | 81.4% |

### By month (ensemble)

| Month | n | Accuracy | Brier |
| --- | --- | --- | --- |
| 2023-10 | 40 | 57.5% | 0.2293 |
| 2023-11 | 58 | 69.0% | 0.2147 |
| 2023-12 | 75 | 62.7% | 0.2371 |
| 2024-01 | 29 | 58.6% | 0.2475 |
| 2024-02 | 1 | 0.0% | 0.2862 |
| 2024-09 | 63 | 52.4% | 0.2542 |
| 2024-10 | 60 | 63.3% | 0.2151 |
| 2024-11 | 60 | 76.7% | 0.1914 |
| 2024-12 | 73 | 76.7% | 0.1671 |
| 2025-01 | 28 | 60.7% | 0.2578 |
| 2025-02 | 1 | 100.0% | 0.1989 |
| 2025-09 | 63 | 69.8% | 0.2020 |
| 2025-10 | 58 | 65.5% | 0.2383 |
| 2025-11 | 70 | 62.9% | 0.2219 |
| 2025-12 | 64 | 59.4% | 0.2284 |
| 2026-01 | 28 | 64.3% | 0.2210 |
| 2026-02 | 1 | 100.0% | 0.1798 |
| 2026-09 | 48 | 66.7% | 0.2354 |
| 2026-10 | 59 | 54.2% | 0.2378 |
| 2026-11 | 70 | 71.4% | 0.1823 |
| 2026-12 | 30 | 60.0% | 0.2010 |

## NFL (epa full features)

- Variant config: features [eloDiff, momentumDiff, marginDiff, pythLuckDiff, netEpaDiff]
- Games in dataset: 1063 (replayed 1063, skipped 0 score-less)
- Graded: 979 — warm-up excluded 82 (either team under 5 prior games), tied finals excluded 2
- Home win rate (graded window basis): 54.5%
- Regression: 19 refits over 981 training rows; active for 929/979 graded games

| Source | n | Accuracy | 90% CI | Brier | Brier skill | Log loss | ECE |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Elo | 979 | 64.8% (634-345) | 62.2%–67.3% | 0.2193 | 0.114 | 0.6282 | 2.53% |
| Regression | 929 | 64.8% (602-327) | 62.2%–67.4% | 0.2241 | 0.096 | 0.6417 | 4.85% |
| **Ensemble** | 979 | 64.8% (634-345) | 62.2%–67.3% | 0.2197 | 0.112 | 0.6295 | 2.58% |
| Home-rate baseline | 979 | 54.6% (535-444) | 52.0%–57.3% | 0.2485 | -0.004 | 0.6901 | 0.47% |

### Calibration (ensemble)

| Forecast bin | n | Avg forecast | Observed home-win rate | Gap |
| --- | --- | --- | --- | --- |
| 0%–10% | 1 | 7.4% | 100.0% | 92.6% |
| 10%–20% | 23 | 15.2% | 17.4% | 2.2% |
| 20%–30% | 66 | 25.5% | 27.3% | 1.7% |
| 30%–40% | 112 | 35.7% | 36.6% | 0.9% |
| 40%–50% | 145 | 45.0% | 42.8% | 2.2% |
| 50%–60% | 188 | 55.1% | 53.7% | 1.4% |
| 60%–70% | 174 | 64.9% | 60.3% | 4.5% |
| 70%–80% | 171 | 74.8% | 74.3% | 0.5% |
| 80%–90% | 83 | 84.1% | 77.1% | 7.0% |
| 90%–100% | 16 | 91.9% | 100.0% | 8.1% |

### Accuracy by pick confidence (ensemble)

| Confidence | n | Accuracy | Avg confidence |
| --- | --- | --- | --- |
| 50%–55% | 167 | 52.1% | 52.5% |
| 55%–65% | 325 | 60.3% | 60.0% |
| 65%–75% | 252 | 67.9% | 69.9% |
| 75%–100% | 235 | 76.6% | 81.5% |

### By month (ensemble)

| Month | n | Accuracy | Brier |
| --- | --- | --- | --- |
| 2023-10 | 40 | 57.5% | 0.2293 |
| 2023-11 | 58 | 69.0% | 0.2163 |
| 2023-12 | 75 | 58.7% | 0.2404 |
| 2024-01 | 29 | 58.6% | 0.2567 |
| 2024-02 | 1 | 0.0% | 0.3446 |
| 2024-09 | 63 | 52.4% | 0.2567 |
| 2024-10 | 60 | 60.0% | 0.2182 |
| 2024-11 | 60 | 78.3% | 0.1923 |
| 2024-12 | 73 | 75.3% | 0.1666 |
| 2025-01 | 28 | 60.7% | 0.2566 |
| 2025-02 | 1 | 100.0% | 0.2025 |
| 2025-09 | 63 | 69.8% | 0.2025 |
| 2025-10 | 58 | 65.5% | 0.2387 |
| 2025-11 | 70 | 64.3% | 0.2244 |
| 2025-12 | 64 | 62.5% | 0.2255 |
| 2026-01 | 28 | 71.4% | 0.2171 |
| 2026-02 | 1 | 100.0% | 0.1866 |
| 2026-09 | 48 | 64.6% | 0.2348 |
| 2026-10 | 59 | 55.9% | 0.2389 |
| 2026-11 | 70 | 71.4% | 0.1829 |
| 2026-12 | 30 | 63.3% | 0.2008 |

## NFL (base4 (no epa))

- Games in dataset: 1063 (replayed 1063, skipped 0 score-less)
- Graded: 979 — warm-up excluded 82 (either team under 5 prior games), tied finals excluded 2
- Home win rate (graded window basis): 54.5%
- Regression: 19 refits over 981 training rows; active for 929/979 graded games

| Source | n | Accuracy | 90% CI | Brier | Brier skill | Log loss | ECE |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Elo | 979 | 64.8% (634-345) | 62.2%–67.3% | 0.2193 | 0.114 | 0.6282 | 2.53% |
| Regression | 929 | 65.3% (607-322) | 62.8%–67.9% | 0.2234 | 0.099 | 0.6402 | 4.07% |
| **Ensemble** | 979 | 65.0% (636-343) | 62.5%–67.5% | 0.2197 | 0.112 | 0.6298 | 3.07% |
| Home-rate baseline | 979 | 54.6% (535-444) | 52.0%–57.3% | 0.2485 | -0.004 | 0.6901 | 0.47% |

### Calibration (ensemble)

| Forecast bin | n | Avg forecast | Observed home-win rate | Gap |
| --- | --- | --- | --- | --- |
| 0%–10% | 2 | 8.5% | 50.0% | 41.4% |
| 10%–20% | 22 | 15.6% | 27.3% | 11.6% |
| 20%–30% | 65 | 25.4% | 27.7% | 2.3% |
| 30%–40% | 110 | 35.2% | 32.7% | 2.5% |
| 40%–50% | 150 | 45.1% | 43.3% | 1.8% |
| 50%–60% | 181 | 55.2% | 55.8% | 0.6% |
| 60%–70% | 180 | 64.8% | 61.7% | 3.1% |
| 70%–80% | 162 | 74.8% | 70.4% | 4.4% |
| 80%–90% | 95 | 84.1% | 78.9% | 5.2% |
| 90%–100% | 12 | 92.1% | 100.0% | 7.9% |

### Accuracy by pick confidence (ensemble)

| Confidence | n | Accuracy | Avg confidence |
| --- | --- | --- | --- |
| 50%–55% | 164 | 50.6% | 52.4% |
| 55%–65% | 316 | 60.8% | 59.9% |
| 65%–75% | 263 | 67.3% | 69.7% |
| 75%–100% | 236 | 78.0% | 81.6% |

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
| 2026-09 | 48 | 64.6% | 0.2344 |
| 2026-10 | 59 | 57.6% | 0.2376 |
| 2026-11 | 70 | 71.4% | 0.1834 |
| 2026-12 | 30 | 63.3% | 0.2002 |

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
| expanding (goals only) | 5375 | 50.4% | 0.2108 | 1.0166 | 0.6086 |
| xg-blend 0.5 (production) **(best)** | 5375 | 51.0% | 0.2104 | 1.0153 | 0.6076 |
| xg-blend 0.7 | 5375 | 50.9% | 0.2105 | 1.0154 | 0.6077 |
| xg-blend 0.9 | 5375 | 50.9% | 0.2106 | 1.0159 | 0.6080 |
| xg 0.7 + dixon-coles | 5375 | 50.8% | 0.2105 | 1.0156 | 0.6080 |

Per-league detail below is the best variant by aggregate RPS: **xg-blend 0.5 (production)**.

## Soccer (3-way: home / draw / away)

Walk-forward Poisson attack/defense model (the production `simulateSoccerMatch`
shape, rebuilt incrementally so every match is predicted from strictly earlier
matches in its league). Grading is 3-way — a coin has no place here: RPS is the
soccer-standard ordered score (0 = perfect; lower is better), multiclass Brier
ranges 0-2 with 0.667 for uniform 1/3 guesses.

**Aggregate over 5375 graded matches:** accuracy 51.0%,
RPS 0.2104, log loss 1.0153, multiclass Brier 0.6076.
Draw probability mass 23.8% vs actual draw rate 25.0% (picked draw as most likely 6×).

| League | Graded | Model acc | Freq baseline acc | Model RPS | Baseline RPS | Log loss | Draws actual |
| --- | --- | --- | --- | --- | --- | --- | --- |
| ELC | 722 | 44.3% | 42.2% | 0.2234 | 0.2309 | 1.0609 | 26.8% |
| BSA | 532 | 52.1% | 51.1% | 0.2057 | 0.2163 | 1.0037 | 25.7% |
| PD | 477 | 53.0% | 46.1% | 0.2043 | 0.2298 | 0.9895 | 25.1% |
| PL | 466 | 49.4% | 41.8% | 0.2085 | 0.2272 | 1.0367 | 28.1% |
| SA | 466 | 56.0% | 41.6% | 0.2025 | 0.2354 | 0.9856 | 24.2% |
| MLS | 461 | 47.5% | 46.0% | 0.2250 | 0.2273 | 1.0634 | 24.6% |
| DED | 391 | 50.1% | 41.7% | 0.2064 | 0.2301 | 1.0234 | 26.4% |
| FL1 | 376 | 50.3% | 43.6% | 0.2134 | 0.2369 | 1.0160 | 23.4% |
| PPL | 376 | 56.9% | 40.2% | 0.1833 | 0.2325 | 0.9385 | 25.9% |
| BL1 | 366 | 55.5% | 45.4% | 0.2010 | 0.2312 | 0.9885 | 23.8% |
| MX | 222 | 43.7% | 40.1% | 0.2297 | 0.2312 | 1.0940 | 27.6% |
| CL | 162 | 55.6% | 47.5% | 0.2175 | 0.2403 | 0.9841 | 19.0% |
| EL | 143 | 55.9% | 48.3% | 0.2227 | 0.2388 | 0.9870 | 18.5% |
| INT | 101 | 54.5% | 48.5% | 0.2143 | 0.2401 | 0.9765 | 23.7% |
| CLI | 51 | 41.2% | 41.2% | 0.2183 | 0.2249 | 1.0702 | 26.8% |

*6 league(s) below 50 graded matches omitted from the table (CDF, CDR, CIT, DFB, FAC, UNL) — still counted in the aggregate.*

### Home-win calibration (aggregate)

| Forecast bin | n | Avg forecast | Observed home-win rate | Gap |
| --- | --- | --- | --- | --- |
| 0%–10% | 18 | 8.0% | 11.1% | 3.1% |
| 10%–20% | 152 | 16.0% | 11.8% | 4.2% |
| 20%–30% | 595 | 25.8% | 24.5% | 1.2% |
| 30%–40% | 1252 | 35.5% | 34.3% | 1.2% |
| 40%–50% | 1493 | 44.9% | 46.6% | 1.7% |
| 50%–60% | 1073 | 54.5% | 53.3% | 1.2% |
| 60%–70% | 562 | 64.4% | 63.2% | 1.2% |
| 70%–80% | 179 | 74.5% | 79.3% | 4.8% |
| 80%–90% | 48 | 83.6% | 72.9% | 10.7% |
| 90%–100% | 3 | 91.0% | 100.0% | 9.0% |

*Goals-only model (no xG, no lineups); leagues are independent pools, so
cross-competition form is invisible; cup fields mix divisions. Draws are the
known hard class — argmax rarely picks them, which the draw-mass line above
makes explicit rather than hiding.*

## Out-of-sample holdout (games from 2026-08-11)

Walk-forward replay keeps each prediction honest; this section also removes
*model-selection* leakage. Every variant and constant was chosen on games before
2026-08-11; the games below were never seen when those choices were made.
`*` marks the production default. Skill > 0 means the model beats the naive
baseline (expanding home-win rate; league outcome frequency for soccer).

| Model | Holdout n | Accuracy (90% CI) | Brier / RPS | Baseline | Skill | Tuned-on accuracy | Tuned-on Brier / RPS |
| --- | --- | --- | --- | --- | --- | --- | --- |
| nba (season reset) * | 449 | 62.4% (58.5%–66.0%) | 0.2306 | 0.2514 | 0.083 | 70.0% | 0.1965 |
| nba (season-regressed 0.75) | 449 | 62.4% (58.5%–66.0%) | 0.2368 | 0.2514 | 0.058 | 69.5% | 0.1973 |
| nba (raw carryover) | 449 | 60.6% (56.7%–64.3%) | 0.2426 | 0.2514 | 0.035 | 69.2% | 0.1974 |
| mlb * | 683 | 57.1% (54.0%–60.2%) | 0.2431 | 0.2486 | 0.022 | 54.3% | 0.2492 |
| mlb (pitcher-adjusted) | 683 | 57.2% (54.1%–60.3%) | 0.2405 | 0.2486 | 0.033 | 54.0% | 0.2488 |
| mlb (vs-rotation) | 683 | 57.5% (54.4%–60.6%) | 0.2409 | 0.2486 | 0.031 | 54.3% | 0.2488 |
| mlb (vs-rotation-lean) | 683 | 58.0% (54.8%–61.0%) | 0.2423 | 0.2486 | 0.026 | 53.5% | 0.2491 |
| nhl (season reset) * | 611 | 58.6% (55.3%–61.8%) | 0.2411 | 0.2493 | 0.033 | 54.3% | 0.2453 |
| nhl (season-regressed 0.75) | 611 | 58.6% (55.3%–61.8%) | 0.2387 | 0.2493 | 0.042 | 55.9% | 0.2449 |
| nhl (raw carryover) | 611 | 58.9% (55.6%–62.1%) | 0.2390 | 0.2493 | 0.041 | 57.9% | 0.2445 |
| ncaab (season reset) * | 1913 | 73.0% (71.3%–74.7%) | 0.1858 | 0.2122 | 0.124 | 66.1% | 0.2133 |
| ncaab (season-regressed 0.75) | 1913 | 73.0% (71.3%–74.7%) | 0.1855 | 0.2122 | 0.126 | 65.8% | 0.2135 |
| ncaab (raw carryover) | 1913 | 71.9% (70.2%–73.6%) | 0.1870 | 0.2122 | 0.119 | 65.7% | 0.2134 |
| cfb * | 783 | 70.1% (67.4%–72.7%) | 0.1934 | 0.2418 | 0.200 | 69.7% | 0.1945 |
| nfl * | 207 | 63.8% (58.1%–69.1%) | 0.2132 | 0.2500 | 0.147 | 64.9% | 0.2202 |
| nfl (epa full features) | 207 | 64.3% (58.6%–69.5%) | 0.2135 | 0.2500 | 0.146 | 64.9% | 0.2214 |
| nfl (base4 (no epa)) | 207 | 64.7% (59.1%–70.0%) | 0.2131 | 0.2500 | 0.148 | 65.0% | 0.2215 |
| soccer (expanding (goals only)) | 1891 | 50.8% (48.9%–52.7%) | 0.2119 | 0.2317 | 0.085 | 50.2% | 0.2102 |
| soccer (xg-blend 0.5 (production)) * | 1891 | 51.1% (49.2%–53.0%) | 0.2119 | 0.2317 | 0.085 | 50.9% | 0.2096 |
| soccer (xg-blend 0.7) | 1891 | 51.1% (49.2%–53.0%) | 0.2120 | 0.2317 | 0.085 | 50.7% | 0.2096 |
| soccer (xg-blend 0.9) | 1891 | 51.2% (49.3%–53.1%) | 0.2121 | 0.2317 | 0.084 | 50.8% | 0.2098 |
| soccer (xg 0.7 + dixon-coles) | 1891 | 51.0% (49.1%–52.9%) | 0.2121 | 0.2317 | 0.085 | 50.7% | 0.2096 |
