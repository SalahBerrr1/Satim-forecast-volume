# Live forecasting API

This small FastAPI service is what the web app calls in the local demo. It serves the models saved by the forecasting study (`../../02_forecasting_model/models_final/` and `manifest.json`), and it reads events from the local PostgreSQL database. So an event approved in the web app changes the forecast, while a pending or rejected event never does. It needs no PyTorch: it only loads LightGBM models.

| Endpoint | Returns |
|---|---|
| `GET /health` | Models loaded, data horizon, database status, peak thresholds |
| `GET /forecast?bank_id=BNK_01&channel=MOBILE` | The next 168 h: P50 with a calibrated P10–P90 band, the normal level, the peak probability and the *expected volume peak* flag, plus the last 7 days observed |
| `POST /whatif` | The same bank with a hypothetical **approved** declared event, compared with the current forecast. Nothing is stored. |
| `GET /explain?bank_id=BNK_01&ts=...&channel=MOBILE` | Plain-language factor contributions (TreeSHAP via `pred_contrib=True`) for a forecast hour |
| `GET /explain/global` | Precomputed global explainability summary, business effects, and trust checks from Part 4 |
| `GET /capacity-countdown` | First hour where bank-wide P50 crosses 90% of `capacity_tx_per_hour`, P90 crossing share, and `alert_triggered` when within `CAPACITY_COUNTDOWN_LEAD_HOURS` (default `48` h) |
| `GET /events/{event_id}/replay` | Actual vs with-event forecast vs without-event baseline over a past approved event window |
| `GET /trust` | Rolling 7-day +24 h backtest error (WAPE %), band coverage %, and prior-7-day trend per bank |
| `GET /stress` | 168-hour bank-wide P50/P90 capacity share per bank |
| `GET /maintenance-advice` | Scores a requested maintenance window against the 168 h P90 forecast, expected volume peaks, capacity, and approved events, and returns 3 quieter peak-free alternatives |
| `GET /outage-impact` | Backtests an outage window (`incident_id` or `bank_id`+`start`+`end`) to report transactions not processed (P50 with P10–P90 range), value at risk in DZD (from `amount_dzd`), and empirical post-outage catch-up wave |
| `POST /alerts/refresh` | Recomputes every bank × channel, then replaces open alerts in PostgreSQL: *expected volume peak*, *capacity watch* (P90 ≥ 80% plus P50 90% countdown within `CAPACITY_COUNTDOWN_LEAD_HOURS` = `48` h, deduplicated), and *unexpected drop* / *unexpected surge* anomalies over the last 24 h (using +1 h CQR bounds with a `0.25` `log1p` margin calibrated on Sep–Oct 2026 history: `31/36,422` hours = **0.09%** ≤ 2% cap). Co-occurring anomalies are clustered across banks/channels into 4 scope diagnoses: **Network-wide** (`DIAG_NETWORK_BANK_SHARE = 0.60` + ≥ 2 channels), **One channel** (`DIAG_ONE_CHANNEL_BANK_SHARE = 0.40` on 1 channel), **One bank** (`DIAG_ONE_BANK_MIN_CHANNELS = 2` on 1 bank), and **One bank, one channel**. Validated on all historical `incident_baisse` windows in `peak_labels_train.csv`: detected **12/12** labelled outage rows (**7/7** distinct windows) with **0 h** delay. Empirically measured recovery across those **12** labelled outage series (`7` distinct windows) shows a median catch-up wave of **1.285×** lost volume (range `0.424×`–`1.754×`) over a median **3 h** recovery window (peaking `+1 h` post-restoration). |

**How a forecast is made**

- **One model per lead time:** +1 h uses the H=1 model, +2…24 h the H=24 model, and +25…168 h the H=168 model. A seed bag is used where Part 2 adopted it.
- **Uncertainty band:** P10 and P90 come from LightGBM quantile models, moved to the final P50 in log space, then widened or narrowed per channel by the conformal (CQR) offsets.
- **Peak flag:** the peak classifier's mean probability compared with the validated threshold (0.89 / 0.90 / 0.89).
- **Which events count:**
  - calendar events count with their status weight (confirmé 1, estimé 0.5, proposé 0);
  - declared events count only when approved, and only in their own bank's features.

**Access.**

- **Database:** the service connects as the restricted database role `satim_app`, with the context `app.role = 'service'`, so PostgreSQL Row Level Security still applies to it.
- **Network:** it is published only on `127.0.0.1`.
- **Token:** if `SERVICE_TOKEN` is set, every call must send the header `X-Service-Token`. The web server sends it; the browser never calls this service.

**Run**

- **With Docker (recommended):** `docker compose up -d --build` from `deliverables/`. See `deliverables/README.md` §0.
- **Without Docker:** `pip install -r requirements.txt`, set `DATABASE_URL`, then run `uvicorn main:app --port 8010` from this folder.

**Tests:** `python -m pytest -q` runs the live API test suite (health, forecast, what-if, alert refresh + deduplication, service token, explain, global explain, capacity countdown, event replay, trust, anomaly scope diagnosis, stress map, maintenance advice, outage impact, and countdown lead-time alerts). Requires the local database and `DATABASE_URL` (run with `SERVICE_TOKEN` unset).
