"""PostgreSQL access of the forecasting service — as the restricted role satim_app with the RLS context app.role = 'service'."""
from __future__ import annotations

import os
from contextlib import contextmanager

import pandas as pd
import psycopg

SERVICE_USER = "svc_forecast"


def conninfo() -> str:
    url = os.environ.get("DATABASE_URL")
    if not url:
        raise RuntimeError("DATABASE_URL is not set (postgres://satim_app:<password>@<host>:<port>/satim)")
    return url


@contextmanager
def service_tx():
    """A transaction whose session context is the forecasting service (SET LOCAL — never leaks to other sessions)."""
    with psycopg.connect(conninfo()) as conn:
        with conn.transaction():
            with conn.cursor() as cur:
                cur.execute("SELECT set_config('app.user_id', %s, true), set_config('app.role', 'service', true), "
                            "set_config('app.bank_id', '', true)", (SERVICE_USER,))
                yield cur


def _frame(cur, sql, params=None) -> pd.DataFrame:
    cur.execute(sql, params)
    cols = [d.name for d in cur.description]
    return pd.DataFrame(cur.fetchall(), columns=cols)


def load_events() -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    """(calendar events, declared events, banks) as seen by the service."""
    with service_tx() as cur:
        cal = _frame(cur, "SELECT event_id, title, category, start_datetime, end_datetime, scope, channels_concerned, expected_impact, "
                          "validation_status, confidence_level FROM calendar_events ORDER BY event_id")
        dec = _frame(cur, "SELECT declared_event_id, bank_id, title, event_type, start_datetime, end_datetime, channels_concerned, "
                          "declared_impact, visibility, validation_status, validated_at FROM declared_events ORDER BY declared_event_id")
        banks = _frame(cur, "SELECT bank_id, bank_name, capacity_tx_per_hour FROM banks ORDER BY bank_id")
    return cal, dec, banks


def replace_open_alerts(alerts: list[dict]) -> tuple[int, int]:
    """Replace the service's open alerts by the new ones (acknowledged alerts are kept as history and deduplicated). Returns (deleted, inserted)."""
    cols = ["bank_id", "channel", "alert_type", "priority", "horizon_h", "peak_hour", "forecast_p50", "forecast_p90", "normal_level",
            "peak_probability", "message", "reason", "suggested_action", "incident_scope", "incident_end"]
    inserted = 0
    with service_tx() as cur:
        cur.execute("DELETE FROM alerts WHERE status = 'open'")
        deleted = cur.rowcount
        cur.execute("SELECT bank_id, channel, alert_type, peak_hour FROM alerts WHERE status = 'acknowledged'")
        acked = {(r[0], r[1], r[2], pd.Timestamp(r[3]).isoformat()) for r in cur.fetchall()}
        for a in alerts:
            key = (a["bank_id"], a["channel"], a["alert_type"], pd.Timestamp(a["peak_hour"]).isoformat())
            if key in acked:
                continue
            cur.execute(f"INSERT INTO alerts ({', '.join(cols)}) VALUES ({', '.join(['%s'] * len(cols))})", [a.get(c) for c in cols])
            inserted += 1
    return deleted, inserted


def get_alert(alert_id: int) -> dict | None:
    """Fetch a single alert row under the service context (used for /outage-impact?incident_id=..)."""
    with service_tx() as cur:
        cur.execute(
            "SELECT alert_id, bank_id, channel, alert_type, priority, horizon_h, peak_hour, incident_end, incident_scope, "
            "forecast_p50, forecast_p90, normal_level, message, reason FROM alerts WHERE alert_id = %s",
            (alert_id,),
        )
        row = cur.fetchone()
        if row is None:
            return None
        cols = [d.name for d in cur.description]
        return dict(zip(cols, row))
