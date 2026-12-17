# MLB Pitcher Projection Backtest

- Date: 2026-12-17
- Walk-forward over 4787 announced starts; graded 3261
  (warm-up excluded 854, scratched probables 672).
- MAE in strikeouts. "Fan baseline" = the pitcher's own season-to-date average;
  the model must beat it out of sample to claim industry standard.

| Variant | K MAE | K RMSE | Fan MAE | League MAE | IP MAE | Prop Brier | Mean proj K | Dispersion |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| rate*BF .97 shrink3 | 1.820 | 2.271 | 1.817 | 2.111 | 0.944 | 0.1834 | 5.15 | 1.22 |
| rate*BF .97 shrink1 | 1.808 | 2.264 | 1.817 | 2.111 | 0.937 | 0.1831 | 5.06 | 1.22 |
| rate*BF .97 s1 + opp dmp | 1.799 | 2.254 | 1.817 | 2.111 | 0.937 | 0.1821 | 5.07 | 1.22 |
| direct .97 shrink3 | 1.826 | 2.275 | 1.817 | 2.111 | 0.944 | 0.1840 | 5.13 | 1.22 |
| direct .98 shrink3 | 1.826 | 2.277 | 1.817 | 2.111 | 0.945 | 0.1842 | 5.13 | 1.22 |
| rate*BF .97 s3 + opp dmp | 1.811 | 2.261 | 1.817 | 2.111 | 0.944 | 0.1824 | 5.16 | 1.22 |
| direct .97 s3 + opp dmp | 1.816 | 2.266 | 1.817 | 2.111 | 0.944 | 0.1830 | 5.15 | 1.22 |
| default + bias .5 | 1.795 | 2.252 | 1.817 | 2.111 | 0.937 | 0.1820 | 5.01 | 1.22 |
| default + bias 1.0 | 1.793 | 2.254 | 1.817 | 2.111 | 0.937 | 0.1821 | 4.96 | 1.22 |

Mean actual K/start 4.95 (compare each variant's mean projected K above).
Dispersion ratio is Var/Mean of actual strikeouts: 1.0 means the Poisson prop
assumption is sound; materially above 1 means over-dispersion (props would need
a negative binomial).

## Prop calibration (best variant by K MAE)

Variant: **default + bias 1.0**

| Forecast bin | n | Avg forecast | Observed over-rate | Gap |
| --- | --- | --- | --- | --- |
| 0%–10% | 1753 | 6.2% | 5.6% | 0.5% |
| 10%–20% | 2556 | 15.0% | 15.6% | 0.7% |
| 20%–30% | 2311 | 25.0% | 24.8% | 0.2% |
| 30%–40% | 1941 | 35.0% | 35.7% | 0.7% |
| 40%–50% | 1870 | 44.8% | 44.4% | 0.5% |
| 50%–60% | 1748 | 55.0% | 55.6% | 0.6% |
| 60%–70% | 1694 | 64.9% | 64.3% | 0.5% |
| 70%–80% | 1442 | 74.8% | 75.6% | 0.7% |
| 80%–90% | 827 | 84.3% | 84.3% | 0.0% |
| 90%–100% | 163 | 92.2% | 92.0% | 0.2% |

