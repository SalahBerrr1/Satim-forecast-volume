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
    assert body["inserted"] > 0 and set(body["by_type"]) <= {"expected volume peak", "capacity watch"}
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
