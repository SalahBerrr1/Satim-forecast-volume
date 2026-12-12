# Live forecasting API

This small FastAPI service is what the web app calls in the local demo. It serves the models saved by the forecasting study (`../../02_forecasting_model/models_final/` and `manifest.json`), and it reads events from the local PostgreSQL database. So an event approved in the web app changes the forecast, while a pending or rejected event never does. It needs no PyTorch: it only loads LightGBM models.

| Endpoint | Returns |
|---|---|
| `GET /health` | Models loaded, data horizon, database status, peak thresholds |
| `GET /forecast?bank_id=BNK_01&channel=MOBILE` | The next 168 h: P50 with a calibrated P10–P90 band, the normal level, the peak probability and the *expected volume peak* flag, plus the last 7 days observed |
| `POST /whatif` | The same bank with a hypothetical **approved** declared event, compared with the current forecast. Nothing is stored. |
| `POST /alerts/refresh` | Recomputes every bank × channel, then replaces the open alerts in PostgreSQL: *expected volume peak* alerts from the peak classifier, and a *capacity watch* when the bank-wide P90 reaches 80% of `capacity_tx_per_hour` |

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

**Tests:** `python -m pytest -q tests` runs 7 checks: health, forecast shape and band order, input validation, what-if, alert refresh in PostgreSQL, and the service token. They need the local database and `DATABASE_URL`.
