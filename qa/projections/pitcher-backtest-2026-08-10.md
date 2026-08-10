# MLB Pitcher Projection Backtest

- Date: 2026-08-10
- Walk-forward over 4787 announced starts; graded 3261
  (warm-up excluded 854, scratched probables 672).
- MAE in strikeouts. "Fan baseline" = the pitcher's own season-to-date average;
  the model must beat it out of sample to claim industry standard.

| Variant | K MAE | K RMSE | Fan MAE | League MAE | IP MAE | Prop Brier | Dispersion |
| --- | --- | --- | --- | --- | --- | --- | --- |
| rate*BF .97 shrink3 | 1.820 | 2.271 | 1.817 | 2.111 | 0.944 | 0.1834 | 1.22 |
| rate*BF .97 shrink1 | 1.808 | 2.264 | 1.817 | 2.111 | 0.937 | 0.1831 | 1.22 |
| rate*BF .97 s1 + opp dmp | 1.799 | 2.254 | 1.817 | 2.111 | 0.937 | 0.1821 | 1.22 |
| direct .97 shrink3 | 1.826 | 2.275 | 1.817 | 2.111 | 0.944 | 0.1840 | 1.22 |
| direct .98 shrink3 | 1.826 | 2.277 | 1.817 | 2.111 | 0.945 | 0.1842 | 1.22 |
| rate*BF .97 s3 + opp dmp | 1.811 | 2.261 | 1.817 | 2.111 | 0.944 | 0.1824 | 1.22 |
| direct .97 s3 + opp dmp | 1.816 | 2.266 | 1.817 | 2.111 | 0.944 | 0.1830 | 1.22 |

Mean actual K/start 4.95; mean projected 5.15.
Dispersion ratio is Var/Mean of actual strikeouts: 1.0 means the Poisson prop
assumption is sound; materially above 1 means over-dispersion (props would need
a negative binomial).

## Prop calibration (best variant by K MAE)

Variant: **rate*BF .97 s1 + opp dmp**

| Forecast bin | n | Avg forecast | Observed over-rate | Gap |
| --- | --- | --- | --- | --- |
| 0%–10% | 1498 | 6.3% | 5.4% | 0.9% |
| 10%–20% | 2476 | 15.1% | 14.1% | 1.0% |
| 20%–30% | 2258 | 25.0% | 23.5% | 1.5% |
| 30%–40% | 1969 | 34.9% | 33.0% | 1.9% |
| 40%–50% | 1918 | 44.9% | 43.7% | 1.2% |
| 50%–60% | 1750 | 55.1% | 53.3% | 1.8% |
| 60%–70% | 1763 | 64.9% | 63.1% | 1.8% |
| 70%–80% | 1557 | 74.9% | 74.1% | 0.8% |
| 80%–90% | 931 | 84.4% | 83.6% | 0.8% |
| 90%–100% | 185 | 92.3% | 91.4% | 1.0% |

