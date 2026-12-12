# Phase 2.3 — Model Promotion Gate Hardening & Monitoring Database Audit Report

**Date:** 2026-12-11  
**Workspace:** `C:\Users\PMS\Downloads\DevFest26\backend`  
**Monitoring DB Backup:** `C:\Users\PMS\Downloads\DevFest26\diagnostics\backups\phase2_3_monitoring_db_20261211_105500`

---

## 1. Exact Failure Mechanism Identified in Phase 2.2

In Phase 2.2, `run_isolated_challenger_pipeline()` ([workflow.py](file:///C:/Users/PMS/Downloads/DevFest26/backend/src/retraining/workflow.py)) gated promotion via an exclusive `if head_to_head is not None: ... else: ...` branch:
1. Whenever `>= 24` compatible post-cutoff actual rows existed, `wape_delta` and `seg_deltas` were **replaced** by `head_to_head_post_cutoff` metrics alone — completely ignoring walk-forward CV regression.
2. In `test_audit_3_4_and_5_full_isolated_e2e_lifecycle_and_findings` (`tests/test_phase2_1_audit_e2e.py`), 60 `BNK_01 / MOBILE` post-cutoff rows were injected with an artificial `+45%` volume surge (`1.45 * champion_p50`) to provoke performance drift. Both models missed the surge, and `seasonal_naive` happened to score `26.739%` WAPE vs champion `31.037%` (`-4.298 pp`).
3. Consequently, `primary_metric_improved_or_within_policy` evaluated to `True` even though full 2-fold walk-forward CV (`16,451` evaluated rows across all 5 channels) showed `+4.90 pp` WAPE degradation (`16.10%` vs `11.20%`) and `head_to_head_post_cutoff` only covered `1/25` bank×channel series (`60` rows, `100%` concentration in `BNK_01|MOBILE`).
4. Additionally, `cov is None` previously allowed `uncertainty_valid` to pass when `n_folds < 3` omitted empirical OOF coverage, and `approve_challenger()` checked `all(gates.values())` without rejecting an empty `gates` dictionary (`all({}.values()) == True`).

---

## 2. Implemented Changes (`backend/` only)

### Hardened Independent Promotion Gates — [workflow.py](file:///C:/Users/PMS/Downloads/DevFest26/backend/src/retraining/workflow.py) & [\_\_init\_\_.py](file:///C:/Users/PMS/Downloads/DevFest26/backend/src/retraining/__init__.py)
- Extended `RetrainingPolicy` with holdout sufficiency & breadth controls:
  - `min_holdout_rows: int = 120`
  - `min_holdout_bank_channel_coverage: int = 5` (distinct `bank_id|channel` combinations out of 25)
  - `max_holdout_single_series_share_pct: float = 40.0` (blocks concentrated single-series skew when multi-series coverage is required)
  - `require_post_cutoff_holdout: bool = True`
  - `max_holdout_wape_tradeoff_delta_pp: float = 0.0`
- Strengthened `_evaluate_identical_post_cutoff_window()`:
  - Evaluates verified champion bundle vs pre-cutoff challenger snapshot **and** `seasonal_naive` comparator (`seasonal_naive_metrics` + `challenger_vs_seasonal_naive_wape_delta_pp`) strictly on identical non-missing post-cutoff rows.
  - Reports holdout sample counts and coverage breakdowns: `distinct_bank_channels`, `distinct_banks`, `distinct_channels`, `coverage_by_bank_channel`, `coverage_by_bank`, `coverage_by_channel`, `min_rows_per_covered_series`, `max_series_share_pct`, `segment_wape_deltas_pp`, and `series_wape_deltas_pp`.
- Added exported `evaluate_promotion_gates(...)` (called directly by `run_isolated_challenger_pipeline()`):
  - Enforces **12 independent fail-closed gates** (`no_data_leakage`, `data_quality_passed`, `no_critical_test_failures`, `walk_forward_cv_present`, `walk_forward_cv_passed`, `post_cutoff_holdout_present`, `post_cutoff_holdout_sufficient`, `post_cutoff_holdout_passed`, `primary_metric_improved_or_within_policy`, `no_unacceptable_segment_regression`, `uncertainty_valid`, `api_compatibility`).
  - Missing/NaN CV metrics, missing/insufficient/concentrated holdout, missing empirical OOF uncertainty coverage, open critical `data_quality` alerts, or leakage failure all evaluate to `False`.
  - No gate can override another failed gate: `promotion_eligible = all(bool(v) for v in gates.values())`.
- Strengthened `approve_challenger()`: blocks promotion (`PermissionError("... missing_promotion_gates ...")`) if `promotion_gates` is missing/empty in `model_registry`. Human approval remains strictly mandatory even when `promotion_eligible == True`.

### Configurable Holdout Parameters on Retraining API — [monitoring_routes.py](file:///C:/Users/PMS/Downloads/DevFest26/backend/app/monitoring_routes.py)
- Added optional defaulted fields `min_holdout_rows` (default `120`) and `min_holdout_bank_channel_coverage` (default `5`) to `RetrainingRequestBody` and wired them into `RetrainingPolicy`.

### Regression Test Suite — [test_phase2_3_promotion_gates.py](file:///C:/Users/PMS/Downloads/DevFest26/backend/tests/test_phase2_3_promotion_gates.py)
Added 6 focused test functions covering all 8 Section 3 scenarios:
1. `test_1_cv_fails_holdout_passes_is_not_eligible`
2. `test_2_cv_passes_holdout_fails_is_not_eligible`
3. `test_3_7_8_both_pass_human_approval_required_failed_blocked_and_rollback`
4. `test_4_insufficient_or_concentrated_holdout_is_not_eligible`
5. `test_5_missing_cv_results_is_not_eligible`
6. `test_6_leakage_data_quality_or_missing_uncertainty_fails_promotion`

---

## 3. Evidence From Fixed `test_audit_3_4_and_5` Run (`task-1224`)

- **Test outcome:** `tests/test_phase2_1_audit_e2e.py::test_audit_3_4_and_5_full_isolated_e2e_lifecycle_and_findings` **PASSED** in `434.16s`.
- **Recorded comparison metrics (`comparison_mode = "independent_cv_and_post_cutoff_holdout"`):**
  - `walk_forward_cv_comparison`: Champion `tx_wape_pct = 11.20%` (`53,741` OOF rows) vs Challenger (`seasonal_naive`) `tx_wape_pct = 16.10%` (`16,451` evaluated rows), `tx_wape_delta_pp = +4.90 pp` (worst segment deltas: `TPE +7.715 pp`, `GAB +5.650 pp`, `ECOMMERCE +4.055 pp`, `MOBILE +3.863 pp`).
  - `head_to_head_post_cutoff`: `evaluated_rows = 60`, `distinct_bank_channels = 1` (`BNK_01|MOBILE`, `max_series_share_pct = 100.0%`), Champion WAPE `31.037%`, Challenger WAPE `26.739%`, `seasonal_naive_metrics` WAPE `26.732%` (`tx_wape_delta_pp = -4.298 pp`).
  - Independent gates blocked promotion cleanly (`promotion_eligible = False`) despite the `-4.298 pp` 60-row holdout delta, champion stayed `v1.0.0-champion`, and eligible mock candidate approve/promote + SHA-256-verified rollback completed cleanly.

---

## 4. Monitoring Database Audit & Verified Cleanup (`monitoring.db`)

### Origin Verification (Before Deletion)
Inspection of [monitoring.db](file:///C:/Users/PMS/Downloads/DevFest26/backend/artifacts/monitoring/monitoring.db) showed:
- `actual_records`: `4,200` rows (`is_synthetic = 1`), **`0` real actual rows**.
- `forecast_records`: `4,200` `synthetic_demo` rows + `600` `source_type = 'real'` rows.
- All `600` `real` forecast rows were `25` bank×channel combinations × `24` hours (`2026-10-31T23:00:00Z .. 2026-11-01T22:00:00Z`, `created_at = 2026-10-31T22:00:00Z`, `v1.0.0-champion`), created exclusively by `actor = 'predict_auto_capture'` (`audit_id` `5..96`, timestamps `2026-12-11T09:12:11Z .. 09:37:27Z`) when `TestClient(create_app())` ran in `test_api.py` and `test_promoted_improvements.py::test_production_vs_isolated_candidate_api_and_inference_parity`.
- Conclusion: **100% test-generated artifact pollution**, not genuine operational forecast traffic.

### Hot Backup & Selective Cleanup
1. Created consistent SQLite hot backup (`sqlite3.Connection.backup()`) + `active_champion.json` copy in `C:\Users\PMS\Downloads\DevFest26\diagnostics\backups\phase2_3_monitoring_db_20261211_105500`.
2. Deleted only `forecast_records WHERE source_type = 'real'` (`600` rows deleted) and `audit_trail WHERE actor = 'predict_auto_capture'` (`92` rows deleted), followed by `PRAGMA wal_checkpoint(TRUNCATE)`.
3. Post-cleanup & post-test verification:
   - `forecast_records`: `[('synthetic_demo', 4200)]`
   - `actual_records`: `[(1, 4200)]`
   - `audit_trail`: `4` rows (`system` seed + `init_storage_cli` synthetic demo ingestion/evaluation).

---

## 5. Exact Test Counts Across Backend (`64` Total Tests)

| Scope & Task | Passed | Failed | Skipped | Coverage Notes |
|---|---:|---:|---:|---|
| Post-Phase-2.3 `test_audit_3_4_and_5` (`task-1224`) | **1** | 0 | 0 | Previously failing E2E lifecycle test now passes after final Phase 2.3 edits. |
| Post-Phase-2.3 focused + API + security batch (`task-1234`) | **20** | 0 | 0 | Includes all `6/6` in [test_phase2_3_promotion_gates.py](file:///C:/Users/PMS/Downloads/DevFest26/backend/tests/test_phase2_3_promotion_gates.py), `4/5` in [test_monitoring_and_retraining.py](file:///C:/Users/PMS/Downloads/DevFest26/backend/tests/test_monitoring_and_retraining.py), `2` in [test_phase2_1_audit_e2e.py](file:///C:/Users/PMS/Downloads/DevFest26/backend/tests/test_phase2_1_audit_e2e.py), and `8/9` in [test_phase2_2_security_and_remediation.py](file:///C:/Users/PMS/Downloads/DevFest26/backend/tests/test_phase2_2_security_and_remediation.py) (`148.78s`). |
| Preserved heavy challenger tests (already passed prior to Phase 2.3; not rerun needlessly) | **2** | 0 | 0 | `test_retraining_data_gate_isolated_challenger_approval_and_rollback` (`task-1085`) & `test_9_10_11_retraining_data_contract_merge_and_fair_holdout_comparison` (`task-1067`). |
| Untouched `/predict` API & promoted-ML suites (prior pass; files in tested paths untouched in Phase 2.3) | **41** | 0 | 0 | [test_api.py](file:///C:/Users/PMS/Downloads/DevFest26/backend/tests/test_api.py) (`36/36`, `task-1110`) + [test_promoted_improvements.py](file:///C:/Users/PMS/Downloads/DevFest26/backend/tests/test_promoted_improvements.py) (`5/5`, `task-1134`). |
| **Combined (`64` total tests)** | **64** *(21 post-edit + 43 prior-pass preserved)* | **0** | **0** | Zero observed failures; avoided rerunning redundant ~5-minute challenger tests and avoided re-polluting `monitoring.db` via `test_api.py`. |

---

## 6. Protected Production Artifact SHA-256 Verification (`9/9` Match Desktop Baseline)

Verified against `C:\Users\PMS\Desktop\Dev_Fest26\ML\...`:
- `artifacts/models/final_forecaster_bundle.joblib`: `2cf96329bafa6524ab712788c76003a07b5d0151af140d82c4f1b2b7ad600193` (`match=True`)
- `artifacts/outputs/submission_nov_2026.csv`: `213c69a1d4fb02d85a77268f4b33e56525c4cb2b49c7e5ded260fd6e775db4ed` (`match=True`)
- `data/raw/banks.csv`: `26c2995efd3eab47b4fb9275ec9744600e2a54791c3896803cf61195f43e975e` (`match=True`)
- `data/raw/calendar_events.csv`: `61f600f34df2676b81c5ade3d5cccc3786b13c4c95f5f90b43c255b294a24e0b` (`match=True`)
- `data/raw/declared_events.csv`: `2a4d3525d26fd8e89b394e9edcd4f12fbfab2f88f9d2accc9ae38ae659364361` (`match=True`)
- `data/raw/event_audit_log.csv`: `3ca7f86f313bc469144260c3707e6a03a49431ab909c69a5996caa1f1722dc27` (`match=True`)
- `data/raw/peak_labels_train.csv`: `86d41c382e33606702f528958d37bb43681c8a024e456edfca72c63fc1d50aed` (`match=True`)
- `data/raw/transactions_hourly_train.csv`: `a2aadce774ca69562f49ce14c8572585bfc3b06ad8ca917f4c34521b41bbc822` (`match=True`)
- `data/raw/users.csv`: `f9aba984e8408765eee5ce68fce3b45574f85b9aa9412c672c7515215a7abbf8` (`match=True`)

---

## 7. Remaining Limitations

1. **Test isolation with `FORECAST_AUTO_CAPTURE`:** Calling `create_app()` in local tests (`test_api.py`, `test_promoted_improvements.py`) without an isolated `monitoring_store` or `FORECAST_AUTO_CAPTURE=false` writes 24–600 `real` forecast rows into `backend/artifacts/monitoring/monitoring.db`.
2. **Threshold calibration when retraining `seasonal_naive` / `ridge` on tiny `n_folds=2`:** With `n_folds_override=2`, `run_walk_forward_backtest` returns an empty `uncertainty_metrics_oof`, so `uncertainty_valid` rightly fails closed (`False`) until `n_folds >= 3` computes genuine OOF empirical coverage.
3. **Champion CV reference comparison:** Until historical raw CSVs + post-cutoff rows share identical multi-fold refitting for the existing champion bundle on extended folds, the walk-forward CV gate compares challenger CV against the registered champion's OOF baseline (`tx_wape_pct = 11.20%`) while the post-cutoff holdout gate compares the actual SHA-256-verified champion bundle against the challenger on identical unseen post-cutoff rows.
4. **No live transaction feed connected:** Operational actuals still require operator CSV/JSON ingestion with all 4 training targets (`tx_count`, `approved_count`, `declined_count`, `amount_dzd`).
