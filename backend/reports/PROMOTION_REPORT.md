# Production Promotion Report — Option 1 Verified ML Improvements

**Date:** 2026-12-11  
**Workspace:** `C:\Users\PMS\Downloads\DevFest26`  
**Source Candidate:** `diagnostics/improvement_experiments/integration/`  
**Pre-Promotion Backup:** `diagnostics/backups/backend_backup_20261211_073406/`  

---

## 1. Executive Summary

All verified, leak-free **Option 1** improvements were promoted from `diagnostics/improvement_experiments/integration/` into `backend/` while preserving the original trained model bundle (`final_forecaster_bundle.joblib`), November 2026 forecast submission CSV (`submission_nov_2026.csv`), all 7 raw CSV datasets, and all FastAPI `/predict` API contracts.

- **No models were retrained** (`lightgbm`, `xgboost`, `neural_mlp`, `hist_gbm`, `ridge`, `seasonal_naive`).
- **All protected artifact SHA-256 hashes remain byte-for-byte unchanged.**
- **Production vs isolated candidate parity:** Exact (`0.0` numerical diff on live `GUICHET` bundle inference across 720 hours; identical JSON across all 25 bank × channel `/predict` API endpoints).
- **Unified test suite:** **54 passed, 0 failed, 0 skipped** (`382.61s`).

---

## 2. Files Changed & Exact Functions Integrated

| File | Action | Exact Functions / Changes Promoted |
|---|---|---|
| `backend/src/postprocessing.py` | **Created** | `get_guichet_zero_mask`, `apply_guichet_zero_mask`, `apply_ordered_raw_conformal_bounds`, `apply_submission_postprocessing` |
| `backend/src/event_intelligence.py` | **Modified** | `filter_calendar_events_as_of(..., exclude_propose=True)` (filters to `confirmé`/`estimé`; safe default when `confidence_level` absent), `filter_declared_events_for_scope(..., include_pending=False)`, `build_event_feature_grid(..., include_pending=False, exclude_propose=True)`, `describe_active_events_for_rows(..., include_pending=False, exclude_propose=True)`, plus `fit_residual_event_uplift(..., min_occurrences=2)` and `apply_residual_event_uplift` |
| `backend/src/feature_engineering.py` | **Modified** | `build_feature_table(..., include_pending=False)` forwarding pending-event governance into `build_event_feature_grid` |
| `backend/src/uncertainty.py` | **Modified** | `ConformalIntervalCalibrator.apply`: enforces `np.maximum(0.0, ...)` and `P10 <= P50 <= P90` **after** rounding while preserving pickled `ConformalIntervalCalibrator` compatibility |
| `backend/src/peak_detection.py` | **Modified** | Promoted `CHANNEL_PEAK_Z`, `CHANNEL_PEAK_RATIO`, `attach_clean_robust_baselines`, `detect_anomalies_robust`, `evaluate_peak_and_anomaly_detection`; updated `evaluate_peak_detection_against_labels` default `value_col="tx_count_pred"` and separated window vs hourly metrics; updated `generate_volume_peak_alerts` to use `detect_anomalies_robust` and `include_pending=False` |
| `backend/src/evaluation.py` | **Modified** | `run_leakage_checks` adds proposed/pending governance leakage check; `run_walk_forward_backtest` integrates `apply_guichet_zero_mask`, `apply_ordered_raw_conformal_bounds`, `attach_clean_robust_baselines`, and `evaluate_peak_and_anomaly_detection(..., value_col="tx_count_pred")` |
| `backend/src/submission.py` | **Modified** | `generate_november_2026_submission` adds `residual_uplift_table` no-op hook, `include_pending=False`, and `apply_ordered_raw_conformal_bounds` (not executed) |
| `backend/app/main.py` | **Modified** | `ForecastService.initialize` applies `apply_submission_postprocessing` in memory on loaded submission rows using `calendar_events.csv`; `run_bundle_inference` uses `include_pending=False`, residual uplift hook, and `apply_ordered_raw_conformal_bounds` |
| `backend/tests/test_promoted_improvements.py` | **Created** | Verifies promoted event governance, leakage checks, residual no-op, CQR ordering, GUICHET masking, predicted peak eval, and full parity with `integration/` |
| `backend/reports/PROMOTION_REPORT.md` | **Created** | This promotion report |

**Explicitly excluded:** direct declined-count/rate models, structural Ridge challenger, log-space CQR, short-term AR recency correction, ensemble weight modifications, and the leaked `10.289%` WAPE experiment.

---

## 3. Before / After Chronological OOF Metrics

Because promoted `backend/` matches `diagnostics/improvement_experiments/integration/` identically (verified on all 25 `/predict` outputs and 720-hour bundle inference), chronological OOF benchmarks from `integration/reports/` transfer directly:

| Scope / Slice (`n`) | Original Baseline | Promoted Option 1 |
|---|---|---|
| **Overall `tx_count` (`folds_2_to_4`, 53,741)** | WAPE `11.1998%`, MAE `121.3892`, RMSE `416.5187`, $R^2$ `0.96373`, sMAPE `33.7218%` | WAPE **`11.1992%`**, MAE **`121.3830`**, RMSE **`416.5186`**, $R^2$ `0.96373`, sMAPE **`11.0352%`** |
| **Overall `tx_count` (`4folds_oof`, 71,723)** | WAPE `11.3383%`, MAE `123.8322`, sMAPE `33.3340%` | WAPE **`11.3377%`**, MAE **`123.8255`**, sMAPE **`11.1765%`** |
| **Overall `tx_count` (`12_rolling_origins`, 50,166)** | WAPE `10.6481%`, MAE `115.3967`, sMAPE `36.5203%` | WAPE **`10.6475%`**, MAE **`115.3902`**, sMAPE **`10.8455%`** |
| **`GUICHET` (`folds_2_to_4`, 10,754)** | WAPE `14.0328%`, MAE `6.9117`, sMAPE `116.5741%` | WAPE **`13.9700%`**, MAE **`6.8808`**, sMAPE **`3.2023%`** |
| **Other 4 Channels (`ECOMMERCE`, `GAB`, `MOBILE`, `TPE`)** | Identical baseline | **Exact 0.0000 change** |
| **Approved / Declined (`folds_2_to_4`, 53,741)** | Approved `11.1608%` WAPE; Declined `17.6223%` WAPE | Approved **`11.1603%`**; Declined **`17.6221%`** |
| **Causal Nat./Rel. Holidays (`4folds` / `12_origins`)** | `12.5838%` / `10.6683%` WAPE | **`12.5438%`** / **`10.5935%`** WAPE |
| **Uncertainty CQR (`folds_2_to_4`, 53,741)** | Cov `0.8054`, Width `361.43`, Winkler `627.39`, Order viol `0` | Cov **`0.8062`**, Width **`361.27`**, Winkler **`627.16`**, Order viol `0` |
| **Peak/Anomaly Eval (`tx_count_pred`, 71,723)** | Window hit `0.3871`, Hourly prec/rec/F1 `0.7489 / 0.0612 / 0.1131` | Window rec/prec/F1 **`0.6774` / `0.4960` / `0.5727`**, Hourly prec/rec/F1 `0.6470 / 0.2669 / 0.3779` (FAR `0.0468`) |

---

## 4. Test & API Verification Results

### 4.1 Unified Automated Test Suite (After Final Edit)

Command:
```powershell
.\.venv\Scripts\python.exe -m pytest backend\tests\test_api.py backend\tests\test_promoted_improvements.py diagnostics\improvement_experiments\candidate\test_candidate.py diagnostics\improvement_experiments\integration\tests\test_integration.py -v
```
Result: **`54 passed, 0 failed, 0 skipped`** (`382.61s`):
- `backend/tests/test_api.py`: **36 passed**
- `backend/tests/test_promoted_improvements.py`: **5 passed** (includes 25/25 API parity + 720-row live bundle parity vs `integration/`)
- `diagnostics/improvement_experiments/candidate/test_candidate.py`: **4 passed**
- `diagnostics/improvement_experiments/integration/tests/test_integration.py`: **9 passed**

### 4.2 Live Production API Compatibility (`uvicorn app.main:app` on port `8002`)

- `GET /docs` → `HTTP 200`
- `GET /openapi.json` → `HTTP 200`
- `GET /predict?bank_id=BNK_01&channel=MOBILE` (with `Origin: http://localhost:3000`) → `HTTP 200`, `X-Forecast-Mode: real`, `Access-Control-Allow-Origin: http://localhost:3000`, `100` historical points, `24` forecast points.
- `GET /predict?bank_id=BNK_02&channel=GUICHET` → `HTTP 200`, `X-Forecast-Mode: real`, `2026-11-01T00:00:00` holiday/closed hour zeroed (`{"time":"2026-11-01T00:00:00","volume":0,"lower_bound":0,"upper_bound":0}`).

---

## 5. Protected Artifact SHA-256 Verification

Verified byte-for-byte identical against `C:\Users\PMS\Desktop\Dev_Fest26\ML\...`:

| Protected Artifact | Match Original | SHA-256 |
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

---

## 6. Known Limitations

1. **Trained weights unchanged:** Because no model retraining was authorized in this phase, `final_forecaster_bundle.joblib` itself still reflects the pre-promotion training weights; strict Option 1 `proposé`/`en_attente` governance will take full effect in model weights only upon explicit future retraining approval.
2. **Submission CSV unchanged on disk:** `submission_nov_2026.csv` on disk retains its original SHA-256 hash; Option 1 `GUICHET` zero masking and interval ordering are applied in memory by `backend/app/main.py` when serving `/predict`.
3. **Peak detection & CQR dispersion trade-offs:** Higher predicted hourly peak recall (`0.2669`) reduces precision (`0.7489 -> 0.6470`, FAR `0.0468`), drop detection remains noisy on low-volume hours (`drops_only` hourly F1 `0.0011`), and per-channel raw conformal coverage still varies (`ECOMMERCE` `0.7330`, `MOBILE` `0.7360`, `GUICHET` `0.9445`).

---

## 7. Rollback Instructions

If rollback to the pre-promotion production backend is ever needed:

```powershell
# From C:\Users\PMS\Downloads\DevFest26
Remove-Item -Path "backend\src\postprocessing.py" -Force -ErrorAction SilentlyContinue
Remove-Item -Path "backend\tests\test_promoted_improvements.py" -Force -ErrorAction SilentlyContinue
Copy-Item -Path "diagnostics\backups\backend_backup_20261211_073406\*" -Destination "backend\" -Recurse -Force
.\.venv\Scripts\python.exe -m pytest backend\tests\test_api.py -v
```
