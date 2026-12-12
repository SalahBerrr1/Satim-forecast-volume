# 02 · Forecasting Model: +1 h, +24 h, +168 h

**SATIM Transaction Forecast · DevFest Algiers 2026 · Challenge 04**

This folder holds the hourly forecast of transaction volume for each bank × channel (25 series), at the three horizons the brief requires, with a calibrated uncertainty range, peak detection and saved production models. It builds on the decisions in [`01_data_quality`](../01_data_quality/). It has two executed notebooks:

- **Part 1** develops the model and the product outputs.
- **Part 2** is the final pipeline: it compares models, tries ensembles and tuning, scores the test set once, and saves the production models.
- **Part 3** improves peak detection (alert rules, a dedicated peak classifier, two alert levels) under the same rules.
- **Part 4** explains the saved production models and peak alerts using LightGBM `pred_contrib=True` (TreeSHAP), validates explanation trustworthiness, and exports global summaries for the web app.

---

## 1. Challenge requirements and where they are answered

| Requirement (challenge brief) | Where | Result in one line |
|---|---|---|
| Forecasts at **+1 h, +24 h, +7 days**, each with an uncertainty estimate | Part 1 §3–§5 · Part 2 §5, §7 | Test WAPE **8.36% / 9.85% / 9.91%**, with P10–P90 coverage of 80.0% / 83.7% / 83.2% (target 80%). |
| Own test protocol on a held-out split of the 2025-01-01 → 2026-10-31 history | Part 2 §1 | Train → 30 Jun 2026, validation Jul–Aug, **test Sep–Oct 2026, scored once**. |
| Compare a **simple baseline** with ML models and keep the best on a separate test set | Part 2 §2, §7 | The final model's error is **half** the seasonal naive's (17.76%) at every horizon. LightGBM was the best of 5 candidates. |
| Report forecast error, **peak detection** and **false-alarm rate** | Part 1 §5, §7 · Part 2 §7 · Part 3 | Peak precision 76% / 70% / 63%, false-alarm rate ≤ 0.6%. Part 3's peak classifier raises recall to 45% / 34% / 29% with a false-alarm rate under 1%. |
| Events change the forecast, and each status is handled correctly | Part 1 §2, §8, §11 | A pending declaration changes nothing; an approved one raises the forecast by **+32.7%** and creates 9 alerts. |
| Check behaviour on labelled unusual periods | Part 1 §6, §7 | P90 catches 100% / 100% / 85% of the 13 labelled peak windows in the test period. |
| Say *"expected volume peak"* unless compared with `capacity_tx_per_hour` | Part 1 §10 | Alerts use that wording. A "capacity watch" appears only after the P90 is compared with bank capacity. |
| No leakage; reproducibility | Part 2 §1, §6, §8 | Automated leakage test passed at all horizons, shuffled-target check passed, models saved with a manifest. |
| Present known model limits | §8 below | — |

---

## 2. Folder contents

```
02_forecasting_model/
├── README.md                          ← this file
├── part1_model_development.ipynb      ← Part 1: features, training, calibration, test, peaks, explainability, 7-day forecast, alerts, what-if
├── part2_final_pipeline.ipynb         ← Part 2: split → candidate models → ensemble → tuning → test once → save
├── part3_peak_detection.ipynb         ← Part 3: alert thresholds, peak classifier, event weights, two alert levels
├── part4_explainability.ipynb         ← Part 4: global & local TreeSHAP explainability, peak-alert drivers, 5 trust checks
├── src/
│   ├── forecast_lib.py                ← features, as-of events, quantile models, CQR, metrics, peak rule (reusable by the backend)
│   └── explain_lib.py                 ← shared FEATURE_FACTOR_MAP and TreeSHAP grouping helpers (reused by live_api)
├── figures/part1_model_development/   ← 6 figures
├── figures/part2_final_pipeline/      ← 5 figures
├── figures/part3_peak_detection/      ← precision/recall trade-off
├── figures/part4_explainability/      ← 5 explainability figures (global factors, beeswarm, business effects, waterfalls, alerts)
├── outputs/part1_model_development/   ← test metrics, peaks, event effects, 7-day forecast and alerts for the dashboard
├── outputs/part2_final_pipeline/      ← candidates, decisions, leakage test, test results, train/validation/test gaps, segments
├── outputs/part3_peak_detection/      ← operating points, classifier, event weights, two-level alerts, test results, decisions
├── outputs/part4_explainability/      ← global factor shares, gain table, business effects, trust checks, global_explanations.json
├── models/                            ← Part 1 models (9 LightGBM files + model_meta.json)
└── models_final/                      ← production models (Part 2 forecasts + Part 3 peak classifier), refit to 31 Oct 2026, + manifest.json
```

## 3. How to run

```bash
pip install pandas numpy scipy lightgbm xgboost catboost optuna scikit-learn matplotlib jupyter
cd deliverables/02_forecasting_model
jupyter nbconvert --to notebook --execute --inplace part1_model_development.ipynb   # ~8 min
jupyter nbconvert --to notebook --execute --inplace part2_final_pipeline.ipynb      # ~20 min first run (fits cached in cache/)
jupyter nbconvert --to notebook --execute --inplace part3_peak_detection.ipynb      # ~17 min first run (needs Part 2's cache)
```

Inputs are the 7 CSV files in `../03_backend/data/raw/`. XGBoost and CatBoost use the GPU when one is available. LightGBM runs on the CPU, which was faster at this data size (21.9 s vs 44.0 s on the laptop's GPU).

---

## 4. Part 1 — Model development

**Method**

- **One direct model per horizon and quantile.** LightGBM on `log1p(volume)`, with H ∈ {1, 24, 168} and P10 / P50 / P90. The H-hour model only uses data at least H hours old, so the test reproduces real forecasting conditions.
- **51 features:**
  - recent level and lags (the last observed hour, the same hour 1–4 weeks earlier, 24 h and 168 h means, trend, a "surge in progress" ratio);
  - calendar (hour, weekday, Fri–Sat weekend, month, Ramadan day and hour);
  - **one feature per event category and declared type,** so each learns its own direction.
- **Event rules:**
  - status weights: confirmé 1, estimé 0.5, proposé 0;
  - only *approved* declarations count, and only for their own bank;
  - regional events are weighted × 0.3;
  - an event enters the features only once it was created or approved (as-of).
- **Uncertainty:** conformalized quantile regression (CQR), per channel, fitted on Jul–Aug 2026.
- **Peak rule:** an hour is flagged when it is ≥ 1.3 × the normal level of that hour and exceeds it by ≥ 10% of the series mean.

**Results on the test set (Sep–Oct 2026, 36,422 hours), seed 42:**

| Horizon | Seasonal naive | LightGBM without events | **LightGBM with events** | Skill vs naive | P10–P90 coverage |
|---|---:|---:|---:|---:|---:|
| +1 h | 17.8% | 8.9% | **8.6%** | **+52%** | 82.3% |
| +24 h | 17.8% | 11.4% | **9.8%** | **+45%** | 83.7% |
| +168 h | 17.8% | 12.1% | **10.1%** | **+43%** | 82.9% |

- **Event features help.** They lower WAPE by 1.5 points at +24 h and 2.0 points at +168 h.
- **Hourly peak detection on P50:** precision 75% / 70% / 66%, false-alarm rate ≤ 0.6%. For comparison, the baseline has 11% precision and a 2.5% false-alarm rate.
- **Labelled peak windows (13 in the test period):** P50 catches 92% / 69% / 62% of them; P90 ("possible peak") catches 100% / 100% / 85%.
- **Demo journey** (Part 1 §11): BNK_01 declares a high-impact campaign on MOBILE and ECOMMERCE for 3–4 Nov.

  | Declaration status | P50 volume in the window | Expected-peak hours | New alerts |
  |---|---:|---:|---:|
  | not declared | 81,392 | 0 | — |
  | **pending** | 81,392 (unchanged) | 0 | 0 |
  | **approved** | 107,979 (**+32.7%**) | 45 | 9 |

## 5. Part 2 — Final pipeline: compare, ensemble, optimise, test once, save

**Anti-overfitting design**

- **Three chronological splits**, never shuffled: train 29 Jan 2025 → 30 Jun 2026, validation Jul–Aug 2026, test Sep–Oct 2026.
- **Every choice is made on validation** and must hold in **both July and August** separately.
- **Tuning uses only training data:** fit before May 2026, score on May–Jun.
- **The test set is scored once,** at the end.

**Candidates on validation (Jul–Aug 2026), WAPE:**

| Model | +1 h | +24 h | +168 h |
|---|---:|---:|---:|
| Seasonal naive | 19.26% | 19.26% | 19.26% |
| 4-week profile | 17.08% | 17.08% | 17.08% |
| **LightGBM** | **8.67%** | **10.59%** | **10.69%** |
| XGBoost | 9.01% | 11.17% | 12.58% |
| CatBoost | 10.20% | 12.22% | 14.31% |

**Decisions**

| Step | Decision | Evidence |
|---|---|---|
| Ensemble of LightGBM + XGBoost + CatBoost (average, NNLS weights, ridge stacking) | ✘ not adopted | No combination beat LightGBM alone in both July and August. |
| Optuna tuning (20 trials) | ✘ not adopted | Better on the inner split (16.62% → 16.17%) but **worse on validation** at all horizons (e.g. +24 h 10.59% → 11.65%). The search overfitted its own split, and the July/August check caught it. |
| Seed bagging (3 seeds) | ✔ adopted at +1 h and +168 h | Validation 8.67% → 8.47% and 10.69% → 10.43%. At +24 h the gain was nil (10.59% → 10.58%), so it isn't used. |

**Test set (Sep–Oct 2026), scored once:**

| Horizon | Model | WAPE | MAE | P10–P90 coverage | Interval score | Peak precision | Peak recall | F1 |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| +1 h | seasonal naive | 17.76% | 189.3 | — | — | 11.5% | 7.4% | 9.0% |
| +1 h | model 02 | 8.60% | 91.7 | 82.3% | 0.383 | 74.8% | 38.9% | 51.2% |
| +1 h | **final pipeline** | **8.36%** | **89.1** | 80.0% | 0.383 | 76.0% | 38.7% | 51.3% |
| +24 h | model 02 = **final** | **9.85%** | 105.0 | 83.7% | 0.451 | 70.2% | 28.7% | 40.8% |
| +168 h | model 02 | 10.08% | 107.4 | 82.9% | 0.493 | 66.1% | 20.4% | 31.2% |
| +168 h | **final pipeline** | **9.91%** | **105.7** | 83.2% | 0.502 | 63.0% | 20.9% | 31.4% |

The final pipeline is model 02's LightGBM with seed bagging at +1 h and +168 h. It lowers the error by 0.24 and 0.17 points; +24 h is unchanged.

## 5b. Part 3 — Peak detection

**Rules**

- The definition of an *actual* peak is unchanged (observed ≥ 1.3 × normal and ≥ 10% of the series mean above it); only the forecast flag changes.
- Same splits as Part 2, with the test scored once.
- A change is adopted only if it raises validation F1 **for all 3 seeds**, holds in **both July and August**, and keeps the **false-alarm rate ≤ 2%**.

**Decisions on validation (Jul–Aug 2026)**

| Experiment | Decision | Validation evidence (mean over seeds) |
|---|---|---|
| Threshold tuning (P50 / P75 / P90 × ratio, or P50 × (1+δ)) | ✔ adopted, all horizons | F1 56.5% → 59.6% · 43.3% → 48.6% · 39.4% → 44.6% |
| **Peak classifier** (LightGBM binary; out-of-fold forecasts as inputs; threshold chosen on validation) | ✔ adopted, all horizons, **best detector** | F1 60.8% · 51.8% · 46.6%, beating the tuned rules by 1–5 points |
| Event-hour sample weights ×3 for P50 | ✘ rejected | WAPE gets worse at every horizon (+0.08 / +0.25 / +0.27 pts); F1 falls at +1 h and +24 h |
| Two alert levels ("expected volume peak" at precision ≥ 70%, "possible peak" at precision ≥ 40%) | ✔ +1 h and +24 h · ✘ +168 h | At +168 h the high-precision level 1 falls below the baseline F1 (38.3% vs 39.4%) |

**Test set (Sep–Oct 2026), scored once:** mean (min–max) over 3 seeds. "Level 2" is mostly the peak classifier at its validation threshold.

| Horizon | Detector | Precision | Recall | F1 | False-alarm rate | Labelled windows caught (13) |
|---|---|---:|---:|---:|---:|---:|
| +1 h | baseline (P50 ≥ 1.3 × normal) | 75.4% | 38.3% | 50.8% | 0.56% | 92.3% |
| +1 h | level 1 (high precision) | 72.2% | 42.8% | 53.8% | 0.74% | 92.3% |
| +1 h | **level 2 (high recall)** | 69.7% | **45.1%** | **54.7%** | 0.87% | 92.3% |
| +24 h | baseline | 71.2% | 27.9% | 40.1% | 0.50% | 69.2% |
| +24 h | level 1 | 69.8% | 27.5% | 39.4% | 0.53% | 61.5% |
| +24 h | **level 2** | 64.3% | **33.5%** | **44.1%** | 0.83% | 71.8% |
| +168 h | baseline | 62.8% | 20.8% | 31.2% | 0.56% | 53.8% |
| +168 h | level 1 | 62.6% | 18.9% | 28.7% | 0.51% | 48.7% |
| +168 h | **level 2** | 57.1% | **28.5%** | **37.8%** | 0.97% | 51.3% |

WAPE is unchanged by construction (8.49% / 9.92% / 10.07% for single-seed models), since only the alert flag changes.

**Reading the results honestly**

- **The high-recall detector, mostly the peak classifier, is confirmed by the test at every horizon.**
  - F1 improves by +3.9 / +4.0 / +6.6 points.
  - Recall improves by +6.8 / +5.6 / +7.7 points.
  - The false-alarm rate stays below 1%.
- **The high-precision level 1 is not confirmed.** It beats the baseline at +1 h only, and is slightly worse at +24 h and +168 h. Validation and test disagree there, so the simpler single-level design is kept.
- **Two-level thresholds were not written to the manifest,** because the pre-registered condition (two levels adopted at every horizon) was not met.

**In production: the peak classifier is the single alert flag ("expected volume peak").**

- `src/save_peak_classifier.py` re-fits the classifier exactly as validated. Its validation scores **match Part 3 at all 9 horizon × seed combinations** (e.g. +1 h, seed 42: F1 0.6115 in both).
- It then refits each seed on all observed hours up to 31 Oct 2026 (375,401 rows), with trees = validation early-stopping count × 1.1. It saves `models_final/peak_clf_h{1,24,168}_s{42,7,123}.txt`, and the reloaded models give identical predictions.
- `models_final/manifest.json` → `peak_alert` (one entry per horizon) holds:
  - the model files and the input features, including the three derived ones;
  - the per-series means;
  - the decision threshold on the mean of the 3 seed probabilities: **0.89 / 0.90 / 0.89**, the median of the per-seed validation thresholds;
  - validation and test scores, and the wording *"expected volume peak"*.

| Horizon | Validation (3-seed average at the threshold): precision / recall / F1 / false alarms | Test, Part 3 (classifier, mean of seeds): precision / recall / F1 / false alarms |
|---|---|---|
| +1 h | 69.8% / 54.0% / 60.9% / 1.73% | 69.7% / 45.1% / 54.7% / 0.87% |
| +24 h | 64.5% / 43.8% / 52.2% / 1.78% | 64.3% / 33.5% / 44.1% / 0.83% |
| +168 h | 63.5% / 37.1% / 46.8% / 1.58% | 57.1% / 28.5% / 37.8% / 0.97% |
- The peak trade-off figure is `figures/part3_peak_detection/f01_precision_recall_tradeoff.png`.

## 5c. Part 4 — Explainability

**Method**

- Exact **TreeSHAP** via LightGBM's built-in `pred_contrib=True` on the exact saved production models (`models_final/`) in `log1p(volume)` space, averaged across each horizon's seed bag (`+1h`: `[42, 7, 123]`, `+24h`: `[42]`, `+168h`: `[42, 7, 123]`).
- Features are grouped into 8 plain-language factors via the single shared `FEATURE_FACTOR_MAP` in `src/explain_lib.py` (reused identically by `03_backend/live_api/engine.py`). For peak alerts, the 3 derived features (`f_p50_over_normal`, `f_p90_over_normal`, `f_excess_share`) form a 9th factor: **Forecast vs normal level**.
- Global analysis covers the **Sep–Oct 2026 test window** using 6,000 stratified random rows (seed 42, by channel) plus all labelled peak windows and declared bank-event hours (`cache/xai_h*.npz`).

**Key findings & figures**

- **Global driver shares:** Across all horizons, **Recent volume trend** (4-week normal level, hourly lags, rolling means) accounts for the largest share (**94.4% at +1 h**, **94.1% at +24 h**, **91.6% at +168 h**), declining slightly at longer lead times as **Hour of day** (2.4% at +168 h), **Calendar & seasonality** (2.1%), and **Holiday or calendar event** (1.8%) gain weight.
- **Peak-alert classifier (+24 h):** **Forecast vs normal level** drives **68.4%** of alert explanations, followed by **Recent volume trend** (**14.2%**), **Hour of day** (**3.8%**), and **Approved bank event** (**3.6%**).
- **Measured business effects (+24 h model):**
  - *Payday & salary periods:* **+0.5%** overall (**+0.6%** on ATM/GAB) median adjustment over test hours (salary seasonality is largely shared with the 4-week `normal` baseline).
  - *Approved bank events (positive uplift):* **+18.3%** median across test event hours (**+18.8%** for high-impact events).
  - *Ramadan 2026 & national holidays:* **+23.4%** at night (21:00–01:00) vs **−9.9%** mid-day during Ramadan 2026; **−31.1%** on GUICHET vs **−5.9%** on Mobile/E-commerce on 2026 national holidays.

![Global factor importance by horizon](figures/part4_explainability/f01_global_factor_importance_by_horizon.png)
![Top-15 features beeswarm at +24h](figures/part4_explainability/f02_top15_beeswarm_h24.png)
![Business effect dependence](figures/part4_explainability/f03_business_effects.png)
![Peak-alert explainability](figures/part4_explainability/f05_peak_alert_explainability.png)

**Trust checks (`outputs/part4_explainability/trust_checks.csv`)**

| Check | Status | Measured result |
|---|---|---|
| Additivity | **PASS** | `max |error| = 9.41e-14` (`< 1e-6` across all horizons) |
| Same model as production | **PASS** | `max diff = 0.0000%` on 20 random test hours (`< 0.5%`) |
| Stability across seeds | **PASS** | `min Spearman rho = 0.9286` across seeds `[42, 7, 123]` at `+1h` & `+168h` (`>= 0.90`) |
| Sanity / perturbation | **PASS** | Zeroing `dec_*` drops `"Approved bank event"` `+0.184 → −0.005` (ref `−0.003`); log drop `−0.211` |
| Fidelity (feature ablation) | **PASS** | Masking top factor adds `+81.3 pp` WAPE vs `+4.7 pp` for control factor |

**Limitations**

- **Model association ≠ real-world causation.** TreeSHAP describes what the saved LightGBM trees use to form predictions, not proven causal effects.
- **Shared credit among correlated features.** Because `normal` and `lag_w1..w4` already reflect recurring monthly patterns, calendar flags like salary periods show smaller marginal attributions than their standalone raw uplift.

## 6. Overfitting checks

| Check | Result |
|---|---|
| **Leakage test** (delete all data and events after a cut-off, rebuild features, require identical features for every hour ≤ cut-off + H) | **PASS** at +1 h, +24 h and +168 h: 49 features checked, 0 changed. |
| **Shuffled-target check** (train on randomly permuted targets) | **PASS**: 90.2% WAPE, far worse than seasonal naive (19.3%), so the model cannot learn from noise. |
| **Train vs validation vs test WAPE** | +1 h: 7.5% / 8.5% / 8.4% · +24 h: 8.2% / 10.6% / 9.9% · +168 h: 7.3% / 10.4% / 9.9%. Validation → test differs by −0.1 to −0.7 points (test slightly *better*, not worse). The train → validation gap is the usual in-sample optimism of boosted trees. |
| **Learning curve** (+24 h) | Training stops when the validation loss stops improving (Part 2 figure `f04_learning_curve.png`). |
| **Segments (+24 h, test)** | Every bank (9.3–10.6%) and channel (9.2% GAB to 12.0% GUICHET) beats the naive baseline (15–22%). Event hours 10.0% vs normal hours 9.4%. |

**Verdict: no evidence of overfitting.** The test confirms the validation choices, and the gaps are small and in the expected direction.

## 7. Saved models

- **`models/`:** the 9 Part 1 models, unchanged.
- **`models_final/`:** 22 LightGBM forecast files plus 9 peak-classifier files (31 files, 174 MB), refit on all data through 31 Oct 2026. Tree counts come from validation early stopping, × 1.1 for the larger set. `manifest.json` lists the parameters, seed bag, feature columns, per-channel conformal offsets and test metrics needed to reproduce a forecast.

## 8. Known limits

- The data is synthetic, so accuracy and event effects describe the data generator, not the real market.
- Early stopping, model choices and conformal calibration all use the validation window, so validation scores are slightly optimistic. The one-time test is the honest number.
- **Large event spikes are under-predicted by P50** (peak recall 21–39%). Use the P90 "possible peak" flag for high-impact events.
- **Rare event types are learnt poorly.** Only 5 maintenances were declared, and the model estimates ×1.05 for the one in the test window, while the data analysis measured ×0.35. Downward events should go through a rule or human review until more history exists.
- GUICHET intervals are conservative (94–97% coverage in Part 1) because many hours are exactly 0.
- Peak metrics rest on 13 labelled windows in the test period, so read the rates with their counts.
