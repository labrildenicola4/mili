# MLB Hitter Projection Backtest

- Date: 2026-08-10
- Graded 73461 hitter-games (warm-up excluded 9302);
  opposing-starter hand known for 34965 of them.
- Fan baseline = the hitter's own season-to-date per-game averages.

| Variant | Hits MAE | Fan | League | TB MAE | Fan | HR MAE | Fan | Prop Brier |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| base (no platoon) | 0.6830 | 0.6874 | 0.6997 | 1.3161 | 1.3200 | 0.2080 | 0.2061 | 0.1797 |
| platoon shrink120 | 0.6843 | 0.6874 | 0.6997 | 1.3145 | 1.3200 | 0.2073 | 0.2061 | 0.1798 |
| platoon shrink60 | 0.6852 | 0.6874 | 0.6997 | 1.3143 | 1.3200 | 0.2069 | 0.2061 | 0.1800 |
| platoon120 binom .25 | 0.6843 | 0.6874 | 0.6997 | 1.3145 | 1.3200 | 0.2073 | 0.2061 | 0.1798 |
| platoon120 binom .375 | 0.6843 | 0.6874 | 0.6997 | 1.3145 | 1.3200 | 0.2073 | 0.2061 | 0.1798 |
| platoon120 binom .5 | 0.6843 | 0.6874 | 0.6997 | 1.3145 | 1.3200 | 0.2073 | 0.2061 | 0.1798 |
| platoon120 binom 1.0 | 0.6843 | 0.6874 | 0.6997 | 1.3145 | 1.3200 | 0.2073 | 0.2061 | 0.1799 |
| platoon120 tbCompound | 0.6843 | 0.6874 | 0.6997 | 1.3145 | 1.3200 | 0.2073 | 0.2061 | 0.1785 |
| DEFAULT: binom .375 tbC | 0.6843 | 0.6874 | 0.6997 | 1.3145 | 1.3200 | 0.2073 | 0.2061 | 0.1784 |

Hits dispersion ratio (Var/Mean): 0.91 — 1.0 is Poisson-consistent.

## Prop Brier by prop type

| Variant | Hits O0.5 | Hits O1.5 | TB O1.5 | HR |
| --- | --- | --- | --- | --- |
| base (no platoon) | 0.2389 | 0.1589 | 0.2237 | 0.0971 |
| platoon shrink120 | 0.2390 | 0.1590 | 0.2240 | 0.0972 |
| platoon shrink60 | 0.2392 | 0.1591 | 0.2245 | 0.0974 |
| platoon120 binom .25 | 0.2388 | 0.1589 | 0.2240 | 0.0972 |
| platoon120 binom .375 | 0.2388 | 0.1589 | 0.2240 | 0.0972 |
| platoon120 binom .5 | 0.2388 | 0.1589 | 0.2240 | 0.0972 |
| platoon120 binom 1.0 | 0.2395 | 0.1590 | 0.2240 | 0.0972 |
| platoon120 tbCompound | 0.2390 | 0.1590 | 0.2187 | 0.0972 |
| DEFAULT: binom .375 tbC | 0.2388 | 0.1589 | 0.2187 | 0.0972 |

## Prop calibration (pure Poisson baseline)

Variant: **base (no platoon)** (prop Brier 0.1797)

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

## Prop calibration (best count model: binomialWeight 0.375, tbCompound true)

Variant: **DEFAULT: binom .375 tbC** (prop Brier 0.1784)

| Forecast bin | n | Avg forecast | Observed | Gap |
| --- | --- | --- | --- | --- |
| 0%–10% | 33322 | 7.6% | 7.8% | 0.2% |
| 10%–20% | 72005 | 14.6% | 14.4% | 0.2% |
| 20%–30% | 59870 | 24.7% | 24.4% | 0.4% |
| 30%–40% | 45890 | 34.8% | 35.2% | 0.3% |
| 40%–50% | 17467 | 44.3% | 43.2% | 1.1% |
| 50%–60% | 34532 | 55.8% | 55.5% | 0.2% |
| 60%–70% | 30081 | 63.6% | 64.3% | 0.6% |
| 70%–80% | 677 | 71.5% | 69.0% | 2.5% |

