"""Portable SQLite storage schema with WAL mode, single-champion constraint, and BEGIN IMMEDIATE."""

from __future__ import annotations

import json
import sqlite3
import time
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Iterator, List, Optional


def utc_now_iso() -> str:
    """Return current UTC timestamp formatted in ISO-8601 seconds."""
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


@dataclass(frozen=True)
class MonitoringPaths:
    """Portable filesystem locations for monitoring DB, challengers, ingestion, and active pointer."""

    backend_dir: Path
    monitoring_dir: Path
    db_path: Path
    challengers_dir: Path
    ingestion_dir: Path
    reports_dir: Path
    active_pointer_path: Path


def resolve_monitoring_paths(
    backend_dir: Optional[Path | str] = None,
    monitoring_dir: Optional[Path | str] = None,
    challengers_dir: Optional[Path | str] = None,
    ingestion_dir: Optional[Path | str] = None,
) -> MonitoringPaths:
    """Resolve portable monitoring paths relative to `backend/`."""
    b_dir = Path(backend_dir).resolve() if backend_dir else Path(__file__).resolve().parents[2]
    m_dir = Path(monitoring_dir).resolve() if monitoring_dir else (b_dir / "artifacts" / "monitoring")
    if challengers_dir:
        c_dir = Path(challengers_dir).resolve()
    elif monitoring_dir:
        c_dir = m_dir.parent / "challengers"
    else:
        c_dir = b_dir / "artifacts" / "challengers"
    if ingestion_dir:
        i_dir = Path(ingestion_dir).resolve()
    elif monitoring_dir:
        i_dir = m_dir.parent / "ingestion"
    else:
        i_dir = b_dir / "data" / "ingestion"
    return MonitoringPaths(
        backend_dir=b_dir,
        monitoring_dir=m_dir,
        db_path=m_dir / "monitoring.db",
        challengers_dir=c_dir,
        ingestion_dir=i_dir,
        reports_dir=b_dir / "reports",
        active_pointer_path=m_dir / "active_champion.json",
    )


SCHEMA_SQL = """
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS model_registry (
    version_id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    data_cutoff TEXT NOT NULL,
    config_json TEXT NOT NULL,
    model_family TEXT NOT NULL,
    validation_metrics_json TEXT NOT NULL,
    segment_metrics_json TEXT NOT NULL,
    artifact_path TEXT NOT NULL,
    artifact_checksum_sha256 TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('champion', 'challenger', 'pending_approval', 'rejected', 'archived')),
    is_protected INTEGER NOT NULL DEFAULT 0,
    notes TEXT NOT NULL DEFAULT ''
);

-- Database-enforced invariant: at most one active champion may exist at any time
CREATE UNIQUE INDEX IF NOT EXISTS idx_single_active_champion
    ON model_registry (status)
    WHERE status = 'champion';

CREATE TABLE IF NOT EXISTS forecast_records (
    forecast_id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    target_timestamp TEXT NOT NULL,
    origin_timestamp TEXT NOT NULL,
    bank_id TEXT NOT NULL,
    channel TEXT NOT NULL,
    horizon_hours INTEGER NOT NULL,
    model_version TEXT NOT NULL,
    tx_count_pred REAL NOT NULL,
    tx_count_p10 REAL NOT NULL,
    tx_count_p50 REAL NOT NULL,
    tx_count_p90 REAL NOT NULL,
    approved_count_pred REAL,
    declined_count_pred REAL,
    amount_dzd_pred REAL,
    source_type TEXT NOT NULL DEFAULT 'real' CHECK (source_type IN ('real', 'synthetic_demo')),
    ingested_at TEXT NOT NULL,
    UNIQUE(model_version, bank_id, channel, target_timestamp, source_type)
);

CREATE TABLE IF NOT EXISTS actual_records (
    actual_id INTEGER PRIMARY KEY AUTOINCREMENT,
    target_timestamp TEXT NOT NULL,
    original_timestamp TEXT NOT NULL DEFAULT '',
    bank_id TEXT NOT NULL,
    channel TEXT NOT NULL,
    tx_count REAL,
    approved_count REAL,
    declined_count REAL,
    amount_dzd REAL,
    available_at TEXT NOT NULL,
    is_missing INTEGER NOT NULL DEFAULT 0,
    is_synthetic INTEGER NOT NULL DEFAULT 0,
    source TEXT NOT NULL DEFAULT 'csv_adapter',
    ingested_at TEXT NOT NULL,
    UNIQUE(bank_id, channel, target_timestamp, is_synthetic)
);

CREATE TABLE IF NOT EXISTS evaluation_runs (
    eval_id TEXT PRIMARY KEY,
    run_at TEXT NOT NULL,
    evaluation_period TEXT NOT NULL,
    model_version TEXT NOT NULL,
    data_scope TEXT NOT NULL CHECK (data_scope IN ('real', 'synthetic_demo')),
    n_matched_rows INTEGER NOT NULL,
    n_missing_actuals INTEGER NOT NULL,
    n_zero_actuals INTEGER NOT NULL,
    metrics_overall_json TEXT NOT NULL,
    metrics_by_horizon_json TEXT NOT NULL,
    metrics_by_bank_json TEXT NOT NULL,
    metrics_by_channel_json TEXT NOT NULL,
    secondary_targets_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS drift_reports (
    report_id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    data_scope TEXT NOT NULL CHECK (data_scope IN ('real', 'synthetic_demo')),
    reference_window TEXT NOT NULL,
    current_window TEXT NOT NULL,
    feature_drift_json TEXT NOT NULL,
    volume_drift_json TEXT NOT NULL,
    performance_drift_json TEXT NOT NULL,
    data_quality_issues_json TEXT NOT NULL,
    overall_severity TEXT NOT NULL CHECK (overall_severity IN ('ok', 'warning', 'critical', 'insufficient_data'))
);

CREATE TABLE IF NOT EXISTS alerts (
    alert_id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    severity TEXT NOT NULL CHECK (severity IN ('info', 'warning', 'critical')),
    category TEXT NOT NULL CHECK (category IN ('feature_drift', 'volume_drift', 'performance_degradation', 'data_quality')),
    bank_id TEXT NOT NULL DEFAULT 'ALL',
    channel TEXT NOT NULL DEFAULT 'ALL',
    horizon_hours INTEGER,
    metric_name TEXT NOT NULL,
    metric_value REAL,
    threshold REAL,
    sample_size INTEGER NOT NULL DEFAULT 0,
    message TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged', 'resolved'))
);

CREATE TABLE IF NOT EXISTS retraining_requests (
    request_id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    triggered_by TEXT NOT NULL,
    reason TEXT NOT NULL,
    recommendation_json TEXT NOT NULL,
    new_valid_rows INTEGER NOT NULL DEFAULT 0,
    min_required_rows INTEGER NOT NULL DEFAULT 0,
    data_sufficient INTEGER NOT NULL DEFAULT 0,
    challenger_version_id TEXT,
    status TEXT NOT NULL CHECK (
        status IN (
            'recommended',
            'blocked_insufficient_data',
            'training',
            'evaluated',
            'pending_approval',
            'approved_promoted',
            'rejected',
            'failed'
        )
    ),
    comparison_report_json TEXT,
    approved_by TEXT,
    decision_reason TEXT,
    decided_at TEXT
);

CREATE TABLE IF NOT EXISTS audit_trail (
    audit_id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_time TEXT NOT NULL,
    action_type TEXT NOT NULL,
    actor TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    details_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_fcst_lookup
    ON forecast_records (source_type, model_version, bank_id, channel, target_timestamp);

CREATE INDEX IF NOT EXISTS idx_actual_lookup
    ON actual_records (is_synthetic, bank_id, channel, target_timestamp);
"""


class MonitoringStore:
    """Thread/process-safe SQLite store with WAL mode and explicit BEGIN IMMEDIATE locking."""

    def __init__(self, paths: Optional[MonitoringPaths] = None) -> None:
        self.paths = paths or resolve_monitoring_paths()
        self.paths.monitoring_dir.mkdir(parents=True, exist_ok=True)
        self.paths.challengers_dir.mkdir(parents=True, exist_ok=True)
        self.paths.ingestion_dir.mkdir(parents=True, exist_ok=True)
        self.initialize_schema()

    def _open_connection(self, isolation_level: Optional[str] = "") -> sqlite3.Connection:
        conn = sqlite3.connect(
            str(self.paths.db_path),
            timeout=30.0,
            isolation_level=isolation_level,
            check_same_thread=False,
        )
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA busy_timeout = 5000;")
        conn.execute("PRAGMA foreign_keys = ON;")
        return conn

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        conn = self._open_connection(isolation_level="")
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    @contextmanager
    def connect_immediate(self, max_retries: int = 5) -> Iterator[sqlite3.Connection]:
        """Acquire exclusive SQLite write lock (`BEGIN IMMEDIATE`) before any read-then-write mutation."""
        conn = self._open_connection(isolation_level=None)
        try:
            attempt = 0
            while True:
                try:
                    conn.execute("BEGIN IMMEDIATE")
                    break
                except sqlite3.OperationalError as exc:
                    if "locked" in str(exc).lower() and attempt < max_retries:
                        attempt += 1
                        time.sleep(0.05 * attempt)
                        continue
                    raise
            yield conn
            conn.execute("COMMIT")
        except Exception:
            try:
                if conn.in_transaction:
                    conn.execute("ROLLBACK")
            except sqlite3.Error:
                pass
            raise
        finally:
            conn.close()

    def initialize_schema(self) -> None:
        conn = self._open_connection(isolation_level="")
        try:
            conn.execute("PRAGMA journal_mode = WAL;")
            conn.execute("PRAGMA synchronous = NORMAL;")
            conn.executescript(SCHEMA_SQL)
            # Idempotent column migration for existing DBs missing `original_timestamp`
            cols = {r["name"] for r in conn.execute("PRAGMA table_info(actual_records)").fetchall()}
            if "original_timestamp" not in cols:
                conn.execute("ALTER TABLE actual_records ADD COLUMN original_timestamp TEXT NOT NULL DEFAULT ''")
            conn.commit()
        finally:
            conn.close()

    def get_journal_mode(self) -> str:
        with self.connect() as conn:
            return str(conn.execute("PRAGMA journal_mode;").fetchone()[0]).lower()

    def log_audit(
        self,
        action_type: str,
        actor: str,
        entity_id: str,
        details: Optional[Dict[str, Any]] = None,
        conn: Optional[sqlite3.Connection] = None,
    ) -> int:
        payload = json.dumps(details or {}, ensure_ascii=False, default=str)
        now = utc_now_iso()
        if conn is not None:
            cur = conn.execute(
                "INSERT INTO audit_trail (event_time, action_type, actor, entity_id, details_json) VALUES (?, ?, ?, ?, ?)",
                (now, action_type, actor, entity_id, payload),
            )
            return int(cur.lastrowid)
        with self.connect() as own_conn:
            cur = own_conn.execute(
                "INSERT INTO audit_trail (event_time, action_type, actor, entity_id, details_json) VALUES (?, ?, ?, ?, ?)",
                (now, action_type, actor, entity_id, payload),
            )
            return int(cur.lastrowid)

    def list_audit_trail(self, limit: int = 100) -> List[Dict[str, Any]]:
        with self.connect() as conn:
            rows = conn.execute(
                "SELECT * FROM audit_trail ORDER BY audit_id DESC LIMIT ?",
                (int(limit),),
            ).fetchall()
        out = []
        for r in rows:
            d = dict(r)
            d["details"] = json.loads(d.pop("details_json"))
            out.append(d)
        return out
