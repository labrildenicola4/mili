# MLB Hitter Projection Backtest

- Date: 2026-08-10
- Graded 73461 hitter-games (warm-up excluded 9302);
  opposing-starter hand known for 0 of them.
- Fan baseline = the hitter's own season-to-date per-game averages.

| Variant | Hits MAE | Fan | League | TB MAE | Fan | HR MAE | Fan | Prop Brier |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| base (no platoon) | 0.6833 | 0.6874 | 0.6997 | 1.3168 | 1.3200 | 0.2081 | 0.2061 | 0.1798 |
| platoon shrink120 | 0.6846 | 0.6874 | 0.6997 | 1.3150 | 1.3200 | 0.2072 | 0.2061 | 0.1799 |
| platoon shrink60 | 0.6855 | 0.6874 | 0.6997 | 1.3147 | 1.3200 | 0.2068 | 0.2061 | 0.1801 |
| base decay .99 | 0.6830 | 0.6874 | 0.6997 | 1.3161 | 1.3200 | 0.2080 | 0.2061 | 0.1797 |
| platoon120 decay .99 | 0.6843 | 0.6874 | 0.6997 | 1.3145 | 1.3200 | 0.2073 | 0.2061 | 0.1798 |

Hits dispersion ratio (Var/Mean): 0.91 — 1.0 is Poisson-consistent.

## Prop calibration (best variant by hits MAE)

Variant: **base decay .99**

| Forecast bin | n | Avg forecast | Observed | Gap |
| --- | --- | --- | --- | --- |
| 0%–10% | 31631 | 8.0% | 7.6% | 0.4% |
| 10%–20% | 71631 | 14.6% | 14.1% | 0.4% |
| 20%–30% | 51795 | 24.3% | 23.8% | 0.6% |
| 30%–40% | 27070 | 35.2% | 29.5% | 5.8% |
| 40%–50% | 39872 | 45.3% | 39.6% | 5.7% |
| 50%–60% | 47951 | 55.2% | 54.4% | 0.8% |
| 60%–70% | 23858 | 62.7% | 65.1% | 2.4% |
| 70%–80% | 36 | 70.4% | 66.7% | 3.7% |

