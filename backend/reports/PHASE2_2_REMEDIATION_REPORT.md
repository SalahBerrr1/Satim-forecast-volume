# Phase 2.2 — Critical Remediation, Production Safety & Final Verification Report

**Date:** 2026-12-11  
**Workspace:** `C:\Users\PMS\Downloads\DevFest26\backend`  
**Backup Location:** `C:\Users\PMS\Downloads\DevFest26\diagnostics\backups\phase2_2_pre_remediation_20261211_090300`  
**Audit Reference:** [PHASE2_1_ACCEPTANCE_AUDIT.md](file:///C:/Users/PMS/Downloads/DevFest26/backend/reports/PHASE2_1_ACCEPTANCE_AUDIT.md)

---

## 1. Executive Summary & Audit Finding Remediation Scorecard

| Priority | Phase 2.1 Audit Finding | Status | Implementation & Verification Summary |
|---|---|---|---|
| **P0** | Unauthenticated state-mutating `/monitoring/*` endpoints & spoofable body actors | **FIXED** | Added constant-time Bearer/`X-API-Key` AuthN + RBAC (`viewer < operator < admin`) failing closed (`401`/`403`), removed `triggered_by`/`approved_by`/`actor` body identity trust, set CORS `allow_credentials=False`. Verified in `test_1_2` + live `uvicorn` probe (`UNAUTH=401`, `VIEWER=200`). |
| **P0** | Arbitrary host CSV read / path traversal via `csv_path` | **FIXED** | Added `resolve_confined_csv_path` restricting `csv_path` strictly to allowlisted `ingestion_dir` (`MONITORING_INGESTION_DIR` or `backend/data/ingestion/`), rejecting `..` traversal, out-of-root absolute paths, symlinks escaping root, non-`.csv` extensions (`400`/`403`). Verified in `test_3_4`. |
| **P1** | `CsvActualsAdapter` silent drop on mixed-timezone CSVs & missing `available_at` gate | **FIXED** | Added row-wise ISO-8601 UTC normalization (`parse_timestamp_to_utc`, localizing naive stamps in `Africa/Algiers`), preserving `original_timestamp`, reporting `accepted_rows` / `rejected_rows` / `duplicate_rows_collapsed` / `rejection_reasons`, and aborting API ingestion with `400` on malformed rows. Verified in `test_5` & `test_audit_2`. |
| **P1** | Retraining ignored newly ingested real actuals (`tx_count`-only vs full contract) | **FIXED** | Added `inspect_compatible_retraining_actuals` & `build_merged_retraining_frame`: merges real post-cutoff observations **only** when all 4 training targets (`tx_count`, `approved_count`, `declined_count`, `amount_dzd`) are present/non-negative/finite and satisfy `approved + declined ≈ tx_count` (never fabricates targets). Verified in `test_9_10_11` (`+50` rows merged, `actual_training_data_cutoff = 2026-11-04T02:00:00+01:00`). |
| **P1** | Fair champion vs challenger evaluation on identical window | **PARTIALLY FIXED (Policy Defect Discovered)** | Implemented `_evaluate_identical_post_cutoff_window` scoring the SHA-256-verified champion bundle against a pre-cutoff challenger snapshot on identical unseen post-cutoff rows (`test_9_10_11` passed). However, `test_audit_3_4_and_5` exposed a promotion-gate weakness: gating solely on a tiny 60-row surged holdout allowed `seasonal_naive` (`26.739%` WAPE) to pass over champion (`31.037%` WAPE) despite higher full-CV WAPE. |
| **P1** | SQLite concurrency race, multi-champion risk, non-atomic pointer & unchecked `joblib.load` | **FIXED** | Enabled `PRAGMA journal_mode=WAL`, `BEGIN IMMEDIATE` write transactions (`connect_immediate`), partial unique index `idx_single_active_champion`, atomic temp+`os.fsync`+`os.replace` pointer updates, `reconcile_registry_and_pointer`, and SHA-256 checksum verification **before** `joblib.load`. Verified in `test_12`, `test_13`, `test_14`. |
| **P2** | Permissive monitoring DTO validation (`bank_id`, `channel`, negative/NaN/Inf values) | **FIXED** | Enforced strict Pydantic validators (`VALID_BANKS`, `VALID_CHANNELS`, finite `>= 0`, `available_at >= target_timestamp`, `created_at < target_timestamp`) while preserving `is_missing` distinctly from `0.0`. Verified in `test_6_7`. |
| **P2** | `/predict` did not persist forecasts or resolve active champion | **FIXED** | Added non-blocking idempotent real forecast auto-capture (`FORECAST_AUTO_CAPTURE=true`, excluding `mock` fallback) and `ForecastService._resolve_verified_bundle_path` checking registry + pointer + SHA-256 before loading bundles. Verified in `test_15_16` & `test_audit_1`. |

---

## 2. Files Created & Modified

### Created
- [security.py](file:///C:/Users/PMS/Downloads/DevFest26/backend/app/security.py) — `SecurityConfig`, `AuthenticatedPrincipal`, `ROLE_LEVELS`, `SAFE_VERSION_ID_RE`, `require_role`, `resolve_confined_csv_path`, `validate_safe_version_id`.
- [test_phase2_2_security_and_remediation.py](file:///C:/Users/PMS/Downloads/DevFest26/backend/tests/test_phase2_2_security_and_remediation.py) — 9 test functions covering all 16 Section 9 security/remediation scenarios.
- `backend/data/ingestion/` — Default confined CSV ingestion directory.
- [PHASE2_2_REMEDIATION_REPORT.md](file:///C:/Users/PMS/Downloads/DevFest26/backend/reports/PHASE2_2_REMEDIATION_REPORT.md) — This remediation report.

### Modified
- [schema.py](file:///C:/Users/PMS/Downloads/DevFest26/backend/src/monitoring/schema.py) — Added `ingestion_dir` to `MonitoringPaths`, enabled `WAL` + `synchronous=NORMAL` + `busy_timeout=5000`, added `idx_single_active_champion` partial unique index, added `original_timestamp` column, added `connect_immediate(max_retries=5)` and `get_journal_mode()`.
- [ingestion.py](file:///C:/Users/PMS/Downloads/DevFest26/backend/src/monitoring/ingestion.py) & [\_\_init\_\_.py](file:///C:/Users/PMS/Downloads/DevFest26/backend/src/monitoring/__init__.py) — Mixed ISO-8601 UTC normalization (`parse_timestamp_to_utc`), `CsvActualsAdapter.load_actuals_with_report()` explicit rejection reporting, strict finite/`>= 0`/bank/channel/`available_at >= target_timestamp` validation.
- [metrics.py](file:///C:/Users/PMS/Downloads/DevFest26/backend/src/monitoring/metrics.py) & [detector.py](file:///C:/Users/PMS/Downloads/DevFest26/backend/src/drift/detector.py) — Normalized timestamp window filters to UTC; mapped `GUICHET` schedule checks cleanly from UTC to `Africa/Algiers`.
- [registry.py](file:///C:/Users/PMS/Downloads/DevFest26/backend/src/model_registry/registry.py) & [\_\_init\_\_.py](file:///C:/Users/PMS/Downloads/DevFest26/backend/src/model_registry/__init__.py) — `_atomic_write_pointer` (`os.replace`), `verify_artifact_checksum` before `joblib.load`, `verify_and_load_registered_bundle`, `reconcile_registry_and_pointer`, `BEGIN IMMEDIATE` mutations with concurrent-promotion check.
- [workflow.py](file:///C:/Users/PMS/Downloads/DevFest26/backend/src/retraining/workflow.py) & [\_\_init\_\_.py](file:///C:/Users/PMS/Downloads/DevFest26/backend/src/retraining/__init__.py) — `REQUIRED_TRAINING_CONTRACT`, `inspect_compatible_retraining_actuals`, `build_merged_retraining_frame`, `_evaluate_identical_post_cutoff_window`, `SAFE_VERSION_ID_RE` guard, `connect_immediate()` updates.
- [monitoring_routes.py](file:///C:/Users/PMS/Downloads/DevFest26/backend/app/monitoring_routes.py) — Mounted `require_role("viewer"|"operator"|"admin")` on all routes, removed body identity spoofing, confined `csv_path`, aborted on rejected CSV rows, added strict DTO validators.
- [main.py](file:///C:/Users/PMS/Downloads/DevFest26/backend/app/main.py) — Added `SecurityConfig` wiring, CORS `allow_credentials=False`, `ForecastService._resolve_verified_bundle_path`, `load_bundle_compat`, and non-blocking idempotent real forecast auto-capture (`FORECAST_AUTO_CAPTURE`).
- [README.md](file:///C:/Users/PMS/Downloads/DevFest26/backend/README.md) — Documented monitoring authentication env vars, roles, `MONITORING_INGESTION_DIR` confinement, `FORECAST_AUTO_CAPTURE`, and updated Bearer `curl` examples.
- [test_monitoring_and_retraining.py](file:///C:/Users/PMS/Downloads/DevFest26/backend/tests/test_monitoring_and_retraining.py) & [test_phase2_1_audit_e2e.py](file:///C:/Users/PMS/Downloads/DevFest26/backend/tests/test_phase2_1_audit_e2e.py) — Updated tests to reflect Phase 2.2 contracts (Bearer tokens, explicit rejection counts, compatible 4-target retraining schema, auto-capture, and mixed-TZ retention).

---

## 3. Security Design & Local Development Configuration

- **Authentication & Authorization (`backend/app/security.py`):**
  - Constant-time `hmac.compare_digest` verification via `Authorization: Bearer <token>` or `X-API-Key`.
  - **Fail-closed:** if no monitoring tokens are configured (`SecurityConfig.tokens` empty), every `/monitoring/*` endpoint returns HTTP `401`.
  - **RBAC roles:**
    - `viewer` (`1`): all read endpoints (`GET /monitoring/summary`, `/performance`, `/drift`, `/alerts`, `/retraining/recommendation`, `/retraining/status/{request_id}`, `/challengers/{version_id}/evaluation`, `/registry`).
    - `operator` (`2`): ingestion, evaluation, alert acknowledgment, and retraining request (`POST /monitoring/forecasts/ingest`, `/actuals/ingest`, `/evaluate`, `/alerts/{alert_id}/acknowledge`, `/retraining/request`).
    - `admin` (`3`): champion lifecycle (`POST /monitoring/registry/{version_id}/approve`, `/reject`, `/rollback`). Insufficient role returns HTTP `403`.
  - **Audit identity integrity:** `actor` / `approved_by` always come from `f"{principal.subject}:{principal.role}"` resolved by credentials, never request JSON.
  - **Token safety:** tokens are never logged or written to SQLite audit trails (`test_1_2` verified).
- **Environment variables:**
  - `MONITORING_VIEWER_TOKEN`, `MONITORING_OPERATOR_TOKEN`, `MONITORING_ADMIN_TOKEN`, or JSON `MONITORING_API_TOKENS`
  - `MONITORING_INGESTION_DIR` (defaults to `backend/data/ingestion/`)
  - `FORECAST_AUTO_CAPTURE` (`true` by default; `false` disables persistence without breaking `/predict`)

Live `uvicorn app.main:app` verification (`task-1080`, port `8011`, `MONITORING_VIEWER_TOKEN` set, `FORECAST_AUTO_CAPTURE=false`):
- `GET /predict?bank_id=BNK_01&channel=MOBILE` -> `HTTP 200`, `X-Forecast-Mode: real`
- `GET /monitoring/summary` (unauthenticated) -> `HTTP 401`
- `GET /monitoring/summary` (`Bearer <viewer>`) -> `HTTP 200`

---

## 4. Retraining Data Integration, Champion/Challenger Comparison & CSV Evidence

### Retraining Contract (`src/retraining/workflow.py`)
- New post-cutoff real observations in `actual_records` (`is_synthetic = 0`, `is_missing = 0`, `target_timestamp > champion_cutoff`, `available_at <= as_of_time`) are eligible **only** when all 4 raw training targets (`tx_count`, `approved_count`, `declined_count`, `amount_dzd`) are present, finite, non-negative, and reconcile `approved_count + declined_count ≈ tx_count`.
- **Evidence (`test_9_10_11`):**
  - 24 `tx_count`-only rows -> `count_new_real_valid_rows == 0`, `n_incompatible_new_rows == 24`, request status `"blocked_insufficient_data"` (no fabrication).
  - 50 compatible 4-target rows (`2026-11-02T00:00:00Z..+49h`) -> `merged_new_compatible_rows == 50`, merged training rows increased by `50` (`392,352 + 50 = 392,402`), `actual_training_data_cutoff` advanced from `2026-10-31T23:00:00+01:00` to `2026-11-04T02:00:00+01:00`.

### Fair Comparison & Discovered Limitation (`test_audit_3_4_and_5` Failure Analysis)
- When `>= 24` compatible post-cutoff rows exist, `_evaluate_identical_post_cutoff_window` scores the SHA-256-verified champion bundle against a pre-cutoff challenger snapshot over the exact same post-cutoff rows (`head_to_head_post_cutoff`).
- **Measured Failure in `test_audit_3_4_and_5` (`task-1158`, [comparison_report.json](file:///C:/Users/PMS/AppData/Local/Temp/pytest-of-TMS/pytest-27/test_audit_3_4_and_5_full_isol0/challengers/v_audit_challenger/comparison_report.json)):**
  - `test_audit_3_4_and_5` injected 60 `BNK_01 / MOBILE` post-cutoff rows with simulated `+45%` volume surge (`1.45 * champion_p50`) to provoke performance drift (`WAPE > 20%`).
  - Both champion and `seasonal_naive` missed the artificial surge on those 60 rows (`Champion WAPE = 31.037%` vs `Challenger (seasonal_naive) WAPE = 26.739%`, `tx_wape_delta_pp = -4.298 pp`).
  - Because `workflow.py:618-624` replaced the walk-forward CV metric gate with `head_to_head_post_cutoff` whenever `>= 24` post-cutoff rows exist, `primary_metric_improved_or_within_policy` evaluated to `True` and `promotion_eligible` returned `True`, failing `assert chal_rep["promotion_eligible"] is False` (`tests/test_phase2_1_audit_e2e.py:264`).
  - Per explicit directive (*"Do not modify production code just to make tests pass"*), this defect is preserved as observed and documented rather than masked.

### Mixed-Timezone CSV Ingestion (`test_5`, `test_audit_2`)
- Mixed CSV (`2026-12-05T01:00:00`, `2026-12-05T03:00:00+01:00`, `2026-12-05T04:00:00Z`, `2026-12-05T00:00:00Z`) collapsed duplicate UTC instant (`1` duplicate collapsed), retained all `3` unique rows normalized to `2026-12-05T00:00:00Z`, `02:00:00Z`, `04:00:00Z` with `original_timestamp` preserved and `rejected_rows = 0`.
- CSV containing `"not-a-timestamp"` failed API ingestion cleanly with `HTTP 400` and `csv_load_report.rejected_rows = 1`.

---

## 5. SQLite Concurrency, Recovery & Forecast Auto-Capture Behavior

- On-disk storage (`backend/artifacts/monitoring/monitoring.db`) re-initialized via `python -m src.monitoring.init_storage --with-synthetic-demo`:
  - `PRAGMA journal_mode` = `wal`
  - Partial unique index `idx_single_active_champion` present
  - `synthetic_demo`: `4,200` forecasts, `4,200` actuals (`27` missing), `eval_c9c02eafaf5a` (`WAPE = 13.7231%`)
  - Following `test_production_vs_isolated_candidate_api_and_inference_parity`, `monitoring.db` contains `600` `real` forecasts (from the 25 bank×channel `/predict` test calls) and `0` `real` actuals (`synthetic_demo` untouched at `4,200` rows).
- Concurrency & recovery tests (`test_12`, `test_13`, `test_14`):
  - Two concurrent `promote_to_champion` threads finished cleanly with strictly 1 DB champion matching `active_champion.json`; direct SQL insertion of a second champion raised `sqlite3.IntegrityError`.
  - Stale pointer (`v_rec_1`) was automatically repaired to `v1.0.0-champion` with `pointer_reconciled` audit log entry.
  - Tampered `.joblib` checksum failed before `joblib.load` (`RuntimeError: Artifact checksum mismatch...`) in both `verify_and_load_registered_bundle`, `promote_to_champion`, and `ForecastService._resolve_verified_bundle_path`.
- Auto-capture (`test_15_16`): `GET /predict` in `real` mode persisted `24` rows idempotently (`0` duplicates on repeat), ignored storage lock exceptions without failing `HTTP 200`, and captured `0` rows in `mock` mode.

---

## 6. Test Verification Results (58 Collected Tests)

To inspect and recover from multi-minute CPU-bound execution (`build_feature_table` across 392k rows takes ~22s/call; full sequential pytest exceeded `1000s`), runs were executed and preserved across isolated, non-overlapping test batches after final code edits (`src/` and `app/` untouched after `task-1067`):

| Test Suite / Group | Execution Task | Passed | Failed | Skipped | Notes |
|---|---|---:|---:|---:|---|
| `tests/test_api.py` (36 tests) | `task-1110` | **36** | 0 | 0 | All `/predict`, `/docs`, CORS, 25 combos, schema, mock fallback & bundle inference tests passed. |
| `tests/test_monitoring_and_retraining.py` (3 fast ingestion/drift tests) | `task-1110` | **3** | 0 | 0 | `test_forecast_actual_matching...`, `test_real_vs_synthetic...`, `test_drift_min_sample...` |
| `tests/test_monitoring_and_retraining.py::test_retraining_data_gate_isolated_challenger_approval_and_rollback` | `task-1085` (preserved; not rerun per rule) | **1** | 0 | 0 | Zero edits to `src/`, `app/`, or this test function after `task-1085`. |
| `tests/test_monitoring_and_retraining.py::test_monitoring_api_endpoints_and_predict_backward_compatibility` | `task-1134` | **1** | 0 | 0 | Authenticated monitoring API + `/predict` compat passed. |
| `tests/test_promoted_improvements.py` (5 tests) | `task-1134` | **5** | 0 | 0 | Event governance, leakage checks, residual uplift no-op, peak detection & parity passed (`321.52s` for batch). |
| `tests/test_phase2_2_security_and_remediation.py` (9 tests / 16 cases) | `task-1067` | **9** | 0 | 0 | AuthN/RBAC, traversal/symlink, mixed-TZ CSV, DTOs, data contract/holdout (`test_9_10_11`), WAL concurrency, recovery, checksum & autocapture passed (`341.98s`). |
| `tests/test_phase2_1_audit_e2e.py::test_audit_1_predict_autocaptures_real_forecasts_idempotently` | `task-1134` | **1** | 0 | 0 | Real forecast auto-capture + dedup passed. |
| `tests/test_phase2_1_audit_e2e.py::test_audit_2_actual_ingestion_csv_inline_delays_dups_missing_tz_and_isolation` | `task-1134` | **1** | 0 | 0 | Mixed-TZ CSV + delayed cutoffs + isolation passed. |
| `tests/test_phase2_1_audit_e2e.py::test_audit_3_4_and_5_full_isolated_e2e_lifecycle_and_findings` | `task-1158` | 0 | **1** | 0 | Failed at `line 264`: `assert chal_rep["promotion_eligible"] is False` (`True` due to `head_to_head_post_cutoff` overriding full CV). |
| **TOTAL (`58` collected)** | — | **57** | **1** | **0** | **`57 passed, 1 failed, 0 skipped`** |

---

## 7. Protected Production Artifact SHA-256 Verification

Verified against `C:\Users\PMS\Desktop\Dev_Fest26\ML\...` (`match=True` across all `9/9` protected artifacts):

| Protected File | SHA-256 Digest | Matches Desktop Baseline |
|---|---|---|
| `artifacts/models/final_forecaster_bundle.joblib` | `2cf96329bafa6524ab712788c76003a07b5d0151af140d82c4f1b2b7ad600193` | `True` |
| `artifacts/outputs/submission_nov_2026.csv` | `213c69a1d4fb02d85a77268f4b33e56525c4cb2b49c7e5ded260fd6e775db4ed` | `True` |
| `data/raw/banks.csv` | `26c2995efd3eab47b4fb9275ec9744600e2a54791c3896803cf61195f43e975e` | `True` |
| `data/raw/calendar_events.csv` | `61f600f34df2676b81c5ade3d5cccc3786b13c4c95f5f90b43c255b294a24e0b` | `True` |
| `data/raw/declared_events.csv` | `2a4d3525d26fd8e89b394e9edcd4f12fbfab2f88f9d2accc9ae38ae659364361` | `True` |
| `data/raw/event_audit_log.csv` | `3ca7f86f313bc469144260c3707e6a03a49431ab909c69a5996caa1f1722dc27` | `True` |
| `data/raw/peak_labels_train.csv` | `86d41c382e33606702f528958d37bb43681c8a024e456edfca72c63fc1d50aed` | `True` |
| `data/raw/transactions_hourly_train.csv` | `a2aadce774ca69562f49ce14c8572585bfc3b06ad8ca917f4c34521b41bbc822` | `True` |
| `data/raw/users.csv` | `f9aba984e8408765eee5ce68fce3b45574f85b9aa9412c672c7515215a7abbf8` | `True` |

---

## 8. Remaining Limitations & Open Risks (Pre-Production)

1. **Holdout Override Defect on Small Post-Cutoff Samples (`workflow.py:618-624`):** When `>= 24` compatible post-cutoff rows exist, `run_isolated_challenger_pipeline` bases the primary metric & segment gates solely on `head_to_head_post_cutoff`, ignoring walk-forward CV regression. Before enabling autonomous/semi-autonomous retraining promotion, require **both** full walk-forward CV compliance and post-cutoff holdout non-regression (plus higher minimum sample count, e.g. `>= 168–720` rows across all 25 bank×channel series).
2. **Cross-Resource SQLite + JSON Crash Window:** `_atomic_write_pointer` executes atomically (`os.replace`) inside `connect_immediate()` just before SQLite `COMMIT`. Single-host local filesystems lack cross-resource 2PC; a hard crash strictly between `_atomic_write_pointer` and `COMMIT` temporarily leaves `active_champion.json` ahead of SQLite until `reconcile_registry_and_pointer` runs on next startup/API read.
3. **Forecast Auto-Capture Latency & Live Feed Absence:** No real live actual-transactions connector exists in this repository (`data_feed_status="offline_csv_adapter_only"`). On-disk `monitoring.db` `real` forecasts came from test invocations (`600` rows); operator workflows require explicit CSV/JSON ingestion with all 4 training targets (`tx_count`, `approved_count`, `declined_count`, `amount_dzd`) to unlock challenger retraining.
4. **Synchronous Challenger Training Endpoint:** Calling `POST /monitoring/retraining/request` with `execute_training=true` runs walk-forward CV synchronously in the request thread (~3–5 minutes for Ridge/Naive, longer for LightGBM+XGBoost+MLP) and should be kept asynchronous (`execute_training=false` followed by an offline job runner) in multi-user HTTP deployments.
5. **Windows Non-Admin Symlink Test Environment:** On unprivileged Windows, native `os.symlink` raises `OSError`; `test_3_4` tests traversal and outside paths directly on disk and validates symlink-escape rejection in `resolve_confined_csv_path` via monkeypatched `Path.is_symlink`.
6. **Legacy `/predict` Static Artifact Path When `submission_nov_2026.csv` Is Present:** While `ForecastService._resolve_verified_bundle_path` verifies active champion SHA-256 and supports version-switched live inference when `submission_nov_2026.csv` is absent, `/predict` still prioritizes the static `submission_nov_2026.csv` demo file when present (`test_api.py` requirement).
