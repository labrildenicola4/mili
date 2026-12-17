# MLB Hitter Projection Backtest

- Date: 2026-12-17
- Graded 86459 hitter-games (warm-up excluded 9827);
  opposing-starter hand known for 48246 of them.
- Fan baseline = the hitter's own season-to-date per-game averages.

| Variant | Hits MAE | Fan | League | TB MAE | Fan | HR MAE | Fan | Prop Brier |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| base (no platoon) | 0.6829 | 0.6869 | 0.6998 | 1.3115 | 1.3149 | 0.2068 | 0.2049 | 0.1791 |
| platoon shrink120 | 0.6842 | 0.6869 | 0.6998 | 1.3097 | 1.3149 | 0.2061 | 0.2049 | 0.1792 |
| platoon shrink60 | 0.6851 | 0.6869 | 0.6998 | 1.3095 | 1.3149 | 0.2056 | 0.2049 | 0.1795 |
| platoon120 binom .25 | 0.6842 | 0.6869 | 0.6998 | 1.3097 | 1.3149 | 0.2061 | 0.2049 | 0.1792 |
| platoon120 binom .375 | 0.6842 | 0.6869 | 0.6998 | 1.3097 | 1.3149 | 0.2061 | 0.2049 | 0.1792 |
| platoon120 binom .5 | 0.6842 | 0.6869 | 0.6998 | 1.3097 | 1.3149 | 0.2061 | 0.2049 | 0.1792 |
| platoon120 binom 1.0 | 0.6842 | 0.6869 | 0.6998 | 1.3097 | 1.3149 | 0.2061 | 0.2049 | 0.1794 |
| platoon120 tbCompound | 0.6842 | 0.6869 | 0.6998 | 1.3097 | 1.3149 | 0.2061 | 0.2049 | 0.1779 |
| DEFAULT: binom .375 tbC | 0.6842 | 0.6869 | 0.6998 | 1.3097 | 1.3149 | 0.2061 | 0.2049 | 0.1778 |

Hits dispersion ratio (Var/Mean): 0.91 — 1.0 is Poisson-consistent.

## Prop Brier by prop type

| Variant | Hits O0.5 | Hits O1.5 | TB O1.5 | HR |
| --- | --- | --- | --- | --- |
| base (no platoon) | 0.2391 | 0.1580 | 0.2228 | 0.0964 |
| platoon shrink120 | 0.2391 | 0.1580 | 0.2232 | 0.0966 |
| platoon shrink60 | 0.2393 | 0.1582 | 0.2237 | 0.0967 |
| platoon120 binom .25 | 0.2390 | 0.1580 | 0.2232 | 0.0966 |
| platoon120 binom .375 | 0.2390 | 0.1580 | 0.2232 | 0.0966 |
| platoon120 binom .5 | 0.2390 | 0.1580 | 0.2232 | 0.0966 |
| platoon120 binom 1.0 | 0.2397 | 0.1580 | 0.2232 | 0.0966 |
| platoon120 tbCompound | 0.2391 | 0.1580 | 0.2178 | 0.0966 |
| DEFAULT: binom .375 tbC | 0.2390 | 0.1580 | 0.2178 | 0.0966 |

## Prop calibration (pure Poisson baseline)

Variant: **base (no platoon)** (prop Brier 0.1791)

| Forecast bin | n | Avg forecast | Observed | Gap |
| --- | --- | --- | --- | --- |
| 0%–10% | 37640 | 8.0% | 7.5% | 0.4% |
| 10%–20% | 84708 | 14.6% | 14.1% | 0.5% |
| 20%–30% | 60687 | 24.4% | 23.7% | 0.6% |
| 30%–40% | 31951 | 35.2% | 29.3% | 5.9% |
| 40%–50% | 47066 | 45.3% | 39.5% | 5.8% |
| 50%–60% | 56110 | 55.1% | 54.3% | 0.9% |
| 60%–70% | 27638 | 62.7% | 65.1% | 2.4% |
| 70%–80% | 36 | 70.4% | 66.7% | 3.7% |

## Prop calibration (best count model: binomialWeight 0.375, tbCompound true)

Variant: **DEFAULT: binom .375 tbC** (prop Brier 0.1778)

| Forecast bin | n | Avg forecast | Observed | Gap |
| --- | --- | --- | --- | --- |
| 0%–10% | 39833 | 7.6% | 7.8% | 0.2% |
| 10%–20% | 84882 | 14.6% | 14.3% | 0.4% |
| 20%–30% | 70466 | 24.8% | 24.3% | 0.4% |
| 30%–40% | 53171 | 34.8% | 35.0% | 0.2% |
| 40%–50% | 21457 | 44.4% | 43.0% | 1.4% |
| 50%–60% | 40369 | 55.7% | 55.4% | 0.3% |
| 60%–70% | 34785 | 63.7% | 64.3% | 0.6% |
| 70%–80% | 873 | 71.5% | 69.8% | 1.7% |

## Out-of-sample holdout (games from 2026-08-11)

The count model was chosen on games before this date. Same walk-forward;
only the grading window differs.

| Variant | Window | Graded | Hits MAE | Fan hits MAE | TB MAE | Prop Brier | TB O1.5 Brier |
| --- | --- | --- | --- | --- | --- | --- | --- |
| platoon shrink120 | tuned-on | 73827 | 0.684 | 0.687 | 1.314 | 0.1797 | 0.2239 |
| platoon shrink120 | holdout | 12632 | 0.683 | 0.684 | 1.286 | 0.1763 | 0.2190 |
| DEFAULT: binom .375 tbC | tuned-on | 73827 | 0.684 | 0.687 | 1.314 | 0.1784 | 0.2186 |
| DEFAULT: binom .375 tbC | holdout | 12632 | 0.683 | 0.684 | 1.286 | 0.1747 | 0.2127 |

