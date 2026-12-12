"""
Live forecasting API of the local demo (FastAPI).

    GET  /health                       models loaded, data horizon, database reachable
    GET  /forecast?bank_id=&channel=   next 168 h: P10/P50/P90, normal level, peak probability, expected-peak flag + last 7 days observed
    POST /whatif                       same series with a hypothetical APPROVED declared event, compared with the current forecast
    POST /alerts/refresh               recompute every bank × channel and replace the open alerts in PostgreSQL

Reachable only from the web server on this machine (docker publishes it on 127.0.0.1). If SERVICE_TOKEN is set, every call
must send the header X-Service-Token. Run locally:  uvicorn main:app --port 8010   (from this folder)
"""
from __future__ import annotations

import os
from contextlib import asynccontextmanager

import pandas as pd
from fastapi import Depends, FastAPI, Header, HTTPException, Query
from pydantic import BaseModel, Field

import db
from engine import Engine, fl

STATE: dict = {}
CHANNELS = ["GAB", "MOBILE", "ECOMMERCE", "TPE", "GUICHET"]
IMPACT_IN = {"low": "faible", "medium": "moyen", "high": "élevé", "faible": "faible", "moyen": "moyen", "élevé": "élevé"}


@asynccontextmanager
async def lifespan(_app):
    STATE["engine"] = Engine()
    yield


app = FastAPI(title="SATIM live forecast", version="1.0", lifespan=lifespan)


def check_token(x_service_token: str | None = Header(default=None)):
    expected = os.environ.get("SERVICE_TOKEN")
    if expected and x_service_token != expected:
        raise HTTPException(status_code=401, detail="invalid service token")


def _current():
    cal, dec, banks = db.load_events()
    return STATE["engine"].compute(cal, dec), cal, dec, banks


def _series(fc, bank_id: str, channel: str) -> dict:
    f = fc.frame[(fc.frame.bank_id == bank_id) & (fc.frame.channel == channel)]
    if f.empty:
        raise HTTPException(status_code=404, detail=f"no series {bank_id} {channel} (unknown bank/channel or channel not launched)")
    h = fc.history[(fc.history.bank_id == bank_id) & (fc.history.channel == channel)]
    return {
        "bank_id": bank_id, "channel": channel, "origin": fc.origin.isoformat(), "wording": "expected volume peak",
        "historical": [{"time": t.isoformat(), "volume": None if pd.isna(v) else float(v)} for t, v in zip(h.ts, h.y)],
        "forecast": [{"time": r.ts.isoformat(), "horizon_h": int(r.horizon_h), "volume": round(float(r.p50), 1),
                      "lower_bound": round(float(r.p10), 1), "upper_bound": round(float(r.p90), 1), "normal": round(float(r.normal), 1),
                      "peak_probability": round(float(r.peak_probability), 4), "expected_peak": bool(r.expected_peak)}
                     for r in f.itertuples()],
    }


@app.get("/health")
def health():
    eng = STATE["engine"]
    try:
        _, dec, banks = db.load_events()[0:3]
        db_ok = True
    except Exception as exc:  # noqa: BLE001
        db_ok, dec, banks = f"error: {exc.__class__.__name__}", [], []
    return {"status": "ok", "data_until": eng.origin.isoformat(), "horizons": fl.HORIZONS,
            "peak_thresholds": {h: eng.manifest["peak_alert"][h]["decision_threshold"] for h in eng.manifest["peak_alert"]},
            "database": db_ok, "banks": len(banks), "declared_events": len(dec)}


@app.get("/forecast", dependencies=[Depends(check_token)])
def forecast(bank_id: str = Query(..., pattern=r"^BNK_\d{2}$"), channel: str = Query("MOBILE")):
    if channel not in CHANNELS:
        raise HTTPException(status_code=400, detail=f"channel must be one of {CHANNELS}")
    fc, *_ = _current()
    return _series(fc, bank_id, channel)


class WhatIf(BaseModel):
    bank_id: str = Field(pattern=r"^BNK_\d{2}$")
    channels: list[str] = Field(min_length=1)
    start_datetime: str
    end_datetime: str
    event_type: str = "campagne de souscription"
    impact: str = "élevé"


@app.post("/whatif", dependencies=[Depends(check_token)])
def whatif(body: WhatIf):
    chans = [c for c in body.channels if c in CHANNELS]
    impact = IMPACT_IN.get(body.impact.lower())
    if not chans or not impact:
        raise HTTPException(status_code=400, detail="channels must be valid and impact one of faible/moyen/élevé (or low/medium/high)")
    if body.event_type not in fl.make_spec(STATE["engine"].raw).dec_types:
        raise HTTPException(status_code=400, detail="event_type must be one of the dataset's declared-event types")
    cal, dec, _ = db.load_events()
    event = {"bank_id": body.bank_id, "channels": chans, "start_datetime": body.start_datetime, "end_datetime": body.end_datetime,
             "event_type": body.event_type, "impact": impact}
    base, scen = STATE["engine"].whatif(cal, dec, event)
    start, end = pd.Timestamp(body.start_datetime), pd.Timestamp(body.end_datetime)
    out = []
    for ch in chans:
        b = base.frame[(base.frame.bank_id == body.bank_id) & (base.frame.channel == ch)]
        s = scen.frame[(scen.frame.bank_id == body.bank_id) & (scen.frame.channel == ch)]
        w = (b.ts >= start) & (b.ts <= end)
        tot_b, tot_s = float(b.p50[w].sum()), float(s.p50.values[w.values].sum())
        out.append({"channel": ch, "hours_in_window": int(w.sum()), "p50_sum_current": round(tot_b, 1), "p50_sum_with_event": round(tot_s, 1),
                    "change_pct": round((tot_s / tot_b - 1) * 100, 2) if tot_b > 0 else None,
                    "expected_peak_hours_current": int(b.expected_peak[w].sum()), "expected_peak_hours_with_event": int(s.expected_peak.values[w.values].sum()),
                    "hours": [{"time": t.isoformat(), "p50_current": round(float(x), 1), "p50_with_event": round(float(z), 1),
                               "expected_peak_with_event": bool(e)}
                              for t, x, z, e in zip(b.ts[w], b.p50[w], s.p50.values[w.values], s.expected_peak.values[w.values])]})
    return {"bank_id": body.bank_id, "event": event, "note": "hypothetical approved event — nothing is stored", "channels": out}


@app.post("/alerts/refresh", dependencies=[Depends(check_token)])
def refresh_alerts():
    fc, cal, dec, banks = _current()
    alerts = STATE["engine"].build_alerts(fc, banks, dec, cal) + STATE["engine"].detect_anomalies(cal, dec)
    deleted, inserted = db.replace_open_alerts(alerts)
    kinds = pd.Series([a["alert_type"] for a in alerts]).value_counts().to_dict() if alerts else {}
    return {"origin": fc.origin.isoformat(), "replaced_open_alerts": deleted, "inserted": inserted, "by_type": kinds}


@app.get("/explain/global", dependencies=[Depends(check_token)])
def explain_global():
    try:
        return STATE["engine"].get_global_explanations()
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/explain", dependencies=[Depends(check_token)])
def explain(
    bank_id: str = Query(..., pattern=r"^BNK_\d{2}$"),
    ts: str = Query(...),
    channel: str = Query("MOBILE"),
):
    if channel not in CHANNELS:
        raise HTTPException(status_code=400, detail=f"channel must be one of {CHANNELS}")
    cal, dec, _ = db.load_events()
    try:
        return STATE["engine"].explain(cal, dec, bank_id, ts, channel)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/capacity-countdown", dependencies=[Depends(check_token)])
def capacity_countdown(bank_id: str | None = Query(default=None, pattern=r"^BNK_\d{2}$")):
    fc, _, _, banks = _current()
    try:
        return STATE["engine"].capacity_countdown(fc, banks, bank_id=bank_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/events/{event_id}/replay", dependencies=[Depends(check_token)])
def event_replay(event_id: str):
    cal, dec, _ = db.load_events()
    try:
        return STATE["engine"].event_replay(cal, dec, event_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/trust", dependencies=[Depends(check_token)])
def trust(bank_id: str | None = Query(default=None, pattern=r"^BNK_\d{2}$")):
    cal, dec, banks = db.load_events()
    try:
        return STATE["engine"].trust_score(cal, dec, banks, bank_id=bank_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/stress", dependencies=[Depends(check_token)])
def stress(bank_id: str | None = Query(default=None, pattern=r"^BNK_\d{2}$")):
    fc, cal, dec, banks = _current()
    try:
        return STATE["engine"].stress_map(fc, banks, dec, cal, bank_id=bank_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/maintenance-advice", dependencies=[Depends(check_token)])
def maintenance_advice(
    bank_id: str = Query(..., pattern=r"^BNK_\d{2}$"),
    channel: str | None = Query(default=None),
    start: str | None = Query(default=None),
    end: str | None = Query(default=None),
    duration_h: int | None = Query(default=None, ge=1, le=72),
):
    fc, cal, dec, banks = _current()
    try:
        return STATE["engine"].maintenance_advice(
            fc, banks, dec, cal, bank_id=bank_id, channel=channel, start=start, end=end, duration_h=duration_h
        )
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/outage-impact", dependencies=[Depends(check_token)])
def outage_impact(
    incident_id: int | None = Query(default=None, ge=1),
    bank_id: str | None = Query(default=None, pattern=r"^BNK_\d{2}$"),
    start: str | None = Query(default=None),
    end: str | None = Query(default=None),
    channel: str | None = Query(default=None),
):
    cal, dec, banks = db.load_events()
    if incident_id is not None:
        alert = db.get_alert(incident_id)
        if alert is None:
            raise HTTPException(status_code=404, detail=f"incident not found: {incident_id}")
        bank_id = str(alert["bank_id"])
        channel = str(alert["channel"]) if alert.get("channel") else None
        start_ts = pd.Timestamp(alert["peak_hour"])
        end_ts = pd.Timestamp(alert["incident_end"]) if alert.get("incident_end") else (start_ts + pd.Timedelta(hours=1))
        start = start_ts.isoformat()
        end = end_ts.isoformat()
    elif not (bank_id and start and end):
        raise HTTPException(status_code=400, detail="provide incident_id, or bank_id with start and end")

    try:
        return STATE["engine"].outage_impact(cal, dec, banks, bank_id=bank_id, start=start, end=end, channel=channel)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
