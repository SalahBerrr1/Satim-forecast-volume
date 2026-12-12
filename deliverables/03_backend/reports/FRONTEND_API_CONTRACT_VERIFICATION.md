# ML Backend — Frontend API Contract Verification Report

**Inspection Date:** 2026-12-11  
**Workspace:** `C:\Users\PMS\Downloads\DevFest26\backend`  
**Nature of Task:** Read-only contract inspection & live verification (zero code, model, dataset, auth, or CORS modifications).

---

## 1. Executive Summary

The existing FastAPI endpoint `GET /predict` ([main.py](file:///C:/Users/PMS/Downloads/DevFest26/backend/app/main.py#L774-L791)) **already matches** the Next.js API Gateway target JSON schema structure (`historical` array of `{time, volume}` and `forecast` array of `{time, volume, lower_bound, upper_bound}`) with strict Pydantic validation (`ConfigDict(extra="forbid")`), `HTTP 200`, `100` historical points, `24` forecast points, integer volumes/bounds, chronological ordering, and `P10 <= P50 <= P90` across all `25/25` `(bank_id, channel)` combinations.

Key constraints discovered for the Next.js gateway integration:
1. **`/predict` caps forecast output to `24` hours (`FORECAST_WINDOW_HOURS = 24`)**, even though [submission_nov_2026.csv](file:///C:/Users/PMS/Downloads/DevFest26/backend/artifacts/outputs/submission_nov_2026.csv) and `run_bundle_inference()` compute the full **`720` hours (30 days)** for November 2026.
2. **Timestamps omit timezone offsets:** `_format_timestamp()` emits naive wall-clock strings (`YYYY-MM-DDTHH:MM:SS`, representing `Africa/Algiers` `UTC+01:00`) rather than explicit `+01:00` or `Z` suffixes.
3. **CORS restriction:** CORS allows `http://localhost:3000` only (`allow_credentials=False`). In Next.js API Routes (server-to-server `fetch`), browser CORS does not block requests, whereas direct browser calls from non-`localhost:3000` origins would be rejected unless configured.

---

## 2. Existing `/predict` Endpoint Contract Inspection

Source: [backend/app/main.py](file:///C:/Users/PMS/Downloads/DevFest26/backend/app/main.py#L55-L92)

- **Method & Path:** `GET /predict` (unauthenticated; separate from RBAC-protected `/monitoring/*` routes).
- **Required Query Parameters:**
  - `bank_id`: `BNK_01`, `BNK_02`, `BNK_03`, `BNK_04`, `BNK_05`
  - `channel`: `ECOMMERCE`, `GAB`, `GUICHET`, `MOBILE`, `TPE`
- **Response Headers:**
  - `X-Forecast-Mode: real` (when serving real artifacts) or `mock` (fallback when artifacts are absent and `allow_mock_fallback=True`)
  - `Access-Control-Allow-Origin: http://localhost:3000` (when `Origin: http://localhost:3000` is sent)
  - `Access-Control-Expose-Headers: X-Forecast-Mode`
- **Exact Response Pydantic Model (`PredictResponse`):**
  - `historical`: `List[{ "time": str, "volume": int }]` (`min/target 100`, up to `HISTORICAL_WINDOW_HOURS = 100`)
  - `forecast`: `List[{ "time": str, "volume": int, "lower_bound": int, "upper_bound": int }]` (`up to FORECAST_WINDOW_HOURS = 24`)

---

## 3. Exact Source Fields & Processing Pipeline

| Output Field | Underlying Source Artifact | Source Column(s) | Transformation / Guardrails |
|---|---|---|---|
| `historical[].time` | [transactions_hourly_train.csv](file:///C:/Users/PMS/Downloads/DevFest26/backend/data/raw/transactions_hourly_train.csv) | `timestamp_hour` (`+01:00`) | Parsed via `pd.to_datetime`, filtered `< forecast_start` (`2026-11-01T00:00:00+01:00`), sorted chronologically ascending, sliced to last `100` valid rows (`points[-100:]`), formatted via `strftime("%Y-%m-%dT%H:%M:%S")`. |
| `historical[].volume` | [transactions_hourly_train.csv](file:///C:/Users/PMS/Downloads/DevFest26/backend/data/raw/transactions_hourly_train.csv) | `tx_count` | Deduplicated on `(timestamp_hour, bank_id, channel, tx_type)` (`keep="first"`), summed across `tx_type` with `min_count=1` (preserving missing `NaN` rather than turning missing into `0`), finite non-negative rows converted via `max(0, int(round(val)))`. |
| `forecast[].time` | [submission_nov_2026.csv](file:///C:/Users/PMS/Downloads/DevFest26/backend/artifacts/outputs/submission_nov_2026.csv) *(or `run_bundle_inference()`)* | `timestamp_hour` (`+01:00`) | Sorted chronologically ascending, capped at first `24` rows, formatted via `strftime("%Y-%m-%dT%H:%M:%S")`. |
| `forecast[].volume` | `submission_nov_2026.csv` *(or bundle P50)* | `tx_count_p50` | Converted via `_safe_round_int`: `max(0, int(round(float(p50))))`. |
| `forecast[].lower_bound` | `submission_nov_2026.csv` *(or bundle P10)* | `tx_count_p10` | Converted via `_safe_round_int` then clamped `min(lower, volume)` to guarantee `lower_bound <= volume`. |
| `forecast[].upper_bound` | `submission_nov_2026.csv` *(or bundle P90)* | `tx_count_p90` | Converted via `_safe_round_int` then clamped `max(upper, volume)` to guarantee `volume <= upper_bound`. |

---

## 4. Verification Results (`task-1269` Read-Only Inspection)

Executed via FastAPI `TestClient` with isolated `tmp_path` monitoring store and `auto_capture_forecasts=False` (preserving clean on-disk `monitoring.db`):

1. **Valid sample request (`GET /predict?bank_id=BNK_01&channel=MOBILE`, `Origin: http://localhost:3000`):**
   - **Status:** `200 OK`
   - **Headers:** `x-forecast-mode: real`, `access-control-allow-origin: http://localhost:3000`, `access-control-expose-headers: X-Forecast-Mode`, `content-type: application/json`
   - **Counts:** `len(historical) = 100`, `len(forecast) = 24`
   - **Historical span:** `2026-10-27T20:00:00` (`volume: 1631`) through `2026-10-31T23:00:00` (`volume: 1063`)
   - **Forecast span:** `2026-11-01T00:00:00` (`volume: 496, lower_bound: 404, upper_bound: 616`) through `2026-11-01T23:00:00` (`volume: 804, lower_bound: 663, upper_bound: 975`)

2. **Exhaustive 25 bank/channel verification (`5 banks × 5 channels`):**
   - `25/25` combinations returned `HTTP 200`.
   - `25/25` returned exact lengths: `100` historical points and `24` forecast points.
   - `25/25` satisfied `lower_bound <= volume <= upper_bound` on every point (`600/600` points).
   - `25/25` satisfied strict chronological ascending order (`historical == sorted(historical)`, `forecast == sorted(forecast)`, and `historical[-1].time < forecast[0].time`).
   - All numeric values are Python `int` (`>= 0`, no `NaN`/`Infinity`); all `time` fields match `YYYY-MM-DDTHH:MM:SS`.

3. **Invalid inputs & missing parameter handling:**

| Test Request | Observed HTTP Status | Observed Response Body |
|---|---|---|
| `GET /predict?bank_id=BAD&channel=MOBILE` | **`400 Bad Request`** | `{"detail": "Invalid bank_id 'BAD'. Expected one of: BNK_01, BNK_02, BNK_03, BNK_04, BNK_05."}` |
| `GET /predict?bank_id=BNK_01&channel=BAD` | **`400 Bad Request`** | `{"detail": "Invalid channel 'BAD'. Expected one of: ECOMMERCE, GAB, GUICHET, MOBILE, TPE."}` |
| `GET /predict?channel=MOBILE` (missing `bank_id`) | **`422 Unprocessable Entity`** | `{"detail": [{"type": "missing", "loc": ["query", "bank_id"], "msg": "Field required", "input": null}]}` |
| `GET /predict?bank_id=BNK_01` (missing `channel`) | **`422 Unprocessable Entity`** | `{"detail": [{"type": "missing", "loc": ["query", "channel"], "msg": "Field required", "input": null}]}` |
| `GET /predict` (missing both) | **`422 Unprocessable Entity`** | `{"detail": [{"type": "missing", "loc": ["query", "bank_id"], ...}, {"type": "missing", "loc": ["query", "channel"], ...}]}` |

4. **Forecast Horizon Capacity (`720h` vs `24h`):**
   - `artifacts/outputs/submission_nov_2026.csv` contains `18,000` rows (`720` rows for each of the `25` combinations, spanning `2026-11-01T00:00:00+01:00` to `2026-11-30T23:00:00+01:00`).
   - `GET /predict` returns **only `24` hours** (`FORECAST_WINDOW_HOURS = 24`) and currently provides no query parameter to request `+25h..+720h`.

---

## 5. Exact Backend-to-Frontend Contract Mapping

Because `/predict` already outputs the exact schema expected by the Next.js API Route gateway, the mapping is 1:1 (with an optional TZ-offset normalization recommended in the Next.js gateway):

| FastAPI `/predict` JSON Path | Type | Next.js Gateway Target Path | Transformation Rule |
|---|---|---|---|
| `historical[i].time` | `string` (`YYYY-MM-DDTHH:MM:SS`) | `historical[i].time` | Pass through, or append `+01:00` (`Africa/Algiers`) in the gateway if the UI parses with `new Date(...)` across UTC/local runtimes. |
| `historical[i].volume` | `integer` (`>= 0`) | `historical[i].volume` | 1:1 integer pass-through (`Number.isInteger`). |
| `forecast[j].time` | `string` (`YYYY-MM-DDTHH:MM:SS`) | `forecast[j].time` | Pass through, or append `+01:00` cleanly. |
| `forecast[j].volume` | `integer` (`>= 0`) | `forecast[j].volume` | 1:1 integer pass-through (P50 median). |
| `forecast[j].lower_bound` | `integer` (`>= 0`) | `forecast[j].lower_bound` | 1:1 integer pass-through (P10 lower quantile). |
| `forecast[j].upper_bound` | `integer` (`>= 0`) | `forecast[j].upper_bound` | 1:1 integer pass-through (P90 upper quantile). |

### Example Transformed JSON Response (`BNK_01` / `MOBILE`, ISO-8601 `+01:00` Gateway-Normalized)

```json
{
  "historical": [
    {"time": "2026-10-27T20:00:00+01:00", "volume": 1631},
    {"time": "2026-10-27T21:00:00+01:00", "volume": 1442},
    "... (96 intermediate hourly points omitted) ...",
    {"time": "2026-10-31T22:00:00+01:00", "volume": 1454},
    {"time": "2026-10-31T23:00:00+01:00", "volume": 1063}
  ],
  "forecast": [
    {"time": "2026-11-01T00:00:00+01:00", "volume": 496, "lower_bound": 404, "upper_bound": 616},
    {"time": "2026-11-01T01:00:00+01:00", "volume": 293, "lower_bound": 239, "upper_bound": 359},
    "... (20 intermediate hourly points omitted) ...",
    {"time": "2026-11-01T22:00:00+01:00", "volume": 1197, "lower_bound": 1046, "upper_bound": 1423},
    {"time": "2026-11-01T23:00:00+01:00", "volume": 804, "lower_bound": 663, "upper_bound": 975}
  ]
}
```
*(Exact raw backend output differs only in omitting `+01:00` from each `"time"` string, e.g., `"2026-11-01T00:00:00"`.)*

---

## 6. Missing Fields & Integration Gaps Identified for the Frontend

1. **Multi-horizon selection beyond 24h (`+168h` weekly / `+720h` monthly):** `/predict` hardcodes `FORECAST_WINDOW_HOURS = 24`. If the UI needs 7-day or 30-day charts from the 720h predictions already in `submission_nov_2026.csv`, an optional opt-in query parameter (e.g., `horizon_hours`) would be needed in a future backend change (defaulting to `24` for backward compatibility).
2. **Timezone offset missing in `"time"` strings:** Emitting `"2026-11-01T00:00:00"` without `+01:00` can cause UTC Node.js SSR vs non-UTC browser clients to interpret timestamps in different offsets unless normalized by the Next.js API Route gateway.
3. **Metadata absent from `/predict` JSON body (`extra="forbid"`):**
   - `bank_id`, `channel`, and `bank_name` / `bank_type` / `card_network` (available in [banks.csv](file:///C:/Users/PMS/Downloads/DevFest26/backend/data/raw/banks.csv), not returned by `/predict`).
   - `forecast_mode` (`real` vs `mock`): currently exposed only via response header `X-Forecast-Mode`, not inside JSON.
   - `model_version` (e.g. `v1.0.0-champion`): not included in `/predict` JSON.
4. **Secondary financial metrics (`approved_count_pred`, `declined_count_pred`, `amount_dzd_pred`):** Computed and stored in `submission_nov_2026.csv` (`18,000` rows) but excluded from `PredictResponse`.
5. **Error status distinction (`400` vs `422`):** Invalid `bank_id`/`channel` values return `400`, whereas missing required query params return FastAPI's `422`. The Next.js API Route gateway should normalize both `400` and `422` cleanly for UI error states.
6. **Peak alerts & model health endpoints:** Operational dashboards wanting drift/alert status must authenticate (`Bearer` Viewer token) against `/monitoring/summary` and `/monitoring/alerts` via Next.js server-side API Routes (keeping `MONITORING_VIEWER_TOKEN` strictly server-side, never in client JS).
