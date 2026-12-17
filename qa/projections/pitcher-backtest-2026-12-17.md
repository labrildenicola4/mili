# MLB Pitcher Projection Backtest

- Date: 2026-12-17
- Walk-forward over 6193 announced starts; graded 4477
  (warm-up excluded 983, scratched probables 733).
- MAE in strikeouts. "Fan baseline" = the pitcher's own season-to-date average;
  the model must beat it out of sample to claim industry standard.

| Variant | K MAE | K RMSE | Fan MAE | League MAE | IP MAE | Prop Brier | Mean proj K | Dispersion |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| rate*BF .97 shrink3 | 1.827 | 2.265 | 1.823 | 2.133 | 0.965 | 0.1828 | 5.13 | 1.23 |
| rate*BF .97 shrink1 | 1.814 | 2.256 | 1.823 | 2.133 | 0.952 | 0.1823 | 5.03 | 1.23 |
| rate*BF .97 s1 + opp dmp | 1.803 | 2.245 | 1.823 | 2.133 | 0.952 | 0.1811 | 5.04 | 1.23 |
| direct .97 shrink3 | 1.833 | 2.269 | 1.823 | 2.133 | 0.965 | 0.1832 | 5.12 | 1.23 |
| direct .98 shrink3 | 1.833 | 2.271 | 1.823 | 2.133 | 0.966 | 0.1834 | 5.11 | 1.23 |
| rate*BF .97 s3 + opp dmp | 1.817 | 2.254 | 1.823 | 2.133 | 0.965 | 0.1815 | 5.13 | 1.23 |
| direct .97 s3 + opp dmp | 1.821 | 2.257 | 1.823 | 2.133 | 0.965 | 0.1820 | 5.12 | 1.23 |
| default + bias .5 | 1.797 | 2.241 | 1.823 | 2.133 | 0.952 | 0.1808 | 4.97 | 1.23 |
| DEFAULT: s1 + opp + bias 1 | 1.794 | 2.241 | 1.823 | 2.133 | 0.952 | 0.1810 | 4.90 | 1.23 |

Mean actual K/start 4.88 (compare each variant's mean projected K above).
Dispersion ratio is Var/Mean of actual strikeouts: 1.0 means the Poisson prop
assumption is sound; materially above 1 means over-dispersion (props would need
a negative binomial).

## Prop calibration (best variant by K MAE)

Variant: **DEFAULT: s1 + opp + bias 1**

| Forecast bin | n | Avg forecast | Observed over-rate | Gap |
| --- | --- | --- | --- | --- |
| 0%–10% | 2658 | 6.0% | 5.6% | 0.4% |
| 10%–20% | 3575 | 14.9% | 15.4% | 0.5% |
| 20%–30% | 3125 | 24.9% | 25.2% | 0.3% |
| 30%–40% | 2679 | 35.0% | 36.2% | 1.2% |
| 40%–50% | 2522 | 44.9% | 44.4% | 0.5% |
| 50%–60% | 2369 | 55.0% | 55.5% | 0.5% |
| 60%–70% | 2273 | 64.9% | 63.8% | 1.1% |
| 70%–80% | 1893 | 74.8% | 74.9% | 0.1% |
| 80%–90% | 1073 | 84.3% | 84.3% | 0.0% |
| 90%–100% | 218 | 92.3% | 92.2% | 0.1% |

## Out-of-sample holdout (starts from 2026-08-11)

The bias weight was chosen on starts before this date. Same walk-forward
(the tracker learns from every prior start); only the grading window differs.

| Variant | Window | Graded | K MAE | Fan MAE | Prop Brier | Mean proj K | Mean actual K |
| --- | --- | --- | --- | --- | --- | --- | --- |
| no bias correction | tuned-on | 3308 | 1.800 | 1.819 | 0.1820 | 5.07 | 4.94 |
| no bias correction | holdout | 1169 | 1.812 | 1.833 | 0.1783 | 4.97 | 4.71 |
| default + bias .5 | tuned-on | 3308 | 1.796 | 1.819 | 0.1819 | 5.01 | 4.94 |
| default + bias .5 | holdout | 1169 | 1.801 | 1.833 | 0.1778 | 4.85 | 4.71 |
| DEFAULT: s1 + opp + bias 1 | tuned-on | 3308 | 1.794 | 1.819 | 0.1820 | 4.96 | 4.94 |
| DEFAULT: s1 + opp + bias 1 | holdout | 1169 | 1.795 | 1.833 | 0.1779 | 4.74 | 4.71 |

