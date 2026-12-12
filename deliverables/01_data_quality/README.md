# 01 · Data Quality and Exploratory Analysis

**SATIM Transaction Forecast · DevFest Algiers 2026 · Challenge 04**

This folder holds the team's quality control and exploratory analysis of the dataset, done **before any model is trained**, as the challenge brief requires. It has two executed notebooks:

- **Part 1** checks that the data can be trusted.
- **Part 2** measures what events actually do to volumes, and which features that justifies.

Every finding ends with the decision it implies for the model or the product.

---

## 1. Challenge requirements and where they are answered

| Requirement (challenge brief) | Where | Result in one line |
|---|---|---|
| *"Run your own quality control and exploratory analysis before training"* | Part 1 (whole notebook) | 25 logged checks: 10 PASS, 12 INFO, 3 WARN. The data is clean, and every WARN has a handling decision. |
| Timezone `Africa/Algiers`, fixed UTC+01:00, ISO 8601 timestamps | Part 1 §3 | No format errors, and a complete hourly grid for all 50 series. |
| Channels have launch dates, with **no volume before them** | Part 1 §6 | No row before launch (BNK_02 MOBILE launched 2025-05-15, BNK_05 ECOMMERCE 2025-09-01). |
| Each event status handled correctly (confirmé / estimé / proposé; approuvé / rejeté / en_attente) | Part 1 §9 · Part 2 §5 | Statuses match the audit log 1:1. Rejected or pending declarations still moved volume (×1.24), so a rejection must not hide the event from monitoring. |
| Traceability of event creations, changes and validations | Part 1 §9 · Part 2 §6 | The audit log is complete. It records 15 impact revisions and 10 date revisions. |
| Bank isolation (`organisation_uniquement`) | Part 1 §9 · Part 2 §5 | 8 organisation-only events, each validated by its own bank admin. A bank's declarations lift **only that bank** (×1.40 vs ×1.00 for the others). |
| Use the labels (`pic_événement`, `pic_inexpliqué`, `incident_baisse`, `maintenance`) to study unusual periods | Part 1 §11 · Part 2 §9 | Of 2,596 extreme hours, only 4 are explained by no label or event. Labels follow the measured strength of events. |
| Say *"expected volume peak"* unless compared with `capacity_tx_per_hour` | Part 1 §12 | Peak hourly volume reaches 94% / 93% / 89% of capacity for BNK_03 / BNK_01 / BNK_04. Capacity wording is used only after a comparison with capacity. |
| Features from hourly/daily volumes, day of week, seasonality, holidays and declared events | Part 2 §2–§11 | Every model feature is traced to a finding (`outputs/part2_event_impact/feature_catalogue.csv`). |
| Event handling (evaluation criterion 2): the effect of events | Part 2 §3–§8 | Effects range from ×0.35 (maintenance) to ×1.96 (online ticketing), and depend on bank, channel and transaction type. |
| Present known limits | §9 below | — |

---

## 2. Folder contents

```
01_data_quality/
├── README.md                                  ← this file
├── part1_data_quality_checks.ipynb            ← Part 1: quality checks and exploratory analysis (executed)
├── part2_event_impact_and_features.ipynb      ← Part 2: event impact, correlations, feature engineering (executed)
├── src/
│   └── event_lib.py                           ← functions used by Part 2 (counterfactual baseline, uplift, priors…)
├── figures/
│   ├── part1_quality_checks/                  ← 6 figures (f01–f06)
│   └── part2_event_impact/                    ← 19 figures (f01–f19)
└── outputs/
    ├── part1_quality_checks/                  ← data_quality_checks.csv (every check + decision), data_quality_summary.json
    └── part2_event_impact/                    ← 22 tables + eda_summary.json
```

## 3. How to run

```bash
pip install pandas numpy scipy statsmodels scikit-learn lightgbm matplotlib jupyter
cd deliverables/01_data_quality
jupyter nbconvert --to notebook --execute --inplace part1_data_quality_checks.ipynb        # ~2 min
jupyter nbconvert --to notebook --execute --inplace part2_event_impact_and_features.ipynb  # ~10 min (9 min is the feature ablation)
```

Inputs are read from `backend/data/raw/` (the 7 CSV files of `student_pack_devFest`). Part 2 also imports `forecast_lib.py` from `../02_forecasting_model`.

---

## 4. Part 1 — Quality checks: results

**Verdict: the dataset is clean.** It has:

- no conflicting duplicates;
- no timestamp-format errors;
- a complete hourly grid for all 50 series;
- no accounting violations;
- no rows before a channel's launch;
- an audit log that reconciles 1:1 with event statuses.

The points that need handling:

| # | Finding | Decision |
|---|---|---|
| 1 | 2,501 rows (0.32%) have no values. They form 114 short **telemetry outages** (≤ 5 h). 54% are bank-wide and the rest hit one channel; none falls inside a maintenance or incident label. | Mask these hours and never fill them with 0. Lag features must handle missing values. |
| 2 | `amount_dzd` counts **approved** transactions only. The 68 hours where every transaction was declined have amount 0. | Ticket size = amount / approved_count. |
| 3 | GUICHET volume is 0 in 78% of hours. Counters are closed Friday–Saturday and at night, and open 08–15h, or **09–14h during Ramadan**. All 60 weekday daytime closures are holidays or Ramadan days. | Use WAPE/MAE, not MAPE (MAPE divides by zero here). Add opening-hour, holiday and Ramadan × hour features. |
| 4 | Strong year-over-year growth in digital channels: MOBILE +50%, ECOMMERCE +43%, TPE +25%. GUICHET is down 11%. | The model needs a recent level and trend component, not seasonality only. |
| 5 | A Friday midday dip (prayer time) appears in every channel except GUICHET; evenings peak on Saturday. | Use weekday × hour interactions. |
| 6 | A first, rough measure suggests impact levels are ordered (*faible* ×1.03, *moyen* ×1.08, *élevé* ×1.30). **Part 2 corrects this:** with a proper counterfactual, the level is **not monotonic** (Finding 5 below). | Treat the level as a weak magnitude hint. Category and type carry the effect. |
| 7 | **Impact gives size, not direction.** Declared maintenance (*moyen*/*élevé*) shows ×0.35, and some *élevé* religious and sports events also show drops. | Give each event type its own learned direction. Never assume *élevé* means an increase. |
| 8 | 8 declared events are `organisation_uniquement` (one or more per bank), each validated by its own **bank** admin. | These are the bank-isolation test cases for the app. |
| 9 | Of 2,596 extreme hours, all but 4 are explained by a peak label or by a calendar or declared event. | Score peak detection against labels **and** events. |
| 10 | Only 16 labels fall in the test window (Sep–Oct 2026). | Report case counts with every peak metric. |
| 11 | Peak hourly volume reaches **94% / 93% / 89%** of `capacity_tx_per_hour` for BNK_03 / BNK_01 / BNK_04, against ≤ 50% for the others. | Capacity-risk alerts compare forecast P90 with capacity. Everywhere else, alerts say *"expected volume peak"*. |

---

## 5. Part 2 — Event impact and feature engineering: results

### 5.1 Method

**59% of series-hours are touched by at least one event** (salary cycles alone cover about a third of the time), so an average over "normal" hours is itself contaminated. Every effect is therefore measured against a **counterfactual baseline**:

- **Baseline:** the median of the same hour-of-week over the **10 weeks before and the 10 weeks after**, using only clean hours. A clean hour has no event listing that channel within ±24 h, no peak label and no outage; at least 3 clean values are required. The symmetric window cancels linear growth.
- **Validation of the baseline:** on clean hours it is unbiased (**Σy/Σb = 1.003**), with an hour-level WAPE of 9.1%. Where the window is one-sided (the first and last 10 weeks of data) the bias is 0.990, so Sep–Oct 2026 effects are overstated by about 1%.
- **Uplift:** Σ actual / Σ counterfactual over an event's window, per event × bank × channel.
- **Overlapping events** are separated with a **joint regression** of the hourly log-ratio on all event groups at once (standard errors clustered by bank-day).
- **Feature value** is measured with an **ablation**: 3 seeds, each compared with the model-02 features trained with the same seed.

### 5.2 What each event does

| Category / type | Effect (median, volume-weighted) | Own effect (joint regression) |
|---|---|---|
| billetterie en ligne (declared) | **×1.96** | ×2.01 |
| tranche AADL (declared) | ×1.84 | ×1.70 |
| campagne de souscription (declared) | ×1.71 | ×1.38 |
| rentrée scolaire | ×1.39 | ×1.23 |
| soldes et campagnes commerciales | ×1.36 | ×1.17 |
| promotion commerçant (declared) | ×1.29 | ×1.27 |
| Ramadan | ×1.25 | ×1.06 (hour-weighted, see Finding 14) |
| campagne de factures (declared) | ×1.24 | ×1.30 |
| salaires/pensions/prestations | ×1.17 | ×1.12 |
| jour férié national | ×0.98 | ×0.81 |
| fête religieuse | ×0.90 | ×0.89 |
| maintenance ou incident planifié (declared) | **×0.35** | ×0.27 |

- **Findings 3–4 · Effects differ by an order of magnitude and can go either way.** Events lift the channels they list (median ×1.19) and barely move the others (×1.07), so `channels_concerned` is reliable. Effects are also specific to the transaction type: bill campaigns lift PAIEMENT_FACTURE ×2.06 on MOBILE and ×1.93 on ECOMMERCE, while ACHAT stays at about ×1.14.
- **Finding 5 · The impact level is neither a direction nor monotonic.** Calendar events rated *faible* have a larger median |effect| (×1.20) than *moyen* ones (×1.10). The reason: minor religious holidays that list GUICHET close the counters (effect → ×0), and *élevé* maintenance windows are the largest drops of all.
- **Finding 6 · Regional events** lift banks inside the region (×1.17) far more than banks outside it (×1.02).
- **Finding 14 · Effects have dynamics.**
  - Anticipation appears before holidays: +4% the day before a national holiday, +15% before religious holidays.
  - Online ticketing spikes ×2.7 on day 1, then decays.
  - Religious holidays drop to ×0.53 on day 0, then rebound.
  - Ramadan reshapes the day: daytime falls slightly, the evening after iftar surges, and the daily peak moves from 19h to 21h on MOBILE.

### 5.3 Banks, declared events and users

- **Finding 7 · Banks react differently** to the same national events. Typical |effect| ranges from ×1.12 (BNK_05) to ×1.23 (BNK_03), and the difference is significant for salary cycles (Kruskal–Wallis p = 1e-9).
- **Finding 8 · Declarations are bank-specific.** They lift the declaring bank by ×1.40, while the other banks stay at ×1.00 on the same channels and dates. The two exceptions (subscription ×1.19, ticketing ×1.16) coincide with national calendar events.
- **Finding 9 · Declared levels are only partly reliable.** They match the measured level exactly in 37% of approved declarations and within one level in 92% (weighted κ = 0.31). **53% under-declare.** Rejected or pending declarations still moved volume (×1.24).
- **Finding 10 · Users differ in calibration.** Exact agreement ranges from 0% to 67% per user, and everyone declares about 7 days ahead. Bank admins mostly declare maintenance (57% of their declarations), so part of their gap comes from the event type, not the person.
- **Finding 11 · Governance.** Bank admins validated their own organisation-only declarations (8); the central admin validated the rest, with a median delay of 3.5 h. Of the 15 audited impact revisions, 8 moved toward the measured level and 5 moved away from it.

### 5.4 Overlapping events

- **Finding 12 · Overlaps are the rule.** 76% of declarations overlap at least one calendar event (61 pairs). 5 pairs are the same in nature (e.g. a bill campaign during a fiscal deadline), which is a double-counting risk.
- **Finding 13 · Overlapping effects multiply, with damping.** On 2,680 series-days with two or more events, multiplying the multipliers predicts best: RMSE 0.459, against 0.470 for adding percentages and 0.475 for keeping only the strongest event. The calendar × declared interaction is **×0.85** (p = 2e-5): when both are active, the combined effect is about 15% below the pure product.

### 5.5 Correlations and labels

- **Finding 15 · Labels follow measured strength.** Peak labels are carried by 32% of *faible* events and 75% of *élevé* events. An event-level uplift ≥ ×1.3 matches the labels with 64% precision and 44% recall, consistent with the model's ×1.3 peak rule.
- **Finding 16 · Co-movement comes from events.** Daily deviations co-move across channels (r = 0.57) and banks (r = 0.84). On event-free days they drop to 0.39 and 0.57.
- **Finding 17 · Declines are not a load signal.** Decline rates *fall* as load rises (ρ from −0.41 to +0.04), because quiet night hours decline more.

### 5.6 Feature engineering

- **The 24 h and 168 h cycles dominate.** Deviations from normal persist for hours, which justifies the short lags. History features are highly redundant (23 pairs with ρ > 0.95), which is harmless for tree models.
- **The six new event features did not improve the error** (empirical uplift prior, position in the event, post-event flag, number of active events, overlap flag). The mean paired Δ WAPE is +0.18 pts at +24 h (within seed noise) and +0.29 pts at +168 h (worse for all 3 seeds). Changing only the seed already moves WAPE by about 0.15 pts.
- **Decision:** keep model 02's feature set. *Note: this ablation was scored on the Sep–Oct 2026 test window. It only led to rejecting the new features, so nothing was tuned on the test set.*

---

## 6. Decisions handed over

| To | Decision | From |
|---|---|---|
| Model | Mask outages, never fill with 0; use WAPE/MAE, not MAPE | Part 1 #1, #3 |
| Model | Recent level/trend features, weekday × hour, Ramadan × hour, holiday and opening-hour features | Part 1 #3–#5, Finding 14 |
| Model | One feature per event category/type, so each learns its own direction; the impact level only as a magnitude hint | Part 1 #6–#7, Findings 3, 5 |
| Model | Declared events count **only for the declaring bank**; regional events matched to bank regions with damping | Findings 6, 8 |
| Product | The what-if uses `outputs/part2_event_impact/uplift_priors.csv` and **multiplies** overlapping effects (about 15% damping for calendar × declared); this replaces a fixed ×2.5 multiplier | Findings 3, 13 |
| Product | Alerts say *"expected volume peak"*; capacity wording only after comparing the P90 forecast with `capacity_tx_per_hour` | Part 1 #11 |
| Product | The validating admin sees the declarer's track record; a rejected event stays monitored; same-nature overlaps are flagged | Findings 9, 10, 12 |
| Product | Alerts name the transaction type that drives a peak | Finding 3 |

## 7. Evaluation protocol used downstream

- **Train:** 2025-01-29 → 2026-06-30. The first 4 weeks are a lag warm-up.
- **Calibration:** Jul–Aug 2026, for early stopping and conformal intervals.
- **Test:** Sep 1 – Oct 31 2026.
- **Horizons:** +1 h, +24 h, +168 h.
- **Baseline:** seasonal naive (same hour last week).
- **Metrics:** WAPE, MAE, P10–P90 coverage, pinball loss, peak precision / recall / false-alarm rate.

## 8. Reusable outputs

| File (in `outputs/part2_event_impact/`) | Use |
|---|---|
| `uplift_priors.csv` | Multipliers per category × channel, for the what-if and the backend |
| `event_impact_by_event.csv` · `event_impact_by_event_bank_channel.csv` | Measured effect of every event |
| `joint_regression_effects.csv` | Each category's own effect, with overlaps separated |
| `declared_events_measured.csv` · `user_profile.csv` | Declared vs measured, per declaration and per user |
| `event_overlaps.csv` · `combination_rules.csv` | All overlapping pairs, and the combination-rule test |
| `feature_catalogue.csv` · `ablation_new_features.csv` | Feature evidence |
| `findings.csv` · `eda_summary.json` | All findings and headline numbers |

Part 1's full check log is `outputs/part1_quality_checks/data_quality_checks.csv`.

## 9. Known limits

- The data is synthetic and for teaching purposes only. Measured effects describe the data generator, not the real Algerian market.
- Volumes have no regional breakdown, so regional events are matched to banks through `primary_regions` only.
- BNK_02 MOBILE and BNK_05 ECOMMERCE have less than 18 months of history.
- The counterfactual is itself an estimate (hour-level WAPE of about 9% on clean hours). Short single events are measured with wide uncertainty, so category medians and the joint regression are more reliable than individual events.
- Annual events (Ramadan, summer, school return) appear only twice in 22 months, so their effects are partly confounded with seasonality.
- Ticket sizes use `amount_dzd`, which counts approved transactions only (Part 1 #2).
- User calibration rests on 1–6 declarations per user: it is indicative, not a performance rating.
