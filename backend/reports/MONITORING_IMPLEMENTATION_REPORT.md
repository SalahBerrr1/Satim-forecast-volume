# Phase 2 Report — Model Monitoring, Drift Detection & Controlled Retraining

**Date:** 2026-12-11  
**Workspace:** `C:\Users\PMS\Downloads\DevFest26\backend`  
**Pre-Phase-2 Backup:** `diagnostics/backups/phase2_pre_monitoring_20261211_080324/`  
**Protected Production Baseline:** `final_forecaster_bundle.joblib`, `submission_nov_2026.csv`, all 7 raw CSVs, and `C:\Users\PMS\Desktop\Dev_Fest26` remain **100% unmodified** (SHA-256 verified).

---

## 1. Data Availability & Honest Operational Scope

1. **Connected Data Sources:**
   - Static historical training dataset: `backend/data/raw/transactions_hourly_train.csv` (`772,826` rows, `2025-01-01T00:00:00+01:00` through `2026-10-31T23:00:00+01:00`, `2,501` missing `tx_count`).
   - Precomputed forecast artifact: `backend/artifacts/outputs/submission_nov_2026.csv` (`18,000` rows, `2026-11-01`–`2026-11-30`).
   - **Live continuous feed status:** **None exists** in this workspace (`live_production_feed_connected = false`, `data_feed_status = "offline_csv_adapter_only"`).
2. **Operational vs. Demonstration Capabilities:**
   - **Genuinely Operational (Ready for Live Ingestion):**
     - Persistent SQLite database (`backend/artifacts/monitoring/monitoring.db`) with `forecast_records`, `actual_records`, `evaluation_runs`, `drift_reports`, `alerts`, `model_registry`, `retraining_requests`, and `audit_trail`.
     - Plug-in `ActualsFeedAdapter` / `CsvActualsAdapter` and `POST /monitoring/actuals/ingest` + `POST /monitoring/forecasts/ingest` enforcing `created_at < target_timestamp`, duplicate prevention, missing telemetry preservation, and delayed `available_at` cutoffs.
     - Horizon-, bank-, channel-, model-version-, and period-specific WAPE, MAE, RMSE, Bias, and documented zero-safe sMAPE (`200*|yp-yt|/(|yp|+|yt|)` with `0/0=0.0` plus separate `active_smape_pct`), plus secondary target evaluation (`approved_count`, `declined_count`, `amount_dzd`) strictly when compatible actuals exist.
     - PSI + two-sample KS input-feature drift, active-hour actual-volume drift (excluding scheduled `GUICHET` closed zeros), performance degradation vs baseline WAPE/MAE, explicit `DataQuality` separation (`missing_rate`, negatives, duplicate keys), and minimum-sample guards (`min_feature_samples=168`, `min_volume_samples=168`, `min_perf_samples=48`).
     - Isolated challenger pipeline (`artifacts/challengers/<version_id>/`), leakage gates, chronological walk-forward validation, 6 hard promotion gates, human approval/rejection endpoints, and SHA-256 verified rollback to `v1.0.0-champion`.
   - **Demonstration-Only Artifacts (Explicitly Separated):**
     - Clearly labeled `synthetic_demo` generator & seeded demo files (`artifacts/monitoring/synthetic_demo_forecasts.csv`, `artifacts/monitoring/synthetic_demo_actuals.csv`, `is_synthetic=1`, WAPE `13.7231%` over `4,200` demo rows with `27` missing rows and injected late drift). Strictly isolated by `data_scope="synthetic_demo"` and **never** mixed with `real` evaluations or retraining data counts.

---

## 2. Implemented Architecture & Created/Modified Files

| Component | Path | Key Symbols / Responsibility |
|---|---|---|
| Monitoring Store & Init | `backend/src/monitoring/schema.py`, `init_storage.py` | SQLite 8-table schema, `MonitoringStore`, `MonitoringPaths`, CLI initializer |
| Forecast & Actual Ingestion | `backend/src/monitoring/ingestion.py` | `ActualsFeedAdapter`, `CsvActualsAdapter`, `ingest_forecasts_dataframe`, `ingest_submission_forecasts`, `ingest_actuals_dataframe` |
| Metrics & Evaluation | `backend/src/monitoring/metrics.py` | `compute_monitoring_metrics`, `load_matched_forecast_actuals`, `evaluate_forecasts_vs_actuals`, `SMAPE_ZERO_HANDLING_DOC` |
| Synthetic Demo Data | `backend/src/monitoring/synthetic_demo.py` | `generate_synthetic_demo_dataset` (`is_synthetic=True`, strictly isolated) |
| Drift & Quality Detection | `backend/src/drift/detector.py` | `DriftConfig`, `compute_psi`, `compute_ks_test`, `assess_data_quality`, `run_drift_detection`, `list_alerts` |
| Model Registry & Rollback | `backend/src/model_registry/registry.py` | `ensure_champion_seeded`, `register_model_version`, `promote_to_champion`, `rollback_to_version`, `sha256_file` |
| Controlled Retraining | `backend/src/retraining/workflow.py` | `RetrainingPolicy`, `evaluate_retraining_recommendation`, `create_retraining_request`, `run_isolated_challenger_pipeline`, `approve_challenger`, `reject_challenger`, `rollback_champion` |
| FastAPI Router & Wiring | `backend/app/monitoring_routes.py`, `backend/app/main.py` | `/monitoring/*` router mounted without altering `/predict` contract |
| Configuration & Docs | `backend/configs/default_config.yaml`, `backend/README.md` | Documented `monitoring`/`drift`/`retraining` config blocks & API contract docs |
| Automated Tests | `backend/tests/test_monitoring_and_retraining.py` | Timestamp matching, delays, duplicates, missingness, zero actuals, drift/data-quality separation, retraining gates, approval, rollback & API compatibility |

---

## 3. How to Operate Every Workflow

1. **Initialize Storage & Seed Protected Champion:**
   ```powershell
   # From C:\Users\PMS\Downloads\DevFest26\backend
   ..\.venv\Scripts\python.exe -m src.monitoring.init_storage --with-synthetic-demo
   ```
2. **Trigger Monitoring (Ingest Actuals + Evaluate + Check Drift):**
   - `POST /monitoring/actuals/ingest` with `{"is_synthetic": false, "csv_path": "..."}` or inline `rows`.
   - `POST /monitoring/evaluate` with `{"model_version": "v1.0.0-champion", "data_scope": "real", "run_drift": true}`.
3. **Request Retraining (Data-Gated):**
   - Check recommendation: `GET /monitoring/retraining/recommendation`.
   - Create request: `POST /monitoring/retraining/request` with `{"triggered_by": "ml_engineer", "reason": "...", "execute_training": true}`. Blocked automatically as `blocked_insufficient_data` if new real valid rows `< min_new_valid_rows`.
4. **Approve / Reject a Challenger:**
   - Review 6 gates: `GET /monitoring/challengers/{version_id}/evaluation`.
   - Human approval: `POST /monitoring/registry/{version_id}/approve` with `{"approved_by": "...", "reason": "..."}` (blocked unless all 6 gates passed).
5. **Rollback Champion:**
   - `POST /monitoring/registry/rollback` with `{"target_version_id": "v1.0.0-champion", "actor": "...", "reason": "..."}` (verifies SHA-256 and updates `active_champion.json`).

---

## 4. Verification Results & Protected Artifact SHA-256 Integrity

### 4.1 Complete Backend Test Suite (After Final Code Edit)
Command:
```powershell
.\.venv\Scripts\python.exe -m pytest backend\tests\test_api.py backend\tests\test_promoted_improvements.py backend\tests\test_monitoring_and_retraining.py -v
```
Result: **`46 passed, 0 failed, 0 skipped`** (`581.95s` / `9m41s`):
- `backend/tests/test_api.py`: **36 passed**
- `backend/tests/test_promoted_improvements.py`: **5 passed**
- `backend/tests/test_monitoring_and_retraining.py`: **5 passed**

### 4.2 Live FastAPI Verification (`uvicorn app.main:app --port 8003`)
- `GET /docs` → `200`
- `GET /predict?bank_id=BNK_01&channel=MOBILE` → `200`, `X-Forecast-Mode: real`
- `GET /monitoring/summary` → `200` (`feed=offline_csv_adapter_only`, `champion=v1.0.0-champion`)
- `GET /monitoring/performance?data_scope=synthetic_demo` → `200` (`1` seeded demo run)
- `GET /monitoring/registry` → `200`
- `GET /monitoring/retraining/recommendation` → `200`

### 4.3 Protected Production Artifact SHA-256 Verification
Verified byte-for-byte identical against `C:\Users\PMS\Desktop\Dev_Fest26\ML\...`:

| Protected File | Match Original | SHA-256 |
|---|---|---|
| `backend/artifacts/models/final_forecaster_bundle.joblib` | True | `2cf96329bafa6524ab712788c76003a07b5d0151af140d82c4f1b2b7ad600193` |
| `backend/artifacts/outputs/submission_nov_2026.csv` | True | `213c69a1d4fb02d85a77268f4b33e56525c4cb2b49c7e5ded260fd6e775db4ed` |
| `backend/data/raw/banks.csv` | True | `26c2995efd3eab47b4fb9275ec9744600e2a54791c3896803cf61195f43e975e` |
| `backend/data/raw/calendar_events.csv` | True | `61f600f34df2676b81c5ade3d5cccc3786b13c4c95f5f90b43c255b294a24e0b` |
| `backend/data/raw/declared_events.csv` | True | `2a4d3525d26fd8e89b394e9edcd4f12fbfab2f88f9d2accc9ae38ae659364361` |
| `backend/data/raw/event_audit_log.csv` | True | `3ca7f86f313bc469144260c3707e6a03a49431ab909c69a5996caa1f1722dc27` |
| `backend/data/raw/peak_labels_train.csv` | True | `86d41c382e33606702f528958d37bb43681c8a024e456edfca72c63fc1d50aed` |
| `backend/data/raw/transactions_hourly_train.csv` | True | `a2aadce774ca69562f49ce14c8572585bfc3b06ad8ca917f4c34521b41bbc822` |
| `backend/data/raw/users.csv` | True | `f9aba984e8408765eee5ce68fce3b45574f85b9aa9412c672c7515215a7abbf8` |
