# Transaction Forecasting Backend — DevFest Alger 2026

Self-contained FastAPI backend serving hourly interbank transaction history and November 2026 forecasts (`P10`, `P50`, `P90`) across 5 Algerian banks (`BNK_01`–`BNK_05`) and 5 channels (`ECOMMERCE`, `GAB`, `GUICHET`, `MOBILE`, `TPE`).

## 1. What the Forecasting Backend Does

- Exposes a single `GET /predict` REST endpoint returning the latest 100 valid historical hourly observations prior to the forecast horizon and the first 24 chronological forecast hours with conformal uncertainty bounds (`lower_bound`, `volume`, `upper_bound`).
- Uses real historical actuals from `data/raw/transactions_hourly_train.csv` (skipping missing `NaN` hours without fabricating zeros) and precomputed November 2026 forecasts from `artifacts/outputs/submission_nov_2026.csv` as the primary demo source.
- Also packages the trained ensemble model bundle (`artifacts/models/final_forecaster_bundle.joblib`: LightGBM + XGBoost + PyTorch ResidualMLP + `ConformalIntervalCalibrator`), `src/` inference pipeline, and `configs/default_config.yaml`, with cross-platform XGBoost loading compatibility.

## 2. Backend Architecture and Folder Structure

```text
backend/
├── app/
│   ├── __init__.py
│   ├── main.py                  # FastAPI service (/predict + mounts monitoring router)
│   └── monitoring_routes.py     # /monitoring/* REST endpoints (summary, eval, drift, registry, retraining)
├── artifacts/
│   ├── models/
│   │   └── final_forecaster_bundle.joblib
│   ├── monitoring/
│   │   ├── monitoring.db        # SQLite monitoring, drift, registry, retraining & audit store
│   │   ├── active_champion.json # Active champion pointer (rollback-safe)
│   │   ├── synthetic_demo_actuals.csv
│   │   └── synthetic_demo_forecasts.csv
│   ├── challengers/             # Isolated challenger runs & comparison reports
│   ├── outputs/
│   │   ├── submission_nov_2026.csv
│   │   └── nov2026_volume_peak_alerts.csv
│   └── reports/                 # Model audit, backtest, and explainability reports
├── configs/
│   └── default_config.yaml
├── data/
│   └── raw/                     # Original 7 CSV datasets (read-only)
├── reports/
│   ├── PROMOTION_REPORT.md
│   └── MONITORING_IMPLEMENTATION_REPORT.md
├── src/
│   ├── monitoring/              # SQLite schema, CSV/manual actuals adapters, metrics, synthetic demo
│   ├── drift/                   # PSI, KS, data-quality checks, degradation alerts
│   ├── model_registry/          # Version registry, SHA-256 checksums, promotion, rollback
│   ├── retraining/              # Data gates, isolated training, 6 promotion gates, approval
│   └── ...                      # Preprocessing, feature engineering, postprocessing, uncertainty, models
├── tests/
│   ├── test_api.py              # API, schema, CORS, fallback, and inference tests
│   ├── test_promoted_improvements.py
│   └── test_monitoring_and_retraining.py
├── .gitignore
├── README.md
├── requirements.txt
└── sample_response.json
```

All paths inside `app/main.py` resolve relative to the `backend/` root directory (not the current working directory), making the `backend/` folder portable when copied into an existing repository.

## 3. Prerequisites

- Python `3.11+` (tested on Python `3.13.3`)
- `pip`
- *(Optional)* Git LFS if your repository enforces GitHub's 50 MB soft warning threshold (see Section 14)

## 4. Virtual Environment Setup

From inside the `deliverables/03_backend/` directory:

```bash
python -m venv .venv
```

Activate the virtual environment:

- **Windows (PowerShell)**:
  ```powershell
  .\.venv\Scripts\Activate.ps1
  ```
- **Linux / macOS**:
  ```bash
  source .venv/bin/activate
  ```

## 5. Dependency Installation

```bash
pip install -r requirements.txt
```

*(Tip for CPU-only machines: you can install CPU-only PyTorch first via `pip install torch --index-url https://download.pytorch.org/whl/cpu` before running `pip install -r requirements.txt` to avoid downloading large CUDA libraries.)*

## 6. How to Run the API

Start the FastAPI server from the `deliverables/03_backend/` directory:

```bash
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

## 7. Accessing Swagger UI (`/docs`)

Once the server is running, open the interactive OpenAPI / Swagger documentation in your browser:

- Swagger UI: `http://localhost:8000/docs`
- OpenAPI JSON: `http://localhost:8000/openapi.json`

## 8. Calling `/predict`

```bash
curl -i -H "Origin: http://localhost:3000" \
  "http://localhost:8000/predict?bank_id=BNK_01&channel=MOBILE"
```

## 9. Required Query Parameters

Both query parameters are required:

- `bank_id`: `BNK_01`, `BNK_02`, `BNK_03`, `BNK_04`, or `BNK_05`
- `channel`: `ECOMMERCE`, `GAB`, `GUICHET`, `MOBILE`, or `TPE`

Invalid or unsupported values return HTTP `400` with a descriptive JSON `detail` message.

## 10. Example Request and Response Schema

Request:

```http
GET /predict?bank_id=BNK_01&channel=MOBILE HTTP/1.1
Host: localhost:8000
Origin: http://localhost:3000
```

Response (`200 OK`, headers include `X-Forecast-Mode: real` and `Access-Control-Allow-Origin: http://localhost:3000`):

```json
{
  "historical": [
    {"time": "2026-10-27T20:00:00", "volume": 1631},
    {"time": "2026-10-27T21:00:00", "volume": 1442}
  ],
  "forecast": [
    {"time": "2026-11-01T00:00:00", "volume": 496, "lower_bound": 404, "upper_bound": 616},
    {"time": "2026-11-01T01:00:00", "volume": 293, "lower_bound": 239, "upper_bound": 359}
  ]
}
```

A full captured response (100 historical points + 24 forecast points) is saved in `sample_response.json`.

## 11. Historical and Forecast Data Explanation

- **`historical`** (100 items): The latest 100 valid observed hourly transaction counts (`tx_count` summed across `tx_type` after deduplication) strictly prior to the forecast period, formatted in chronological ascending order as `YYYY-MM-DDTHH:MM:SS` with non-negative Python `int` volumes. Missing raw hours (`NaN`) are skipped rather than replaced with fabricated values.
- **`forecast`** (24 items): The first 24 chronological forecast hours (`2026-11-01T00:00:00` through `2026-11-01T23:00:00`) from `submission_nov_2026.csv`, mapping:
  - `tx_count_p50` -> `volume`
  - `tx_count_p10` -> `lower_bound`
  - `tx_count_p90` -> `upper_bound`
  All values are rounded to `int` and guaranteed to satisfy `0 <= lower_bound <= volume <= upper_bound` with no `NaN` or `Infinity`.

## 12. Real vs. Mock Mode

The HTTP response header `X-Forecast-Mode` explicitly identifies the active mode:

- **`X-Forecast-Mode: real`**: Serving genuine historical actuals from `transactions_hourly_train.csv` and forecasts from `submission_nov_2026.csv` (or live `final_forecaster_bundle.joblib` inference if the submission CSV is absent while the bundle and raw data are present).
- **`X-Forecast-Mode: mock`**: Activated automatically (with a `WARNING` log) only when required real artifacts are unavailable, returning deterministic mock series with the identical JSON schema.
- Set `FORECAST_ALLOW_MOCK_FALLBACK=false` in the environment to return HTTP `503` instead of falling back to mock data when required artifacts are missing.

## 13. Running the Test Suite

From inside the `deliverables/03_backend/` directory:

```bash
pytest tests/ -v
```

*(Runs `/predict` API tests, promoted Option 1 parity tests, and monitoring/drift/retraining/registry tests.)*

## 14. GitHub & Git LFS Notes

File sizes of key data and model artifacts:
- `artifacts/models/final_forecaster_bundle.joblib`: **8.02 MiB** (8,412,299 bytes) — under 50 MB; no Git LFS required.
- `artifacts/outputs/submission_nov_2026.csv`: **1.51 MiB** (1,585,965 bytes) — under 50 MB; no Git LFS required.
- `data/raw/transactions_hourly_train.csv`: **51.38 MiB** (53,872,856 bytes) — **below GitHub's 100 MB hard limit**, though slightly above GitHub's 50 MB soft warning threshold.

No file exceeds GitHub's 100 MB hard limit, so `.gitattributes` / Git LFS is not strictly required. If your repository policy prefers tracking files > 50 MB with Git LFS to avoid GitHub push warnings:

```bash
git lfs install
git lfs track "deliverables/03_backend/data/raw/transactions_hourly_train.csv"
git add .gitattributes
```

## 15. Connecting the Frontend

CORS is configured in `app/main.py` to allow `http://localhost:3000` (and expose `X-Forecast-Mode`).

Example browser `fetch` call from the frontend:

```javascript
const response = await fetch(
  "http://localhost:8000/predict?bank_id=BNK_01&channel=MOBILE"
);

const data = await response.json();
```

**Important for multi-machine / deployed setups:** `localhost` refers to the machine running the browser. When the frontend and backend run on different machines (or containers/hosts), replace `http://localhost:8000` with the backend server's actual reachable hostname or IP address (for example `http://<backend-host>:8000` or an environment variable such as `NEXT_PUBLIC_API_URL`), and add the frontend's origin to `allow_origins` in `app/main.py` if it differs from `http://localhost:3000`.

---

## 16. Model Monitoring, Drift Detection & Controlled Retraining (Phase 2)

### Data Availability & Demo Isolation
No continuous live actual-transactions feed exists in this repository (`transactions_hourly_train.csv` ends `2026-10-31T23:00:00+01:00`). Monitoring supports:
- **`CsvActualsAdapter` / Manual API Ingestion (`data_scope="real"`)**: Ingests real delayed/batch actuals cleanly, preserving `NaN` missingness and preventing duplicate keys.
- **Explicit Synthetic Demo (`data_scope="synthetic_demo"`)**: Isolated demonstration dataset (`is_synthetic=True`), **never** mixed with real evaluations or retraining data gates.

Initialize SQLite storage and seed the protected champion + synthetic demo data from `deliverables/03_backend/`:

```powershell
python -m src.monitoring.init_storage --with-synthetic-demo
```

### Monitoring & Lifecycle Endpoints (`/monitoring/*`)

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/monitoring/summary` | Feed status, active champion, latest `real` & `synthetic_demo` evaluations, open alerts |
| `POST` | `/monitoring/forecasts/ingest` | Log forecasts (`created_at < target_timestamp` enforced) |
| `POST` | `/monitoring/actuals/ingest` | Ingest actuals via JSON `rows` or `csv_path` (`CsvActualsAdapter`) |
| `POST` | `/monitoring/evaluate` | Evaluate matched forecasts vs actuals + run PSI/KS drift checks |
| `GET` | `/monitoring/performance` | Filterable evaluation metrics (`overall`, by `horizon_hours`, `bank_id`, `channel`, secondary targets) |
| `GET` | `/monitoring/drift` | Latest data-quality, feature, volume, and performance drift reports |
| `GET` | `/monitoring/alerts` | Open/acknowledged drift and data-quality alerts (`POST /monitoring/alerts/{id}/acknowledge`) |
| `GET` | `/monitoring/retraining/recommendation` | Retraining policy recommendation based on open alerts & new real rows |
| `POST` | `/monitoring/retraining/request` | Create gated retraining request (optionally execute isolated challenger pipeline) |
| `GET` | `/monitoring/retraining/status/{request_id}` | Check request status and challenger gate comparison report |
| `GET` | `/monitoring/challengers/{version_id}/evaluation` | Inspect registered challenger metrics, segment deltas & 6 promotion gates |
| `GET` | `/monitoring/registry` | List active pointer, all registered versions (`champion`, `challenger`, `rejected`, `archived`), and audit log |
| `POST` | `/monitoring/registry/{version_id}/approve` | Explicit human approval + gate verification + champion promotion |
| `POST` | `/monitoring/registry/{version_id}/reject` | Explicit challenger rejection |
| `POST` | `/monitoring/registry/rollback` | Restore a previous champion (e.g., `v1.0.0-champion`) with checksum check |

### Authentication, Authorization & CSV Confinement (Phase 2.2)

- `/predict`, `/docs`, and `/openapi.json` remain open for frontend integration.
- **Every `/monitoring/*` endpoint fails closed** (returns HTTP `401` if tokens are unconfigured or missing/invalid, and HTTP `403` for insufficient RBAC role). Tokens are verified in constant time and never read from request bodies (`actor`/`approved_by` body claims are rejected/ignored in favor of the verified credential).
- **Roles**:
  - `viewer`: read-only endpoints (`GET /monitoring/summary`, `/performance`, `/drift`, `/alerts`, `/retraining/recommendation`, `/retraining/status/{id}`, `/challengers/{id}/evaluation`, `/registry`).
  - `operator`: telemetry ingestion, evaluation, alert ack, and retraining requests (`POST /monitoring/forecasts/ingest`, `/actuals/ingest`, `/evaluate`, `/alerts/{id}/acknowledge`, `/retraining/request`).
  - `admin`: model promotion governance (`POST /monitoring/registry/{version_id}/approve`, `/reject`, `/rollback`).
- **Environment variables**:
  - `MONITORING_VIEWER_TOKEN`, `MONITORING_OPERATOR_TOKEN`, `MONITORING_ADMIN_TOKEN` (individual role tokens), or JSON `MONITORING_API_TOKENS='{"<token>":{"subject":"alice","role":"admin"}}'`.
  - `MONITORING_INGESTION_DIR`: optional override for allowlisted CSV directory (defaults to `backend/data/ingestion/`). Path traversal (`..`), symlinks, and non-`.csv` files are rejected with HTTP `400`/`403`.
  - `FORECAST_AUTO_CAPTURE`: `true` (default) to idempotently persist real `/predict` outputs (`mock` mode is never persisted).

Example local development setup (PowerShell):
```powershell
$env:MONITORING_VIEWER_TOKEN="dev-viewer-token"
$env:MONITORING_OPERATOR_TOKEN="dev-operator-token"
$env:MONITORING_ADMIN_TOKEN="dev-admin-token"
uvicorn app.main:app --reload --port 8000
```

### Example API Calls & Sample Responses

1. **Monitoring Summary** (`viewer`+):
```bash
curl -H "Authorization: Bearer $MONITORING_VIEWER_TOKEN" \
  "http://localhost:8000/monitoring/summary"
```
```json
{
  "data_feed_status": "offline_csv_adapter_only",
  "live_production_feed_connected": false,
  "active_champion": {
    "version_id": "v1.0.0-champion",
    "status": "champion",
    "data_cutoff": "2026-10-31T23:00:00+01:00"
  },
  "forecast_record_counts": {"synthetic_demo": 4200},
  "actual_record_counts": {"synthetic_demo": 4200},
  "open_alerts_count": 0
}
```

2. **Ingest Actuals from Confined Directory & Trigger Evaluation + Drift Check** (`operator`+):
```bash
# Place CSV inside backend/data/ingestion/ and pass a safe relative filename:
curl -X POST "http://localhost:8000/monitoring/actuals/ingest" \
  -H "Authorization: Bearer $MONITORING_OPERATOR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"is_synthetic": false, "csv_path": "new_actuals.csv"}'

curl -X POST "http://localhost:8000/monitoring/evaluate" \
  -H "Authorization: Bearer $MONITORING_OPERATOR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"model_version": "v1.0.0-champion", "data_scope": "real", "run_drift": true}'
```

3. **Request Retraining (`operator`+), Approve Challenger (`admin`), or Rollback (`admin`)**:
```bash
curl -X POST "http://localhost:8000/monitoring/retraining/request" \
  -H "Authorization: Bearer $MONITORING_OPERATOR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"reason": "Confirmed volume drift", "execute_training": false}'

curl -X POST "http://localhost:8000/monitoring/registry/<version_id>/approve" \
  -H "Authorization: Bearer $MONITORING_ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"reason": "All 6 promotion gates passed"}'

curl -X POST "http://localhost:8000/monitoring/registry/rollback" \
  -H "Authorization: Bearer $MONITORING_ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"target_version_id": "v1.0.0-champion", "reason": "Restore baseline champion"}'
```
