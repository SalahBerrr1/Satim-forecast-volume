# Phase 2.1 — Independent End-to-End Acceptance & Security Audit

**Audit Date:** 2026-12-11  
**Target System:** `C:\Users\PMS\Downloads\DevFest26\backend`  
**Audit Nature:** Read-only independent verification & isolated testing (no production files altered; no development started).

---

## 1. Acceptance Scorecard Summary

| Audit Area | Requirement / Check | Verdict | Summary |
|---|---|---|---|
| **1. Forecast Capture** | Automatic persistence from `GET /predict` | **NOT IMPLEMENTED** | `/predict` serves `PredictResponse` cleanly (`main.py:729-738`) without calling `ingest_forecasts_dataframe`; live `ForecastService` also ignores `active_champion.json`. |
| **1. Forecast Capture** | Explicit ingestion validation (`created_at < target_timestamp`, horizon, model version, dedup) | **PASS** | Enforced in `ingestion.py:67-194` with SQLite `UNIQUE` constraint and `horizon_hours >= 1`. |
| **2. Actual Ingestion** | Inline ingestion (delays, duplicates, `NaN` missingness, zeros, mixed TZ normalization, isolation) | **PASS** | Verified in `test_audit_2`: delayed `available_at` cutoffs, duplicate skips, `NaN` exclusion, `0/0=0` sMAPE, exact MAE (`20.0` early / `16.6667` late), strict `real` vs `synthetic_demo` partitioning. |
| **2. Actual Ingestion** | `CsvActualsAdapter` handling of mixed timestamp formats & missing validation | **FAIL** | `pd.to_datetime(raw["target_timestamp"], errors="coerce")` (`ingestion.py:37`) silently coerces mismatched offset rows (`+01:00` mixed with naive) to `NaT` and drops them (`len=1` instead of `2`). Premature `available_at < target_timestamp` is not rejected. |
| **3. Retraining Integrity** | Data gate, leakage checks, isolated artifacts, 6 promotion gates, approval & rollback | **PASS** | Verified in `test_audit_3_4_and_5`: blocks training when `new_valid_rows < min`, enforces leakage checks, blocks unsafe challenger promotion (`PermissionError`), writes strictly to `challengers/`, restores `v1.0.0-champion`. |
| **3. Retraining Integrity** | Merging newly ingested real `actual_records` into challenger training | **FAIL** | `count_new_real_valid_rows` queries SQLite `actual_records`, but `run_isolated_challenger_pipeline` (`workflow.py:247-248`) only loads static `transactions_hourly_train.csv` (`data_cutoff` stayed `2026-10-31T23:00:00+01:00`). |
| **3. Retraining Integrity** | Same-window champion vs challenger comparison on extended actuals | **FAIL (Partial)** | Compares challenger backtest WAPE against *stored* champion `validation_metrics_json` (`workflow.py:330-335`) instead of re-scoring champion on identical extended validation folds. |
| **4. Security & Reliability** | Auth/RBAC, path traversal, input validation, SQLite concurrency, artifact/pointer atomicity | **FAIL** | Zero auth on `/monitoring/*`, arbitrary host CSV read via `csv_path`, HTTP 200 acceptance of invalid `bank_id`/`tx_count=-50`, non-WAL SQLite TOCTOU promotion race, unsafe `joblib.load` deserialization without initial hash check, non-atomic `active_champion.json`. |
| **5. End-to-End Lifecycle** | Isolated E2E Steps 1–8 (`forecast -> persist -> actual -> eval -> drift -> rec -> gates -> approve -> rollback`) | **PASS** | Executed end-to-end in `tmp_path` (`test_audit_3_4_and_5`) with zero impact on production files. |
| **6. Artifact Protection** | Original Desktop project, model bundle, Nov submission, 7 raw CSVs unchanged | **PASS** | All `9/9` SHA-256 hashes match `C:\Users\PMS\Desktop\Dev_Fest26\ML\...` identically. |

---

## 2. Detailed Findings & Evidence

### 2.1 Forecast Capture Audit (`backend/app/main.py`, `backend/src/monitoring/ingestion.py`)
- **Finding (`NOT IMPLEMENTED` — Missing Auto-Capture on `/predict`):**
  - `backend/app/main.py:729-738` (`@application.get("/predict")`) calls `active_svc.predict(bank_id, channel)` and sets `X-Forecast-Mode`, then returns `PredictResponse` without touching `application.state.monitoring_store`.
  - Confirmed empirically by `test_audit_1_predict_does_not_autopublish_forecasts`: calling `GET /predict?bank_id=BNK_01&channel=MOBILE` returned `HTTP 200` (`X-Forecast-Mode: real`), while `SELECT COUNT(*) FROM forecast_records` remained `0`.
  - **Impact:** Production queries against `/predict` leave no monitoring trace unless `POST /monitoring/forecasts/ingest` or `ingest_submission_forecasts()` is called explicitly. Furthermore, `ForecastService.initialize()` (`main.py:476-508`) always reads `submission_nov_2026.csv` / `final_forecaster_bundle.joblib` rather than resolving `active_champion.json`, so promotions/rollbacks in `model_registry` do not switch live `/predict` serving weights automatically.
- **Finding (`PASS` — Validation Metadata & Timestamp Order):**
  - `ingest_forecasts_dataframe()` (`ingestion.py:67-194`) validates and records `created_at`, `origin_timestamp`, `target_timestamp`, `bank_id`, `channel`, computed `horizon_hours >= 1`, `model_version`, point & quantile predictions, rejects hindsight rows (`created_at >= target_timestamp`), and ignores duplicates via `INSERT OR IGNORE` on `UNIQUE(model_version, bank_id, channel, target_timestamp, source_type)`.

### 2.2 Actual Ingestion Audit (`backend/src/monitoring/ingestion.py`, `metrics.py`)
- **Confirmed Passing Capabilities (`test_audit_2`):**
  - Inline DataFrame / API ingestion (`_canonical_ts_str`, `ingestion.py:58-64`) normalizes naive and `+01:00` timestamps consistently into `Africa/Algiers`.
  - Duplicate `(bank_id, channel, target_timestamp, is_synthetic)` keys are blocked deterministically (`skipped_duplicate=1`).
  - Missing `tx_count=NaN` is preserved (`is_missing=1`), excluded from MAE/WAPE denominators, and reported as `n_missing_actuals=1`.
  - Delayed visibility (`available_at`) gating verified: at `as_of_time=06:00`, MAE over 2 visible hours (`520`, `480` vs `500`) = `20.0`; at `as_of_time=13:00` (after `available_at=12:00` hour with `510`), MAE updates to `16.6667`.
  - Synthetic isolation verified: ingesting `tx_count=99999.0` with `is_synthetic=True` on identical timestamps caused **0** distortion to `data_scope="real"` evaluation.
- **Confirmed Bug (`FAIL` — Mixed-Timezone CSV Silent Row Drop):**
  - In `CsvActualsAdapter.load_actuals()` (`ingestion.py:37-38`), `pd.to_datetime(raw["target_timestamp"], errors="coerce")` infers a single datetime format from row 0. When a CSV mixes naive (`2026-12-05T01:00:00`) and offset (`2026-12-05T03:00:00+01:00`) timestamps, pandas coerces offset rows to `NaT` and `dropna(...)` silently drops them (`assert len(mixed_loaded) == 1` instead of `2` in `test_audit_2`).
  - Additionally, `ingest_actuals_dataframe()` (`ingestion.py:248-255`) does not validate `available_at >= target_timestamp`.

### 2.3 Retraining Integrity Audit (`backend/src/retraining/workflow.py`)
- **Confirmed Passing Controls (`test_audit_3_4_and_5`):**
  - Data sufficiency gate blocks training (`blocked_insufficient_data`) when `new_real_valid_rows < min_new_valid_rows`; synthetic rows (`is_synthetic=1`) are strictly excluded (`workflow.py:42-56`).
  - `run_leakage_checks()` and `enforce_as_of_time=True, include_pending=False` run cleanly before challenger training.
  - Worse challenger (`seasonal_naive`, `ridge`) trained under `tmp_path/challengers/v_audit_challenger/` had `primary_metric_improved_or_within_policy == False`, `promotion_eligible == False`, `approve_challenger` raised `PermissionError`, and active champion remained `v1.0.0-champion`.
  - Eligible test candidate passed human `approve_challenger` promotion, followed by verified SHA-256 `rollback_to_version` back to `v1.0.0-champion` while `final_forecaster_bundle.joblib` SHA-256 stayed identical.
- **Critical Functional Gap (`FAIL` — New Real Actuals Not Merged Into Training Data):**
  - `run_isolated_challenger_pipeline()` (`workflow.py:247-248`) calls `raw = load_raw_datasets(src_paths)` and `clean_train, _ = preprocess_transactions(raw, cfg)`, reading only static `backend/data/raw/transactions_hourly_train.csv`.
  - Even though `test_audit_3_4_and_5` ingested 60 real post-cutoff observations (`2026-11-01..2026-11-03`) into `actual_records` and passed `create_retraining_request`, the challenger reported `"data_cutoff": "2026-10-31T23:00:00+01:00"`, proving those newly ingested observations were **never merged into `clean_train`**.
- **Secondary Comparison Gap (`FAIL` — Stored Champion Comparison):**
  - `workflow.py:330-344` compares challenger OOF WAPE against the static `champion["validation_metrics"]` stored in `model_registry`, rather than re-scoring the champion artifact on the exact same newly extended walk-forward folds.

### 2.4 Security & Reliability Findings

Direct empirical probes (`task-827`) and code inspection identified the following vulnerabilities (system is **NOT production-ready for untrusted multi-user networks** until remediated):

| Severity | Finding | Evidence / Location | Risk / Impact |
|---|---|---|---|
| **CRITICAL** | **Unauthenticated State-Mutating Endpoints** | `monitoring_routes.py:166-411`; probe returned `HTTP 200` on `POST /monitoring/registry/rollback` with `actor="spoofed_admin"` and zero credentials | Any HTTP client can trigger synchronous retraining DoS, corrupt `monitoring.db`, approve/reject models, roll back champions, and forge `audit_trail` actors. |
| **CRITICAL** | **Arbitrary Local File Read / Path Traversal (`csv_path`)** | `monitoring_routes.py:185-190`, `ingestion.py:24-55`; probe ingested `Temp/outside_backend.csv` outside `backend/` with `HTTP 200` | Unconfined `CsvActualsAdapter(body.csv_path)` reads any readable filesystem path; parse errors / missing paths expose filesystem structure. |
| **HIGH** | **Unsafe `joblib`/`pickle` Deserialization & Weak Initial Integrity** | `main.py:216`, `registry.py:274,331`, `monitoring_routes.py:367` | `joblib.load` executes arbitrary pickle opcodes; initial `ForecastService.initialize()` loads bundle without SHA-256 verification against registry, and `version_id` is joined directly into filesystem paths. |
| **HIGH** | **CORS Allows Credentials + Cross-Origin POSTs Without CSRF** | `main.py:719-726` (`allow_credentials=True`, `allow_methods=["GET", "POST", "OPTIONS"]`) | Compromised localhost origin can issue authenticated cross-site `POST /monitoring/*` mutations without CSRF protection. |
| **MEDIUM** | **Permissive Input Validation on Monitoring Payloads** | `monitoring_routes.py:39-76`; probe accepted `bank_id="HACK_BANK"`, `channel="FAKE"`, `tx_count=-50.0` with `HTTP 200` | Invalid bank/channel strings and negative actual counts pollute `real` `actual_records`; unvalidated `CsvActualsAdapter` missing columns raise `HTTP 500`. |
| **MEDIUM** | **SQLite Concurrency Race (`DELETE` mode, Non-Atomic Pointer)** | `schema.py:173-182`, `registry.py:261-366`; `PRAGMA journal_mode` = `delete`, no partial unique champion index | Multi-connection read-check-write TOCTOU allows two concurrent promotions to both set `status='champion'`; non-atomic `write_text` pointer update occurs after DB commit. |

---

## 3. Verification Results

- **Phase 2.1 Isolated Audit Suite (`task-841`):**  
  `.\.venv\Scripts\python.exe -m pytest backend\tests\test_phase2_1_audit_e2e.py -v` → **`3 passed, 0 failed`** (`382.90s`).
- **Pre-Audit Backend Suite (`task-781`, zero production code modified since):**  
  `.\.venv\Scripts\python.exe -m pytest backend\tests\test_api.py backend\tests\test_promoted_improvements.py backend\tests\test_monitoring_and_retraining.py -v` → **`46 passed, 0 failed`**.
- **Protected Artifact SHA-256 Verification (Verified After All Audit Runs):**  
  All 9 protected files matched `C:\Users\PMS\Desktop\Dev_Fest26\ML\...` byte-for-byte:
  - `final_forecaster_bundle.joblib`: `2cf96329bafa6524ab712788c76003a07b5d0151af140d82c4f1b2b7ad600193` (`match=True`)
  - `submission_nov_2026.csv`: `213c69a1d4fb02d85a77268f4b33e56525c4cb2b49c7e5ded260fd6e775db4ed` (`match=True`)
  - All 7 raw CSVs (`banks.csv`, `calendar_events.csv`, `declared_events.csv`, `event_audit_log.csv`, `peak_labels_train.csv`, `transactions_hourly_train.csv`, `users.csv`): `match=True`.

---

## 4. Exact Recommended Fixes, Ranked by Priority

1. **P0 — Add Authentication & Role-Based Authorization to `/monitoring/*`:** Require bearer token / signed API key with `operator` vs `ml_approver` roles on all `POST /monitoring/*` endpoints, derive `actor`/`approved_by` from verified token claims (not request JSON body), and enforce CSRF / stricter CORS separation from `/predict`.
2. **P0 — Confine `csv_path` & Sanitize `version_id` Paths:** Restrict `CsvActualsAdapter` in `POST /monitoring/actuals/ingest` to an allowlisted ingestion directory (`resolved.is_relative_to(allowed_dir)`) or require multipart file upload; validate `version_id` against `^[a-zA-Z0-9._-]+$`.
3. **P1 — Merge Verified `actual_records` Into Challenger Training + Re-Score Champion on Identical Folds:** Update `run_isolated_challenger_pipeline()` (`workflow.py:247`) to append valid post-cutoff `is_synthetic=0, is_missing=0` rows from `actual_records` (`available_at <= cutoff`) into `clean_train`, and re-evaluate the active champion artifact on the exact same extended walk-forward folds before checking promotion gates.
4. **P1 — Fix Mixed-Timezone Parsing in `CsvActualsAdapter`:** Use `pd.to_datetime(raw["target_timestamp"], format="ISO8601", errors="coerce")` with explicit UTC/Algiers localization (matching `_canonical_ts_str`) and raise HTTP `400` on invalid/unparseable timestamp rows rather than silently dropping them.
5. **P1 — SQLite Concurrency & Atomic Pointer / Registry Constraints:** Enable `PRAGMA journal_mode=WAL` + `PRAGMA busy_timeout=5000`, add `CREATE UNIQUE INDEX idx_single_champion ON model_registry(status) WHERE status='champion'`, wrap `promote_to_champion`/`rollback_to_version` in `BEGIN IMMEDIATE`, write `active_champion.json` via temp-file + `os.replace`, and wire optional auto-capture / active-champion loading in `ForecastService` cleanly.
6. **P2 — Strict Schema Input Validation:** Enforce `Literal[...]` / `VALID_BANKS` & `VALID_CHANNELS`, non-negative `tx_count >= 0`, `math.isfinite`, and `available_at >= target_timestamp` on monitoring ingestion DTOs (`ForecastItemIn`, `ActualItemIn`), returning HTTP `400`/`422` cleanly on bad schemas.
