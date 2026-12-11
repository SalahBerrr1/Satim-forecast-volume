"""SQLite-backed model registry with BEGIN IMMEDIATE locking, atomic pointer, checksum verification & recovery."""

from __future__ import annotations

import ctypes
import hashlib
import json
import os
import threading
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

import joblib
import pandas as pd

from ..monitoring.schema import MonitoringStore, utc_now_iso


def sha256_file(path: Path | str) -> str:
    """Compute SHA-256 hex digest of an artifact file."""
    p = Path(path)
    h = hashlib.sha256()
    with p.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest().lower()


def _hydrate_row(row: Any) -> Dict[str, Any]:
    d = dict(row)
    d["config"] = json.loads(d.pop("config_json"))
    d["validation_metrics"] = json.loads(d.pop("validation_metrics_json"))
    d["segment_metrics"] = json.loads(d.pop("segment_metrics_json"))
    d["is_protected"] = bool(d["is_protected"])
    return d


def _atomic_write_pointer(
    store: MonitoringStore,
    version_id: str,
    artifact_path: Path,
    checksum: str,
) -> None:
    """Atomically write `active_champion.json` via temporary file + fsync + os.replace."""
    payload = {
        "champion_version_id": version_id,
        "artifact_path": str(artifact_path),
        "artifact_checksum_sha256": checksum,
        "updated_at": utc_now_iso(),
    }
    target = store.paths.active_pointer_path
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = target.with_name(f"{target.name}.tmp.{os.getpid()}.{threading.get_ident()}")
    content = json.dumps(payload, indent=2)
    with tmp_path.open("w", encoding="utf-8") as fh:
        fh.write(content)
        fh.flush()
        os.fsync(fh.fileno())
    os.replace(tmp_path, target)


def get_active_champion_pointer(store: MonitoringStore) -> Optional[Dict[str, Any]]:
    if not store.paths.active_pointer_path.is_file():
        return None
    return json.loads(store.paths.active_pointer_path.read_text(encoding="utf-8"))


def verify_artifact_checksum(artifact_path: Path | str, expected_sha256: str) -> str:
    """Verify artifact exists on disk and matches expected SHA-256 before any deserialization."""
    p = Path(artifact_path)
    if not p.is_file():
        raise FileNotFoundError(f"Model artifact does not exist: {p}")
    actual_sha = sha256_file(p)
    if actual_sha != expected_sha256.lower():
        raise RuntimeError(
            f"Artifact checksum mismatch for '{p}': expected {expected_sha256.lower()}, got {actual_sha}"
        )
    return actual_sha


def load_bundle_compat(
    bundle_path: Path,
    expected_sha256: Optional[str] = None,
) -> Dict[str, Any]:
    """Load joblib bundle safely (optionally verifying SHA-256 BEFORE unpickling) with cross-OS XGBoost support."""
    if not bundle_path.is_file():
        raise FileNotFoundError(f"Model bundle not found at: {bundle_path}")
    if expected_sha256 is not None:
        verify_artifact_checksum(bundle_path, expected_sha256)

    import xgboost as xgb
    from xgboost.core import _LIB, _check_call, c_array, c_bst_ulong

    orig_setstate = xgb.Booster.__setstate__

    def _compat_setstate(self_booster: xgb.Booster, state: Dict[str, Any]) -> None:
        try:
            orig_setstate(self_booster, state)
        except xgb.core.XGBoostError as exc:
            if "input stream corrupted" not in str(exc):
                raise
            buf = bytes(state["handle"])
            model_marker = b"L\x00\x00\x00\x00\x00\x00\x00\x05Model{"
            marker_pos = buf.find(model_marker)
            if marker_pos == -1 or not buf.endswith(b"}"):
                raise
            model_ubj = bytearray(buf[marker_pos + len(model_marker) - 1 : -1])
            dmats = c_array(ctypes.c_void_p, [])
            handle = ctypes.c_void_p()
            _check_call(_LIB.XGBoosterCreate(dmats, c_bst_ulong(0), ctypes.byref(handle)))
            new_state = dict(state)
            new_state["handle"] = handle
            self_booster.__dict__.update(new_state)
            self_booster.load_model(model_ubj)

    xgb.Booster.__setstate__ = _compat_setstate
    try:
        bundle = joblib.load(bundle_path)
    finally:
        xgb.Booster.__setstate__ = orig_setstate

    if not isinstance(bundle, dict) or "ensemble" not in bundle or "calibrator" not in bundle:
        raise ValueError("Loaded joblib artifact does not match expected forecaster bundle structure.")

    try:
        import torch

        if not torch.cuda.is_available():
            for model in bundle["ensemble"].models.values():
                if hasattr(model, "device_"):
                    model.device_ = "cpu"
                if hasattr(model, "net_") and model.net_ is not None:
                    model.net_ = model.net_.to("cpu")
    except ImportError:
        pass

    return bundle


def verify_and_load_registered_bundle(
    store: MonitoringStore,
    version_id: str,
    loader_fn: Optional[Callable[[Path], Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """Verify registered SHA-256 checksum BEFORE invoking joblib/pickle deserialization."""
    rec = get_model_version(store, version_id)
    if rec is None:
        raise KeyError(f"Registered model version '{version_id}' not found.")
    art_p = Path(rec["artifact_path"]).resolve()
    verify_artifact_checksum(art_p, rec["artifact_checksum_sha256"])
    if loader_fn is not None:
        return loader_fn(art_p)
    return load_bundle_compat(art_p, expected_sha256=rec["artifact_checksum_sha256"])


def reconcile_registry_and_pointer(
    store: MonitoringStore,
    actor: str = "recovery_reconciler",
) -> Optional[Dict[str, Any]]:
    """Reconcile `active_champion.json` with SQLite `model_registry` after interrupted mutation."""
    with store.connect_immediate() as conn:
        row = conn.execute(
            "SELECT * FROM model_registry WHERE status = 'champion' ORDER BY created_at DESC LIMIT 1"
        ).fetchone()
        if row is None:
            return None
        champ = _hydrate_row(row)
        art_p = Path(champ["artifact_path"])
        verify_artifact_checksum(art_p, champ["artifact_checksum_sha256"])

        cur_ptr = get_active_champion_pointer(store)
        needs_repair = (
            cur_ptr is None
            or cur_ptr.get("champion_version_id") != champ["version_id"]
            or cur_ptr.get("artifact_checksum_sha256") != champ["artifact_checksum_sha256"]
            or cur_ptr.get("artifact_path") != str(art_p)
        )
        if needs_repair:
            _atomic_write_pointer(store, champ["version_id"], art_p, champ["artifact_checksum_sha256"])
            store.log_audit(
                "pointer_reconciled",
                actor=actor,
                entity_id=champ["version_id"],
                details={
                    "previous_pointer": cur_ptr,
                    "reconciled_to": champ["version_id"],
                    "checksum": champ["artifact_checksum_sha256"],
                },
                conn=conn,
            )
        return {
            "reconciled": needs_repair,
            "champion_version_id": champ["version_id"],
            "active_pointer": get_active_champion_pointer(store),
        }


def ensure_champion_seeded(
    store: MonitoringStore,
    bundle_path: Optional[Path | str] = None,
    reports_dir: Optional[Path | str] = None,
    version_id: str = "v1.0.0-champion",
) -> Optional[Dict[str, Any]]:
    """Seed the existing protected production bundle into `model_registry` idempotently under lock."""
    with store.connect_immediate() as conn:
        existing_row = conn.execute(
            "SELECT * FROM model_registry WHERE status = 'champion' ORDER BY created_at DESC LIMIT 1"
        ).fetchone()
        if existing_row is not None:
            existing = _hydrate_row(existing_row)
            if not store.paths.active_pointer_path.is_file():
                _atomic_write_pointer(
                    store,
                    existing["version_id"],
                    Path(existing["artifact_path"]),
                    existing["artifact_checksum_sha256"],
                )
            return existing

        b_dir = store.paths.backend_dir
        b_path = Path(bundle_path).resolve() if bundle_path else (b_dir / "artifacts" / "models" / "final_forecaster_bundle.joblib")
        if not b_path.is_file():
            return None

        r_dir = Path(reports_dir).resolve() if reports_dir else (b_dir / "artifacts" / "reports")
        checksum = sha256_file(b_path)

        val_metrics: Dict[str, Any] = {}
        seg_metrics: Dict[str, Any] = {}
        config_summary: Dict[str, Any] = {"grain": "bank_channel", "option1_promoted": True}

        comp_csv = r_dir / "model_comparison.csv"
        if comp_csv.is_file():
            cdf = pd.read_csv(comp_csv)
            lgb_rows = cdf.loc[cdf["model"] == "lightgbm"]
            if not lgb_rows.empty:
                r = lgb_rows.iloc[0]
                val_metrics.update(
                    {
                        "evaluated_rows": int(r["evaluated_rows"]),
                        "tx_wape_pct": float(r["tx_wape_pct"]),
                        "tx_mae": float(r["tx_mae"]),
                        "tx_rmse": float(r["tx_rmse"]),
                        "tx_r2": float(r["tx_r2"]),
                        "tx_smape_pct": float(r["tx_smape_pct"]),
                        "approved_wape_pct": float(r["approved_wape_pct"]),
                        "declined_wape_pct": float(r["declined_wape_pct"]),
                        "amount_wape_pct": float(r["amount_wape_pct"]),
                    }
                )

        summary_json = r_dir / "backtest_summary.json"
        if summary_json.is_file():
            bs = json.loads(summary_json.read_text(encoding="utf-8"))
            val_metrics["uncertainty"] = bs.get("uncertainty_metrics_oof", {})
            config_summary["ensemble_weights"] = bs.get("ensemble_weights", {})

        ch_csv = r_dir / "channel_breakdown_metrics.csv"
        if ch_csv.is_file():
            ch_df = pd.read_csv(ch_csv)
            seg_metrics["by_channel"] = {
                str(row["channel"]): {
                    "tx_wape_pct": float(row["tx_wape_pct"]),
                    "tx_mae": float(row["tx_mae"]),
                    "tx_r2": float(row["tx_r2"]),
                }
                for _, row in ch_df.iterrows()
            }

        conn.execute(
            """
            INSERT OR IGNORE INTO model_registry (
                version_id, created_at, data_cutoff, config_json, model_family,
                validation_metrics_json, segment_metrics_json, artifact_path,
                artifact_checksum_sha256, status, is_protected, notes
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'champion', 1, ?)
            """,
            (
                version_id,
                utc_now_iso(),
                "2026-10-31T23:00:00+01:00",
                json.dumps(config_summary),
                "EnsembleForecaster(lightgbm+xgboost+neural_mlp)",
                json.dumps(val_metrics),
                json.dumps(seg_metrics),
                str(b_path),
                checksum,
                "Initial protected production champion bundle (Option 1 promoted).",
            ),
        )
        store.log_audit(
            "registry_seed_champion",
            actor="system",
            entity_id=version_id,
            details={"checksum": checksum, "artifact_path": str(b_path)},
            conn=conn,
        )
        _atomic_write_pointer(store, version_id, b_path, checksum)

    return get_champion(store)


def register_model_version(
    store: MonitoringStore,
    version_id: str,
    data_cutoff: str,
    config: Dict[str, Any],
    model_family: str,
    validation_metrics: Dict[str, Any],
    segment_metrics: Dict[str, Any],
    artifact_path: Path | str,
    status: str = "challenger",
    is_protected: bool = False,
    notes: str = "",
    actor: str = "retraining_workflow",
) -> Dict[str, Any]:
    """Register a model version under BEGIN IMMEDIATE lock with SHA-256 checksum."""
    if status not in ("champion", "challenger", "pending_approval", "rejected", "archived"):
        raise ValueError(f"Invalid registry status: {status}")
    art_p = Path(artifact_path).resolve()
    if not art_p.is_file():
        raise FileNotFoundError(f"Model artifact does not exist: {art_p}")
    checksum = sha256_file(art_p)
    created_at = utc_now_iso()

    with store.connect_immediate() as conn:
        conn.execute(
            """
            INSERT INTO model_registry (
                version_id, created_at, data_cutoff, config_json, model_family,
                validation_metrics_json, segment_metrics_json, artifact_path,
                artifact_checksum_sha256, status, is_protected, notes
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                version_id,
                created_at,
                data_cutoff,
                json.dumps(config, default=str),
                model_family,
                json.dumps(validation_metrics, default=str),
                json.dumps(segment_metrics, default=str),
                str(art_p),
                checksum,
                status,
                1 if is_protected else 0,
                notes,
            ),
        )
        store.log_audit(
            "challenger_registered",
            actor=actor,
            entity_id=version_id,
            details={"status": status, "checksum": checksum, "data_cutoff": data_cutoff},
            conn=conn,
        )
    return get_model_version(store, version_id)  # type: ignore[return-value]


def get_model_version(store: MonitoringStore, version_id: str) -> Optional[Dict[str, Any]]:
    with store.connect() as conn:
        row = conn.execute("SELECT * FROM model_registry WHERE version_id = ?", (version_id,)).fetchone()
    return _hydrate_row(row) if row is not None else None


def get_champion(store: MonitoringStore) -> Optional[Dict[str, Any]]:
    with store.connect() as conn:
        row = conn.execute(
            "SELECT * FROM model_registry WHERE status = 'champion' ORDER BY created_at DESC LIMIT 1"
        ).fetchone()
    return _hydrate_row(row) if row is not None else None


def list_model_versions(store: MonitoringStore) -> List[Dict[str, Any]]:
    with store.connect() as conn:
        rows = conn.execute("SELECT * FROM model_registry ORDER BY created_at DESC").fetchall()
    return [_hydrate_row(r) for r in rows]


def update_model_status(
    store: MonitoringStore,
    version_id: str,
    new_status: str,
    actor: str,
    reason: str,
) -> Dict[str, Any]:
    if new_status not in ("champion", "challenger", "pending_approval", "rejected", "archived"):
        raise ValueError(f"Unsupported registry status '{new_status}'.")
    with store.connect_immediate() as conn:
        cur = conn.execute(
            "UPDATE model_registry SET status = ?, notes = ? WHERE version_id = ?",
            (new_status, reason, version_id),
        )
        if cur.rowcount == 0:
            raise KeyError(f"Unknown model version '{version_id}'.")
        store.log_audit(
            "registry_status_update",
            actor=actor,
            entity_id=version_id,
            details={"new_status": new_status, "reason": reason},
            conn=conn,
        )
    return get_model_version(store, version_id)  # type: ignore[return-value]


def promote_to_champion(
    store: MonitoringStore,
    version_id: str,
    approved_by: str,
    reason: str,
    expected_previous_champion: Optional[str] = None,
) -> Dict[str, Any]:
    """Promote verified challenger atomically inside BEGIN IMMEDIATE + atomic pointer swap."""
    with store.connect_immediate() as conn:
        target_row = conn.execute("SELECT * FROM model_registry WHERE version_id = ?", (version_id,)).fetchone()
        if target_row is None:
            raise KeyError(f"Unknown model version '{version_id}'.")
        target = _hydrate_row(target_row)

        art_p = Path(target["artifact_path"])
        actual_sha = verify_artifact_checksum(art_p, target["artifact_checksum_sha256"])

        prev_row = conn.execute(
            "SELECT * FROM model_registry WHERE status = 'champion' ORDER BY created_at DESC LIMIT 1"
        ).fetchone()
        prev = _hydrate_row(prev_row) if prev_row is not None else None

        if expected_previous_champion is not None and (prev is None or prev["version_id"] != expected_previous_champion):
            raise RuntimeError(
                f"Concurrent promotion conflict: expected champion '{expected_previous_champion}', found '{prev['version_id'] if prev else None}'."
            )

        if prev is not None and prev["version_id"] != version_id:
            conn.execute(
                "UPDATE model_registry SET status = 'archived' WHERE version_id = ?",
                (prev["version_id"],),
            )
        conn.execute(
            "UPDATE model_registry SET status = 'champion', notes = ? WHERE version_id = ?",
            (f"Promoted by {approved_by}: {reason}", version_id),
        )
        store.log_audit(
            "promotion",
            actor=approved_by,
            entity_id=version_id,
            details={
                "previous_champion": prev["version_id"] if prev else None,
                "reason": reason,
                "checksum": actual_sha,
            },
            conn=conn,
        )
        # Update pointer via atomic os.replace before transaction commits; if pointer write fails, SQLite rolls back cleanly!
        _atomic_write_pointer(store, version_id, art_p, actual_sha)

    return {
        "promoted_version_id": version_id,
        "previous_champion": prev["version_id"] if prev else None,
        "active_pointer": get_active_champion_pointer(store),
    }


def rollback_to_version(
    store: MonitoringStore,
    target_version_id: str,
    actor: str,
    reason: str,
    demote_current_status: str = "archived",
) -> Dict[str, Any]:
    """Restore previous champion inside BEGIN IMMEDIATE + atomic pointer swap + checksum check."""
    if not actor.strip() or not reason.strip():
        raise ValueError("Rollback requires non-empty `actor` and `reason`.")
    if demote_current_status not in ("archived", "rejected"):
        raise ValueError("demote_current_status must be 'archived' or 'rejected'.")

    with store.connect_immediate() as conn:
        target_row = conn.execute("SELECT * FROM model_registry WHERE version_id = ?", (target_version_id,)).fetchone()
        if target_row is None:
            raise KeyError(f"Rollback target version '{target_version_id}' not found.")
        target = _hydrate_row(target_row)

        art_p = Path(target["artifact_path"])
        actual_sha = verify_artifact_checksum(art_p, target["artifact_checksum_sha256"])

        curr_row = conn.execute(
            "SELECT * FROM model_registry WHERE status = 'champion' ORDER BY created_at DESC LIMIT 1"
        ).fetchone()
        curr = _hydrate_row(curr_row) if curr_row is not None else None

        if curr is not None and curr["version_id"] != target_version_id:
            conn.execute(
                "UPDATE model_registry SET status = ? WHERE version_id = ?",
                (demote_current_status, curr["version_id"]),
            )
        conn.execute(
            "UPDATE model_registry SET status = 'champion', notes = ? WHERE version_id = ?",
            (f"Restored via rollback by {actor}: {reason}", target_version_id),
        )
        store.log_audit(
            "rollback",
            actor=actor,
            entity_id=target_version_id,
            details={
                "demoted_champion": curr["version_id"] if curr else None,
                "demote_status": demote_current_status,
                "reason": reason,
                "checksum": actual_sha,
            },
            conn=conn,
        )
        _atomic_write_pointer(store, target_version_id, art_p, actual_sha)

    return {
        "restored_version_id": target_version_id,
        "demoted_champion": curr["version_id"] if curr else None,
        "active_pointer": get_active_champion_pointer(store),
    }
