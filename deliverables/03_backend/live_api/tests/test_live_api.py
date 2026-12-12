"""API tests of the live forecasting service. They need the local database (docker compose up -d db, migrations + seed)
and DATABASE_URL; without it they are skipped.  Run from deliverables/03_backend/live_api:  python -m pytest -q tests"""
from __future__ import annotations

import os
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL not set — local database required")


@pytest.fixture(scope="module")
def client():
    from fastapi.testclient import TestClient
    import main
    with TestClient(main.app) as c:
        yield c


def test_health(client):
    r = client.get("/health")
    assert r.status_code == 200
    body = r.json()
    assert body["database"] is True and body["banks"] == 5
    assert set(body["peak_thresholds"]) == {"+1h", "+24h", "+168h"}


def test_forecast_shape_and_band(client):
    r = client.get("/forecast", params={"bank_id": "BNK_01", "channel": "MOBILE"})
    assert r.status_code == 200
    body = r.json()
    assert body["wording"] == "expected volume peak"
    fc = body["forecast"]
    assert len(fc) == 168 and [p["horizon_h"] for p in fc] == list(range(1, 169))
    assert all(p["lower_bound"] <= p["volume"] <= p["upper_bound"] for p in fc)
    assert all(0 <= p["peak_probability"] <= 1 for p in fc)
    assert len(body["historical"]) == 168


def test_forecast_rejects_bad_input(client):
    assert client.get("/forecast", params={"bank_id": "BNK_01", "channel": "FAX"}).status_code == 400
    assert client.get("/forecast", params={"bank_id": "DROP TABLE", "channel": "MOBILE"}).status_code == 422
    assert client.get("/forecast", params={"bank_id": "BNK_09", "channel": "MOBILE"}).status_code == 404


def test_whatif_raises_own_bank_only(client):
    body = {"bank_id": "BNK_01", "channels": ["MOBILE", "ECOMMERCE"], "start_datetime": "2026-11-03T08:00:00+01:00",
            "end_datetime": "2026-11-04T22:00:00+01:00", "event_type": "campagne de souscription", "impact": "high"}
    r = client.post("/whatif", json=body)
    assert r.status_code == 200
    for ch in r.json()["channels"]:
        assert ch["hours_in_window"] == 39
        assert ch["p50_sum_with_event"] > ch["p50_sum_current"]          # an approved high-impact campaign raises the forecast
    # the scenario is never stored: the current forecast is unchanged afterwards
    a = client.get("/forecast", params={"bank_id": "BNK_01", "channel": "MOBILE"}).json()["forecast"]
    b = client.get("/forecast", params={"bank_id": "BNK_01", "channel": "MOBILE"}).json()["forecast"]
    assert a == b


def test_whatif_validation(client):
    bad = {"bank_id": "BNK_01", "channels": ["MOBILE"], "start_datetime": "2026-11-03T08:00:00+01:00",
           "end_datetime": "2026-11-03T20:00:00+01:00", "event_type": "not a type", "impact": "high"}
    assert client.post("/whatif", json=bad).status_code == 400


def test_alerts_refresh_writes_postgres(client):
    r = client.post("/alerts/refresh")
    assert r.status_code == 200
    body = r.json()
    assert body["inserted"] > 0 and set(body["by_type"]) <= {"expected volume peak", "capacity watch", "unexpected drop", "unexpected surge"}
    import db
    with db.service_tx() as cur:
        cur.execute("SELECT count(*), count(*) FILTER (WHERE alert_type = 'expected volume peak') FROM alerts WHERE status = 'open'")
        total, peaks = cur.fetchone()
    assert total == body["inserted"] and peaks == body["by_type"].get("expected volume peak", 0)
    # refreshing again replaces the open alerts instead of duplicating them
    again = client.post("/alerts/refresh").json()
    assert again["replaced_open_alerts"] == body["inserted"] and again["inserted"] == body["inserted"]


def test_service_token_enforced(client, monkeypatch):
    monkeypatch.setenv("SERVICE_TOKEN", "test-token")
    assert client.get("/forecast", params={"bank_id": "BNK_01", "channel": "MOBILE"}).status_code == 401
    ok = client.get("/forecast", params={"bank_id": "BNK_01", "channel": "MOBILE"}, headers={"X-Service-Token": "test-token"})
    assert ok.status_code == 200


def test_explain_shape_and_additivity(client):
    fc = client.get("/forecast", params={"bank_id": "BNK_01", "channel": "MOBILE"}).json()["forecast"]
    for idx in (0, 23, 100):
        ts = fc[idx]["time"]
        r = client.get("/explain", params={"bank_id": "BNK_01", "channel": "MOBILE", "ts": ts})
        assert r.status_code == 200
        body = r.json()
        assert body["bank_id"] == "BNK_01" and body["channel"] == "MOBILE"
        assert 3 <= len(body["factors"]) <= 5
        assert abs(body["contributions_sum_log1p"] - body["prediction_log1p"]) < 1e-4
        assert abs(body["all_factors_sum_log1p"] - body["prediction_log1p"]) < 1e-3
        assert abs(body["prediction_from_contribs"] - body["volume"]) / max(body["volume"], 1.0) < 0.05
        assert body["lower_bound"] <= body["volume"] <= body["upper_bound"]
        assert isinstance(body["summary"], str) and len(body["summary"]) > 10


def test_explain_rejects_bad_input(client):
    assert client.get("/explain", params={"bank_id": "BNK_01", "channel": "FAX", "ts": "2026-11-01T00:00:00+01:00"}).status_code == 400
    assert client.get("/explain", params={"bank_id": "DROP TABLE", "channel": "MOBILE", "ts": "2026-11-01T00:00:00+01:00"}).status_code == 422
    assert client.get("/explain", params={"bank_id": "BNK_09", "channel": "MOBILE", "ts": "2026-11-01T00:00:00+01:00"}).status_code == 404
    assert client.get("/explain", params={"bank_id": "BNK_01", "channel": "MOBILE", "ts": "not-a-timestamp"}).status_code == 400
    assert client.get("/explain", params={"bank_id": "BNK_01", "channel": "MOBILE", "ts": "2026-01-01T00:00:00+01:00"}).status_code == 404


def test_capacity_countdown_shape(client):
    r_all = client.get("/capacity-countdown")
    assert r_all.status_code == 200
    body = r_all.json()
    assert len(body["banks"]) == 5
    for b in body["banks"]:
        assert b["likelihood"] in {"low", "medium", "high"}
        assert 0 <= b["p90_crossing_share"] <= 1
    r_one = client.get("/capacity-countdown", params={"bank_id": "BNK_01"})
    assert r_one.status_code == 200
    assert len(r_one.json()["banks"]) == 1 and r_one.json()["banks"][0]["bank_id"] == "BNK_01"
    assert client.get("/capacity-countdown", params={"bank_id": "BNK_99"}).status_code == 404


def test_event_replay_past_with_and_without_actuals(client):
    # DEC_0012: Sep 2026 approved event inside transactions_hourly_train
    r_ok = client.get("/events/DEC_0012/replay")
    assert r_ok.status_code == 200
    b_ok = r_ok.json()
    assert b_ok["available"] is True and len(b_ok["hours"]) > 0
    assert "actual_extra" in b_ok and "predicted_extra" in b_ok and "error_pct" in b_ok

    # DEC_0014: Nov 2026 approved event after train horizon (no actuals loaded)
    r_empty = client.get("/events/DEC_0014/replay")
    assert r_empty.status_code == 200
    b_empty = r_empty.json()
    assert b_empty["available"] is False and "actual volumes" in b_empty["reason"]

    # Unknown event -> 404
    assert client.get("/events/DEC_9999/replay").status_code == 404


def test_factor_map_identical_and_complete():
    import json
    import engine
    import explain_lib as xl

    assert engine.FEATURE_FACTOR_MAP == xl.FEATURE_FACTOR_MAP
    manifest = json.loads((engine.MODELS_DIR / "manifest.json").read_text(encoding="utf-8"))
    for h in (1, 24, 168):
        cols = manifest["horizons"][f"+{h}h"]["feature_columns"]
        missing = [c for c in cols if c not in engine.FEATURE_FACTOR_MAP]
        assert missing == [], f"missing factor mapping for +{h}h: {missing}"


def test_explain_global_and_auth(client, monkeypatch):
    r = client.get("/explain/global")
    assert r.status_code == 200
    body = r.json()
    assert set(body["horizons"]) == {"+1h", "+24h", "+168h"}
    assert len(body["business_effects"]) >= 3
    assert len(body["trust_checks"]) >= 5

    monkeypatch.setenv("SERVICE_TOKEN", "test-token")
    assert client.get("/explain/global").status_code == 401
    assert client.get("/explain/global", headers={"X-Service-Token": "wrong"}).status_code == 401
    assert client.get("/explain/global", headers={"X-Service-Token": "test-token"}).status_code == 200


def test_trust_score_shape(client):
    r_all = client.get("/trust")
    assert r_all.status_code == 200
    body = r_all.json()
    assert len(body["banks"]) == 5
    for b in body["banks"]:
        assert b["label"] in {"Good", "Fair", "Watch"}
        assert b["trend"] in {"better", "worse", "stable"}
        assert 0 <= b["coverage_pct"] <= 100
        assert b["hours"] > 0 and b["prev_hours"] > 0
        assert len(b["channels"]) == 5
    r_one = client.get("/trust", params={"bank_id": "BNK_01"})
    assert r_one.status_code == 200
    assert len(r_one.json()["banks"]) == 1 and r_one.json()["banks"][0]["bank_id"] == "BNK_01"
    assert client.get("/trust", params={"bank_id": "BNK_99"}).status_code == 404


def test_anomaly_detection_drop_normal_and_dedup(client):
    import pandas as pd
    import db
    import main

    eng = main.STATE["engine"]
    cal, dec, _ = db.load_events()

    # Normal data (no anomalies on the clean trailing 24h of the dataset)
    normal_anoms = eng.detect_anomalies(cal, dec)
    assert normal_anoms == []

    # Injected 2-hour drop on BNK_01 MOBILE in the last 24h -> 1 grouped incident
    p_mod = eng.panel.copy()
    p_ts = pd.to_datetime(p_mod.ts, utc=True).dt.tz_convert("+01:00")
    inj = (p_mod.bank_id.astype(str) == "BNK_01") & (p_mod.channel.astype(str) == "MOBILE") & (p_ts >= eng.origin - pd.Timedelta(hours=3)) & (p_ts <= eng.origin - pd.Timedelta(hours=2))
    assert inj.sum() == 2
    p_mod.loc[inj, "y"] = 2.0
    anoms = eng.detect_anomalies(cal, dec, panel_override=p_mod)
    drops = [a for a in anoms if a["bank_id"] == "BNK_01" and a["channel"] == "MOBILE" and a["alert_type"] == "unexpected drop"]
    assert len(drops) == 1
    assert drops[0]["normal_level"] < drops[0]["forecast_p50"]

    # Re-running /alerts/refresh does not duplicate open alerts
    r1 = client.post("/alerts/refresh").json()
    r2 = client.post("/alerts/refresh").json()
    assert r1["inserted"] == r2["inserted"] and r2["replaced_open_alerts"] == r1["inserted"]


def test_stress_map_shape(client):
    r_all = client.get("/stress")
    assert r_all.status_code == 200
    body = r_all.json()
    assert len(body["banks"]) == 5
    assert len(body["hours"]) == 168
    for b in body["banks"]:
        assert len(b["hours"]) == 168
        assert b["capacity_tx_per_hour"] > 0
        assert all(c["p50"] <= c["p90"] for c in b["hours"])
    r_one = client.get("/stress", params={"bank_id": "BNK_01"})
    assert r_one.status_code == 200 and len(r_one.json()["banks"]) == 1
    assert client.get("/stress", params={"bank_id": "BNK_99"}).status_code == 404


def test_anomaly_scope_diagnosis():
    import pandas as pd
    import db
    import main

    eng = main.STATE["engine"]
    cal, dec, _ = db.load_events()
    ts_target = eng.origin - pd.Timedelta(hours=2)
    p_ts = pd.to_datetime(eng.panel.ts, utc=True).dt.tz_convert("+01:00")

    # 1. One bank, one channel
    p1 = eng.panel.copy()
    p1.loc[(p1.bank_id.astype(str) == "BNK_01") & (p1.channel.astype(str) == "MOBILE") & (p_ts == ts_target), "y"] = 1.0
    a1 = eng.detect_anomalies(cal, dec, panel_override=p1)
    assert any(a["bank_id"] == "BNK_01" and a["incident_scope"] == "One bank, one channel" for a in a1)

    # 2. One bank, multiple channels
    p2 = eng.panel.copy()
    p2.loc[(p2.bank_id.astype(str) == "BNK_03") & (p2.channel.astype(str).isin(["GAB", "MOBILE"])) & (p_ts == ts_target), "y"] = 1.0
    a2 = eng.detect_anomalies(cal, dec, panel_override=p2)
    assert len(a2) >= 2 and all(a["incident_scope"] == "One bank" for a in a2)

    # 3. One channel across multiple banks
    p3 = eng.panel.copy()
    p3.loc[(p3.bank_id.astype(str).isin(["BNK_01", "BNK_02", "BNK_03"])) & (p3.channel.astype(str) == "GAB") & (p_ts == ts_target), "y"] = 1.0
    a3 = eng.detect_anomalies(cal, dec, panel_override=p3)
    assert len(a3) >= 3 and all(a["incident_scope"] == "One channel" for a in a3)

    # 4. Network-wide across banks and channels
    p4 = eng.panel.copy()
    p4.loc[(p4.bank_id.astype(str).isin(["BNK_01", "BNK_02", "BNK_03", "BNK_04"])) & (p4.channel.astype(str).isin(["GAB", "MOBILE"])) & (p_ts == ts_target), "y"] = 1.0
    a4 = eng.detect_anomalies(cal, dec, panel_override=p4)
    assert len(a4) >= 6 and all(a["incident_scope"] == "Network-wide" for a in a4)


def test_maintenance_advice_peak_warning_and_safe_suggestions(client):
    import pandas as pd
    import db
    import main

    eng = main.STATE["engine"]
    cal, dec, _ = db.load_events()
    fc = eng.compute(cal, dec)
    peak_rows = fc.frame[(fc.frame.bank_id == "BNK_01") & (fc.frame.channel == "MOBILE") & fc.frame.expected_peak]
    # Pick a peak hour (or highest P90 hour if no peak exists on default events)
    target_row = peak_rows.iloc[0] if not peak_rows.empty else fc.frame[(fc.frame.bank_id == "BNK_01") & (fc.frame.channel == "MOBILE")].sort_values("p90", ascending=False).iloc[0]
    t0 = pd.Timestamp(target_row.ts).tz_convert("+01:00")
    t1 = t0 + pd.Timedelta(hours=2)

    r = client.get("/maintenance-advice", params={
        "bank_id": "BNK_01",
        "channel": "MOBILE",
        "start": t0.isoformat(),
        "end": t1.isoformat(),
    })
    assert r.status_code == 200
    body = r.json()
    assert body["bank_id"] == "BNK_01"
    assert body["requested"]["in_horizon"] is True
    if not peak_rows.empty:
        assert body["requested"]["has_expected_peak"] is True
        assert body["requested"]["warning"] is not None

    # Suggestions must avoid expected_peak hours and approved declared events
    f_ch = fc.frame[(fc.frame.bank_id == "BNK_01") & (fc.frame.channel == "MOBILE")].copy()
    f_ch["ts"] = pd.to_datetime(f_ch.ts, utc=True).dt.tz_convert("+01:00")
    peak_set = set(f_ch[f_ch.expected_peak].ts)
    dec_app = dec[(dec.validation_status == "approuvé") & (dec.bank_id == "BNK_01")]
    for s in body["suggestions"]:
        s0 = pd.Timestamp(s["start"]).tz_convert("+01:00")
        s1 = pd.Timestamp(s["end"]).tz_convert("+01:00")
        assert all(not (s0 <= pt < s1) for pt in peak_set)
        for ev in dec_app.itertuples():
            ch_list = [c.strip() for c in str(ev.channels_concerned).split(",")]
            if "MOBILE" in ch_list:
                e0 = pd.Timestamp(ev.start_datetime).tz_convert("+01:00")
                e1 = pd.Timestamp(ev.end_datetime).tz_convert("+01:00")
                assert e1 < s0 or e0 >= s1

    assert client.get("/maintenance-advice", params={"bank_id": "BNK_99"}).status_code == 404
    assert client.get("/maintenance-advice", params={"bank_id": "BNK_01", "channel": "BAD"}).status_code == 400


def test_outage_impact_synthetic_and_normal(client):
    import pandas as pd
    import db
    import main

    eng = main.STATE["engine"]
    cal, dec, banks = db.load_events()
    t0 = eng.origin - pd.Timedelta(hours=4)
    t1 = t0 + pd.Timedelta(hours=2)

    # Normal window (no synthetic drop) -> lost transactions near 0 relative to normal volume
    normal_rep = eng.outage_impact(cal, dec, banks, bank_id="BNK_01", start=t0.isoformat(), end=t1.isoformat(), channel="MOBILE")
    assert normal_rep["available"] is True
    assert normal_rep["transactions_lost"] <= normal_rep["expected_tx_p50"] * 0.15

    # Inject outage drop on BNK_01 MOBILE for [t0, t1)
    p_mod = eng.panel.copy()
    p_ts = pd.to_datetime(p_mod.ts, utc=True).dt.tz_convert("+01:00")
    mask = (p_mod.bank_id.astype(str) == "BNK_01") & (p_mod.channel.astype(str) == "MOBILE") & (p_ts >= t0) & (p_ts < t1)
    assert mask.sum() == 2
    orig_sum = float(p_mod.loc[mask, "y"].sum())
    p_mod.loc[mask, "y"] = 0.0
    drop_rep = eng.outage_impact(cal, dec, banks, bank_id="BNK_01", start=t0.isoformat(), end=t1.isoformat(), channel="MOBILE", panel_override=p_mod)
    assert drop_rep["available"] is True
    assert drop_rep["transactions_lost"] == pytest.approx(drop_rep["expected_tx_p50"], abs=1.0)
    assert drop_rep["transactions_lost"] > orig_sum * 0.7
    assert drop_rep["value_at_risk_dzd"] is not None and drop_rep["value_at_risk_dzd"] > 0
    assert drop_rep["catchup"]["available"] is True

    # Endpoint validation
    r_ok = client.get("/outage-impact", params={"bank_id": "BNK_01", "start": t0.isoformat(), "end": t1.isoformat(), "channel": "MOBILE"})
    assert r_ok.status_code == 200
    assert client.get("/outage-impact", params={"bank_id": "BNK_99", "start": t0.isoformat(), "end": t1.isoformat()}).status_code == 404
    assert client.get("/outage-impact", params={"incident_id": 99999999}).status_code == 404


def test_capacity_countdown_alert_and_dedup(client, monkeypatch):
    import db
    import engine
    import main

    eng = main.STATE["engine"]
    cal, dec, banks = db.load_events()
    # Lower capacity on BNK_01 in memory so a P50 >= 90% crossing occurs within 24 hours
    banks_low = banks.copy()
    banks_low.loc[banks_low.bank_id == "BNK_01", "capacity_tx_per_hour"] = 100.0
    fc = eng.compute(cal, dec)
    cd = eng.capacity_countdown(fc, banks_low, bank_id="BNK_01", lead_time_hours=48)
    assert cd["lead_time_hours"] == 48
    assert cd["banks"][0]["alert_triggered"] is True

    monkeypatch.setattr(engine, "CAPACITY_COUNTDOWN_LEAD_HOURS", 48)
    alerts = eng.build_alerts(fc, banks_low, dec, cal)
    cap_alerts = [a for a in alerts if a["bank_id"] == "BNK_01" and a["alert_type"] == "capacity watch" and a["peak_hour"] == cd["banks"][0]["crossing_ts"]]
    assert len(cap_alerts) == 1
    assert "on-call" in cap_alerts[0]["reason"].lower()

    # Re-running alerts refresh still stays deduplicated
    r1 = client.post("/alerts/refresh").json()
    r2 = client.post("/alerts/refresh").json()
    assert r1["inserted"] == r2["inserted"]
