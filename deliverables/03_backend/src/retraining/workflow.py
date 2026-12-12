"""Controlled retraining workflow with training-data compatibility checks & identical-window comparison."""

from __future__ import annotations

import json
import re
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import joblib
import numpy as np
import pandas as pd

from ..config import ProjectPaths, load_config, set_global_seed
from ..drift.detector import list_alerts
from ..evaluation import (
    build_model_factory,
    compute_all_target_metrics,
    run_leakage_checks,
    run_walk_forward_backtest,
)
from ..feature_engineering import build_feature_table
from ..model_registry.registry import (
    ensure_champion_seeded,
    get_model_version,
    load_bundle_compat,
    promote_to_champion,
    register_model_version,
    rollback_to_version,
    update_model_status,
    verify_and_load_registered_bundle,
)
from ..models import BaseForecaster, EnsembleForecaster
from ..monitoring.ingestion import parse_timestamp_to_utc
from ..monitoring.schema import MonitoringStore, utc_now_iso
from ..postprocessing import apply_guichet_zero_mask, apply_ordered_raw_conformal_bounds
from ..preprocessing import attach_outage_and_peak_flags, load_raw_datasets, preprocess_transactions
from ..uncertainty import ConformalIntervalCalibrator

SAFE_VERSION_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")

REQUIRED_TRAINING_CONTRACT = {
    "grain": "bank_channel",
    "business_key": ["timestamp_hour", "bank_id", "channel"],
    "required_non_null_nonneg_targets": ["tx_count", "approved_count", "declined_count", "amount_dzd"],
    "accounting_invariant": "approved_count + declined_count == tx_count",
}


@dataclass(frozen=True)
class RetrainingPolicy:
    """Configurable gating rules preventing unverified or premature champion replacement."""

    min_new_valid_rows: int = 168  # minimum compatible post-cutoff real non-missing channel-hours
    min_holdout_rows: int = 120  # minimum valid observations required for post-cutoff holdout gate
    min_holdout_bank_channel_coverage: int = 5  # minimum distinct bank_id x channel series in holdout
    max_holdout_single_series_share_pct: float = 40.0  # block concentrated 1-series skew when multi-series required
    require_post_cutoff_holdout: bool = True  # missing/insufficient holdout -> NOT eligible
    max_segment_wape_regression_pp: float = 1.0
    min_interval_coverage: float = 0.72
    max_interval_coverage: float = 0.88
    max_wape_tradeoff_delta_pp: float = 0.0
    max_holdout_wape_tradeoff_delta_pp: float = 0.0


def inspect_compatible_retraining_actuals(
    store: MonitoringStore,
    after_cutoff: str,
    as_of_time: Optional[str] = None,
) -> Dict[str, Any]:
    """Inspect real post-cutoff `actual_records` and separate training-compatible vs incomplete rows.

    Never fabricates missing `approved_count`, `declined_count`, or `amount_dzd` targets.
    """
    cutoff_utc = parse_timestamp_to_utc(after_cutoff)
    as_of_utc = parse_timestamp_to_utc(as_of_time) if as_of_time is not None else None

    with store.connect() as conn:
        rows = conn.execute(
            """
            SELECT target_timestamp, bank_id, channel, tx_count, approved_count,
                   declined_count, amount_dzd, available_at, is_missing
            FROM actual_records
            WHERE is_synthetic = 0
              AND is_missing = 0
              AND tx_count IS NOT NULL
            ORDER BY target_timestamp, bank_id, channel
            """
        ).fetchall()

    compat_records: List[Dict[str, Any]] = []
    missing_counts: Dict[str, int] = {"approved_count": 0, "declined_count": 0, "amount_dzd": 0, "balance_mismatch": 0}
    n_incompat = 0

    for r in rows:
        t_utc = parse_timestamp_to_utc(r["target_timestamp"])
        if t_utc <= cutoff_utc:
            continue
        av_utc = parse_timestamp_to_utc(r["available_at"])
        if as_of_utc is not None and av_utc > as_of_utc:
            continue

        tx = float(r["tx_count"])
        app = r["approved_count"]
        dec = r["declined_count"]
        amt = r["amount_dzd"]

        missing_here = False
        if app is None or not np.isfinite(float(app)) or float(app) < 0:
            missing_counts["approved_count"] += 1
            missing_here = True
        if dec is None or not np.isfinite(float(dec)) or float(dec) < 0:
            missing_counts["declined_count"] += 1
            missing_here = True
        if amt is None or not np.isfinite(float(amt)) or float(amt) < 0:
            missing_counts["amount_dzd"] += 1
            missing_here = True
        if missing_here:
            n_incompat += 1
            continue

        app_f, dec_f, amt_f = float(app), float(dec), float(amt)
        if abs((app_f + dec_f) - tx) > max(1e-2, 1e-3 * max(tx, 1.0)):
            missing_counts["balance_mismatch"] += 1
            n_incompat += 1
            continue

        compat_records.append(
            {
                "timestamp_hour": t_utc.tz_convert("Africa/Algiers"),
                "bank_id": str(r["bank_id"]),
                "channel": str(r["channel"]),
                "tx_count": tx,
                "approved_count": app_f,
                "declined_count": dec_f,
                "amount_dzd": amt_f,
            }
        )

    compat_df = (
        pd.DataFrame(compat_records)
        if compat_records
        else pd.DataFrame(
            columns=["timestamp_hour", "bank_id", "channel", "tx_count", "approved_count", "declined_count", "amount_dzd"]
        )
    )
    return {
        "compatible_df": compat_df,
        "n_compatible_new_rows": len(compat_df),
        "n_incompatible_new_rows": n_incompat,
        "missing_field_counts": missing_counts,
        "required_contract": REQUIRED_TRAINING_CONTRACT,
    }


def count_new_real_valid_rows(store: MonitoringStore, after_cutoff: str) -> int:
    """Count training-compatible (all 4 non-null targets) real actuals strictly after `after_cutoff`."""
    return int(inspect_compatible_retraining_actuals(store, after_cutoff=after_cutoff)["n_compatible_new_rows"])


def build_merged_retraining_frame(
    store: MonitoringStore,
    raw: Any,
    cfg: Dict[str, Any],
    champion_cutoff: str,
    as_of_time: Optional[str] = None,
) -> Tuple[pd.DataFrame, Dict[str, Any]]:
    """Merge historical `clean_base` with compatible real post-cutoff observations without fabrication."""
    grain = str(cfg.get("data", {}).get("grain", "bank_channel"))
    if grain != "bank_channel":
        raise ValueError(f"Retraining actuals adapter supports 'bank_channel' grain only, got '{grain}'.")

    clean_base, base_stats = preprocess_transactions(raw, cfg)
    base_max_ts = pd.Timestamp(clean_base["timestamp_hour"].max())

    compat_info = inspect_compatible_retraining_actuals(
        store, after_cutoff=champion_cutoff, as_of_time=as_of_time
    )
    new_df = compat_info["compatible_df"]
    if new_df.empty:
        return clean_base, {
            "base_clean_rows": len(clean_base),
            "merged_new_compatible_rows": 0,
            "skipped_incompatible_rows": compat_info["n_incompatible_new_rows"],
            "missing_field_counts": compat_info["missing_field_counts"],
            "total_clean_rows": len(clean_base),
            "base_data_cutoff": base_max_ts.strftime("%Y-%m-%dT%H:%M:%S+01:00"),
            "actual_training_data_cutoff": base_max_ts.strftime("%Y-%m-%dT%H:%M:%S+01:00"),
        }

    add_df = new_df.copy()
    add_df["is_missing_raw"] = np.int8(0)
    add_df["approval_rate"] = np.where(
        add_df["tx_count"] > 0,
        np.clip(add_df["approved_count"] / np.maximum(add_df["tx_count"], 1.0), 0.0, 1.0),
        np.nan,
    )
    add_df["is_future"] = np.int8(0)

    # Align columns cleanly & deduplicate on business key keeping historical CSV on collisions
    base_cols = [
        "timestamp_hour",
        "bank_id",
        "channel",
        "tx_count",
        "approved_count",
        "declined_count",
        "amount_dzd",
        "is_missing_raw",
        "approval_rate",
    ]
    combined = pd.concat([clean_base[base_cols], add_df[base_cols]], ignore_index=True)
    ts_utc = pd.to_datetime(combined["timestamp_hour"], utc=True)
    base_tz = clean_base["timestamp_hour"].dt.tz
    combined["timestamp_hour"] = (
        ts_utc.dt.tz_convert(base_tz) if base_tz is not None else ts_utc.dt.tz_localize(None)
    )
    combined = (
        combined.drop_duplicates(subset=["timestamp_hour", "bank_id", "channel"], keep="first")
        .sort_values(["timestamp_hour", "bank_id", "channel"])
        .reset_index(drop=True)
    )
    merged_rows_added = len(combined) - len(clean_base)
    new_cutoff_ts = pd.Timestamp(combined["timestamp_hour"].max())

    # Re-attach leakage-safe outage & peak flags strictly < new_cutoff_ts
    combined = attach_outage_and_peak_flags(combined, raw.peak_labels, max_label_end_time=new_cutoff_ts)
    combined["is_future"] = np.int8(0)

    return combined, {
        "base_clean_rows": len(clean_base),
        "merged_new_compatible_rows": int(merged_rows_added),
        "skipped_incompatible_rows": compat_info["n_incompatible_new_rows"],
        "missing_field_counts": compat_info["missing_field_counts"],
        "total_clean_rows": len(combined),
        "base_data_cutoff": base_max_ts.strftime("%Y-%m-%dT%H:%M:%S+01:00"),
        "actual_training_data_cutoff": new_cutoff_ts.strftime("%Y-%m-%dT%H:%M:%S+01:00"),
    }


def evaluate_retraining_recommendation(
    store: MonitoringStore,
    policy: Optional[RetrainingPolicy] = None,
) -> Dict[str, Any]:
    """Recommend retraining only when drift/perf alerts justify it and compatible real rows exist."""
    policy = policy or RetrainingPolicy()
    champion = ensure_champion_seeded(store)
    cutoff = champion["data_cutoff"] if champion else "2026-10-31T23:00:00+01:00"

    open_alerts = list_alerts(store, status="open", limit=200)
    dq_crit = [a for a in open_alerts if a["category"] == "data_quality" and a["severity"] == "critical"]
    model_alerts = [
        a
        for a in open_alerts
        if a["category"] in ("performance_degradation", "volume_drift", "feature_drift")
        and a["severity"] in ("warning", "critical")
    ]
    compat = inspect_compatible_retraining_actuals(store, after_cutoff=cutoff)
    new_compat = int(compat["n_compatible_new_rows"])
    new_incompat = int(compat["n_incompatible_new_rows"])

    if dq_crit:
        recommended = False
        action = "fix_data_quality_first"
        rationale = "Critical data quality alerts are open; resolve upstream telemetry before retraining."
    elif any(a["severity"] == "critical" for a in model_alerts) or len(model_alerts) >= 2:
        recommended = True
        action = "retrain_recommended" if new_compat >= policy.min_new_valid_rows else "collect_more_compatible_actuals"
        rationale = (
            f"Detected {len(model_alerts)} open drift/performance alert(s); "
            f"compatible post-cutoff rows={new_compat} (incompatible missing fields={new_incompat}, required={policy.min_new_valid_rows})."
        )
    else:
        recommended = False
        action = "no_action_needed"
        rationale = "No actionable drift or performance degradation alerts are open."

    rec = {
        "evaluated_at": utc_now_iso(),
        "champion_version_id": champion["version_id"] if champion else None,
        "champion_data_cutoff": cutoff,
        "open_data_quality_critical": len(dq_crit),
        "open_model_drift_alerts": len(model_alerts),
        "new_real_valid_rows": new_compat,
        "incompatible_new_rows": new_incompat,
        "missing_field_counts": compat["missing_field_counts"],
        "required_training_contract": REQUIRED_TRAINING_CONTRACT,
        "min_required_new_rows": policy.min_new_valid_rows,
        "data_sufficient": new_compat >= policy.min_new_valid_rows,
        "recommended": recommended,
        "action": action,
        "rationale": rationale,
    }
    store.log_audit("retraining_recommendation", actor="retraining_policy", entity_id=action, details=rec)
    return rec


def create_retraining_request(
    store: MonitoringStore,
    triggered_by: str,
    reason: str,
    policy: Optional[RetrainingPolicy] = None,
    allow_baseline_refresh_without_new_rows: bool = False,
) -> Dict[str, Any]:
    """Create a persistent retraining request verifying compatible data sufficiency BEFORE training starts."""
    policy = policy or RetrainingPolicy()
    rec = evaluate_retraining_recommendation(store, policy=policy)
    new_rows = int(rec["new_real_valid_rows"])
    sufficient = (new_rows >= policy.min_new_valid_rows) or allow_baseline_refresh_without_new_rows
    status = "recommended" if sufficient else "blocked_insufficient_data"

    req_id = f"ret_{uuid.uuid4().hex[:12]}"
    created_at = utc_now_iso()
    with store.connect() as conn:
        conn.execute(
            """
            INSERT INTO retraining_requests (
                request_id, created_at, triggered_by, reason, recommendation_json,
                new_valid_rows, min_required_rows, data_sufficient, status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                req_id,
                created_at,
                triggered_by,
                reason,
                json.dumps(rec),
                new_rows,
                policy.min_new_valid_rows,
                1 if sufficient else 0,
                status,
            ),
        )
        store.log_audit(
            "retraining_request",
            actor=triggered_by,
            entity_id=req_id,
            details={
                "status": status,
                "new_valid_rows": new_rows,
                "incompatible_new_rows": rec["incompatible_new_rows"],
                "reason": reason,
            },
            conn=conn,
        )

    return {
        "request_id": req_id,
        "created_at": created_at,
        "triggered_by": triggered_by,
        "reason": reason,
        "status": status,
        "data_sufficient": sufficient,
        "new_valid_rows": new_rows,
        "incompatible_new_rows": rec["incompatible_new_rows"],
        "min_required_rows": policy.min_new_valid_rows,
        "recommendation": rec,
    }


def _compute_bundle_compatibility_and_intervals(
    bundle: Dict[str, Any],
    sample_feat_df: pd.DataFrame,
    calendar_events: pd.DataFrame,
    audit_log_df: pd.DataFrame,
) -> Tuple[bool, int]:
    """Check bundle keys, non-negativity, P10 <= P50 <= P90 ordering, and valid ints."""
    if not isinstance(bundle, dict) or not {"ensemble", "calibrator", "feature_cols", "config"}.issubset(bundle.keys()):
        return False, -1
    raw_p = bundle["ensemble"].predict(sample_feat_df)
    cal_p = apply_ordered_raw_conformal_bounds(
        bundle["calibrator"],
        sample_feat_df,
        raw_p,
        calendar_events=calendar_events,
        audit_log_df=audit_log_df,
    )
    p10 = cal_p["tx_count_p10"].to_numpy()
    p50 = cal_p["tx_count_p50"].to_numpy()
    p90 = cal_p["tx_count_p90"].to_numpy()
    violations = int(np.sum((p10 < 0) | (p10 > p50) | (p50 > p90) | np.isnan(p10) | np.isnan(p50) | np.isnan(p90)))
    return violations == 0, violations


def _evaluate_identical_post_cutoff_window(
    store: MonitoringStore,
    champion_version_id: str,
    clean_merged: pd.DataFrame,
    raw: Any,
    cfg: Dict[str, Any],
    champion_cutoff_ts: pd.Timestamp,
    challenger_models_list: List[str],
) -> Optional[Dict[str, Any]]:
    """Compare verified Champion bundle vs pre-cutoff Challenger on identical unseen post-cutoff rows."""
    ts_col_utc = pd.to_datetime(clean_merged["timestamp_hour"], utc=True)
    cutoff_utc = champion_cutoff_ts.tz_localize("UTC") if champion_cutoff_ts.tzinfo is None else champion_cutoff_ts.tz_convert("UTC")
    post_mask = ts_col_utc > cutoff_utc
    n_post = int(post_mask.sum())
    if n_post < 24:
        return None

    # Build causal feature table anchored strictly at champion_cutoff_ts
    full_feat, feature_cols = build_feature_table(
        clean_merged,
        banks=raw.banks,
        calendar_events=raw.calendar_events,
        declared_events=raw.declared_events,
        cfg=cfg,
        forecast_origin=champion_cutoff_ts,
        audit_log_df=raw.event_audit_log,
        enforce_as_of_time=True,
        include_pending=False,
    )
    feat_utc = pd.to_datetime(full_feat["timestamp_hour"], utc=True)
    train_pre = full_feat.loc[feat_utc <= cutoff_utc].reset_index(drop=True)
    eval_post = full_feat.loc[feat_utc > cutoff_utc].reset_index(drop=True)

    valid_post = eval_post.loc[
        (eval_post["is_missing_raw"] == 0) & eval_post["tx_count"].notna()
    ].reset_index(drop=True)
    if valid_post.empty:
        return None

    # Load verified Champion bundle (SHA-256 checked before joblib unpickling!)
    champ_bundle = verify_and_load_registered_bundle(store, champion_version_id, loader_fn=load_bundle_compat)
    champ_raw = champ_bundle["ensemble"].predict(valid_post)
    champ_preds = apply_guichet_zero_mask(
        valid_post,
        champ_raw,
        calendar_events=raw.calendar_events,
        as_of_time=champion_cutoff_ts,
        audit_log_df=raw.event_audit_log,
    )

    # Fit OOS pre-cutoff Challenger snapshot strictly <= champion_cutoff_ts
    fitted: Dict[str, BaseForecaster] = {}
    for m_name in challenger_models_list:
        try:
            m = build_model_factory(m_name, cfg)
            m.fit(train_pre, feature_cols)
            fitted[m_name] = m
        except ImportError:
            pass
    if not fitted:
        return None
    chal_snap = EnsembleForecaster(models=fitted, random_seed=int(cfg.get("project", {}).get("random_seed", 42)))
    chal_raw = chal_snap.predict(valid_post)
    chal_preds = apply_guichet_zero_mask(
        valid_post,
        chal_raw,
        calendar_events=raw.calendar_events,
        as_of_time=champion_cutoff_ts,
        audit_log_df=raw.event_audit_log,
    )

    # Keep seasonal_naive explicitly as a diagnostic comparator on identical window
    sn_model = fitted.get("seasonal_naive")
    if sn_model is None:
        sn_model = build_model_factory("seasonal_naive", cfg)
        sn_model.fit(train_pre, feature_cols)
    sn_raw = sn_model.predict(valid_post)
    sn_preds = apply_guichet_zero_mask(
        valid_post,
        sn_raw,
        calendar_events=raw.calendar_events,
        as_of_time=champion_cutoff_ts,
        audit_log_df=raw.event_audit_log,
    )

    champ_m = compute_all_target_metrics(valid_post, champ_preds)
    chal_m = compute_all_target_metrics(valid_post, chal_preds)
    sn_m = compute_all_target_metrics(valid_post, sn_preds)

    seg_deltas: Dict[str, float] = {}
    for ch_val, idx in valid_post.groupby("channel", observed=True).groups.items():
        id_list = list(idx)
        c_res = compute_all_target_metrics(valid_post.iloc[id_list], champ_preds.iloc[id_list])
        k_res = compute_all_target_metrics(valid_post.iloc[id_list], chal_preds.iloc[id_list])
        seg_deltas[str(ch_val)] = round(float(k_res["tx_wape_pct"]) - float(c_res["tx_wape_pct"]), 4)

    series_counts: Dict[str, int] = {}
    series_deltas: Dict[str, float] = {}
    for (b_val, c_val), idx in valid_post.groupby(["bank_id", "channel"], observed=True).groups.items():
        id_list = list(idx)
        s_key = f"{b_val}|{c_val}"
        series_counts[s_key] = len(id_list)
        c_res = compute_all_target_metrics(valid_post.iloc[id_list], champ_preds.iloc[id_list])
        k_res = compute_all_target_metrics(valid_post.iloc[id_list], chal_preds.iloc[id_list])
        series_deltas[s_key] = round(float(k_res["tx_wape_pct"]) - float(c_res["tx_wape_pct"]), 4)

    bank_counts = {str(k): int(v) for k, v in valid_post["bank_id"].astype(str).value_counts().sort_index().items()}
    channel_counts = {str(k): int(v) for k, v in valid_post["channel"].astype(str).value_counts().sort_index().items()}
    total_eval = int(champ_m["evaluated_rows"])
    max_series_share = round(100.0 * max(series_counts.values()) / max(total_eval, 1), 2) if series_counts else 100.0

    return {
        "comparison_mode": "identical_post_cutoff_holdout",
        "window_start": str(valid_post["timestamp_hour"].min()),
        "window_end": str(valid_post["timestamp_hour"].max()),
        "evaluated_rows": total_eval,
        "distinct_bank_channels": len(series_counts),
        "distinct_banks": len(bank_counts),
        "distinct_channels": len(channel_counts),
        "coverage_by_bank_channel": dict(sorted(series_counts.items())),
        "coverage_by_bank": bank_counts,
        "coverage_by_channel": channel_counts,
        "min_rows_per_covered_series": min(series_counts.values()) if series_counts else 0,
        "max_series_share_pct": max_series_share,
        "champion_metrics": champ_m,
        "challenger_metrics": chal_m,
        "seasonal_naive_metrics": sn_m,
        "tx_wape_delta_pp": round(float(chal_m["tx_wape_pct"]) - float(champ_m["tx_wape_pct"]), 4),
        "challenger_vs_seasonal_naive_wape_delta_pp": round(
            float(chal_m["tx_wape_pct"]) - float(sn_m["tx_wape_pct"]), 4
        ),
        "segment_wape_deltas_pp": seg_deltas,
        "series_wape_deltas_pp": series_deltas,
    }


def _finite_float(val: Any) -> Optional[float]:
    if val is None or isinstance(val, bool):
        return None
    try:
        f = float(val)
    except (TypeError, ValueError):
        return None
    return f if np.isfinite(f) else None


def evaluate_promotion_gates(
    policy: RetrainingPolicy,
    leakage_checks: Optional[Dict[str, Any]],
    data_quality_passed: bool,
    tests_passed: bool,
    cv_challenger_metrics: Optional[Dict[str, Any]],
    champion_metrics: Optional[Dict[str, Any]],
    cv_challenger_segments: Optional[Dict[str, Any]] = None,
    champion_segments: Optional[Dict[str, Any]] = None,
    head_to_head_holdout: Optional[Dict[str, Any]] = None,
    intervals_ok: bool = False,
    interval_order_violations: int = -1,
    uncertainty_oof: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Evaluate strictly independent, non-overridable promotion gates (fail-closed on missing evidence)."""
    leakage_ok = isinstance(leakage_checks, dict) and (leakage_checks.get("passed") is True)
    dq_ok = bool(data_quality_passed)
    tests_ok = bool(tests_passed)

    # 1. Mandatory Walk-Forward CV Gate
    chal_cv_wape = _finite_float(cv_challenger_metrics.get("tx_wape_pct")) if isinstance(cv_challenger_metrics, dict) else None
    champ_wape = _finite_float(champion_metrics.get("tx_wape_pct")) if isinstance(champion_metrics, dict) else None
    cv_present = (chal_cv_wape is not None) and (champ_wape is not None)

    cv_wape_delta: Optional[float] = None
    cv_seg_deltas: Dict[str, float] = {}
    cv_max_seg_reg: Optional[float] = None
    if cv_present:
        assert chal_cv_wape is not None and champ_wape is not None
        cv_wape_delta = round(chal_cv_wape - champ_wape, 4)
        chal_ch = (cv_challenger_segments or {}).get("by_channel", {})
        champ_ch = (champion_segments or {}).get("by_channel", {})
        for ch_name, c_vals in chal_ch.items():
            if ch_name in champ_ch:
                c_w = _finite_float(c_vals.get("tx_wape_pct"))
                b_w = _finite_float(champ_ch[ch_name].get("tx_wape_pct"))
                if c_w is not None and b_w is not None:
                    cv_seg_deltas[str(ch_name)] = round(c_w - b_w, 4)
        cv_max_seg_reg = max(cv_seg_deltas.values()) if cv_seg_deltas else 0.0
        cv_seg_ok = cv_max_seg_reg <= policy.max_segment_wape_regression_pp
        cv_passed = (cv_wape_delta <= policy.max_wape_tradeoff_delta_pp) and cv_seg_ok
    else:
        cv_seg_ok = False
        cv_passed = False

    # 2. Mandatory Post-Cutoff Holdout Gate (sufficient rows + coverage + non-concentration + metric gate)
    holdout_present = False
    holdout_sufficient = False
    holdout_passed = False
    holdout_seg_ok = False
    holdout_wape_delta: Optional[float] = None
    holdout_seg_deltas: Dict[str, float] = {}
    holdout_max_seg_reg: Optional[float] = None
    holdout_rows = 0
    holdout_series = 0
    holdout_max_share = 100.0

    if isinstance(head_to_head_holdout, dict):
        h_champ = _finite_float((head_to_head_holdout.get("champion_metrics") or {}).get("tx_wape_pct"))
        h_chal = _finite_float((head_to_head_holdout.get("challenger_metrics") or {}).get("tx_wape_pct"))
        holdout_rows = int(head_to_head_holdout.get("evaluated_rows", 0) or 0)
        holdout_series = int(head_to_head_holdout.get("distinct_bank_channels", 0) or 0)
        if holdout_series == 0 and isinstance(head_to_head_holdout.get("coverage_by_bank_channel"), dict):
            holdout_series = len(head_to_head_holdout["coverage_by_bank_channel"])
        raw_share = _finite_float(head_to_head_holdout.get("max_series_share_pct"))
        holdout_max_share = raw_share if raw_share is not None else 100.0
        holdout_present = (h_champ is not None) and (h_chal is not None) and (holdout_rows > 0)

        if holdout_present:
            assert h_champ is not None and h_chal is not None
            holdout_wape_delta = round(h_chal - h_champ, 4)
            holdout_seg_deltas = {
                str(k): float(v)
                for k, v in (head_to_head_holdout.get("segment_wape_deltas_pp") or {}).items()
                if _finite_float(v) is not None
            }
            holdout_max_seg_reg = max(holdout_seg_deltas.values()) if holdout_seg_deltas else 0.0
            share_ok = (holdout_series == 1 and policy.min_holdout_bank_channel_coverage <= 1) or (
                holdout_max_share <= policy.max_holdout_single_series_share_pct
            )
            holdout_sufficient = (
                (holdout_rows >= policy.min_holdout_rows)
                and (holdout_series >= policy.min_holdout_bank_channel_coverage)
                and share_ok
            )
            holdout_seg_ok = holdout_sufficient and (holdout_max_seg_reg <= policy.max_segment_wape_regression_pp)
            holdout_metric_ok = (
                holdout_sufficient
                and (holdout_wape_delta <= policy.max_holdout_wape_tradeoff_delta_pp)
                and holdout_seg_ok
            )
            holdout_passed = holdout_metric_ok
    elif not policy.require_post_cutoff_holdout:
        holdout_sufficient = True
        holdout_seg_ok = True
        holdout_passed = True

    # 3. Uncertainty & API Compatibility Gates (missing empirical OOF coverage fails closed)
    cov_val = _finite_float(uncertainty_oof.get("empirical_coverage")) if isinstance(uncertainty_oof, dict) else None
    cov_ok = (cov_val is not None) and (policy.min_interval_coverage <= cov_val <= policy.max_interval_coverage)
    api_ok = bool(intervals_ok and interval_order_violations == 0)
    unc_ok = bool(api_ok and cov_ok)

    gates = {
        "no_data_leakage": leakage_ok,
        "data_quality_passed": dq_ok,
        "no_critical_test_failures": tests_ok,
        "walk_forward_cv_present": cv_present,
        "walk_forward_cv_passed": cv_passed,
        "post_cutoff_holdout_present": holdout_present if policy.require_post_cutoff_holdout else True,
        "post_cutoff_holdout_sufficient": holdout_sufficient,
        "post_cutoff_holdout_passed": holdout_passed,
        "primary_metric_improved_or_within_policy": bool(cv_passed and holdout_passed),
        "no_unacceptable_segment_regression": bool(cv_seg_ok and holdout_seg_ok),
        "uncertainty_valid": unc_ok,
        "api_compatibility": api_ok,
    }
    promotion_eligible = all(bool(v) for v in gates.values())
    return {
        "gates": gates,
        "promotion_eligible": promotion_eligible,
        "cv_wape_delta_pp": cv_wape_delta,
        "cv_segment_wape_deltas_pp": cv_seg_deltas,
        "cv_max_segment_regression_pp": cv_max_seg_reg,
        "holdout_wape_delta_pp": holdout_wape_delta,
        "holdout_segment_wape_deltas_pp": holdout_seg_deltas,
        "holdout_max_segment_regression_pp": holdout_max_seg_reg,
        "holdout_evaluated_rows": holdout_rows,
        "holdout_distinct_bank_channels": holdout_series,
        "holdout_max_series_share_pct": holdout_max_share,
    }


def run_isolated_challenger_pipeline(
    store: MonitoringStore,
    request_id: str,
    challenger_version_id: Optional[str] = None,
    models_override: Optional[List[str]] = None,
    n_folds_override: Optional[int] = None,
    policy: Optional[RetrainingPolicy] = None,
    tests_passed: bool = True,
    actor: str = "retraining_workflow",
) -> Dict[str, Any]:
    """Train on verified base + new compatible real actuals, evaluate fairly, check 6 gates, register."""
    policy = policy or RetrainingPolicy()
    with store.connect() as conn:
        req = conn.execute("SELECT * FROM retraining_requests WHERE request_id = ?", (request_id,)).fetchone()
    if req is None:
        raise KeyError(f"Retraining request '{request_id}' not found.")
    if req["status"] == "blocked_insufficient_data":
        raise RuntimeError(f"Retraining request '{request_id}' is blocked due to insufficient compatible data.")

    ver_id = challenger_version_id or f"v_{pd.Timestamp.now('UTC').strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"
    if not SAFE_VERSION_ID_RE.match(ver_id) or ".." in ver_id:
        raise ValueError(f"Invalid challenger_version_id '{ver_id}'.")

    chal_dir = (store.paths.challengers_dir / ver_id).resolve()
    if not chal_dir.is_relative_to(store.paths.challengers_dir.resolve()):
        raise ValueError("Challenger directory escapes challengers root.")
    chal_dir.mkdir(parents=True, exist_ok=True)
    chal_reports = chal_dir / "reports"
    chal_reports.mkdir(parents=True, exist_ok=True)

    with store.connect_immediate() as conn:
        conn.execute(
            "UPDATE retraining_requests SET status = 'training', challenger_version_id = ? WHERE request_id = ?",
            (ver_id, request_id),
        )

    b_dir = store.paths.backend_dir
    cfg = load_config(b_dir / "configs" / "default_config.yaml", project_root=b_dir)
    if models_override:
        cfg = {**cfg, "models": {**cfg.get("models", {}), "enabled": list(models_override)}}
    if n_folds_override is not None:
        cfg = {**cfg, "validation": {**cfg.get("validation", {}), "n_folds": int(n_folds_override)}}
    set_global_seed(int(cfg.get("project", {}).get("random_seed", 42)))

    src_paths = ProjectPaths(
        project_root=b_dir,
        data_raw_dir=b_dir / "data" / "raw",
        artifacts_dir=chal_dir,
        models_dir=chal_dir,
        reports_dir=chal_reports,
        outputs_dir=chal_dir,
    )
    champion = ensure_champion_seeded(store)
    champ_cutoff_str = champion["data_cutoff"] if champion else "2026-10-31T23:00:00+01:00"
    champ_cutoff_ts = pd.Timestamp(champ_cutoff_str)
    if champ_cutoff_ts.tzinfo is None:
        champ_cutoff_ts = champ_cutoff_ts.tz_localize("Africa/Algiers")

    raw = load_raw_datasets(src_paths)
    clean_train, data_provenance = build_merged_retraining_frame(
        store, raw=raw, cfg=cfg, champion_cutoff=champ_cutoff_str
    )

    # 1. Leakage check gate on actual merged dataset
    leakage = run_leakage_checks(clean_train, raw, cfg)

    # 2. Isolated chronological walk-forward validation (no random K-fold)
    bt_res = run_walk_forward_backtest(clean_train, raw, cfg, paths=src_paths, save_reports=True)
    summary = bt_res["summary"]
    best_name = summary["best_model"]
    oof_y = bt_res["oof_y_df"]
    oof_p = bt_res["oof_preds"][best_name]

    # 3. Fair head-to-head comparison on identical unseen post-cutoff window when new compatible rows exist
    head_to_head = None
    if champion is not None and data_provenance["merged_new_compatible_rows"] >= 24:
        head_to_head = _evaluate_identical_post_cutoff_window(
            store=store,
            champion_version_id=champion["version_id"],
            clean_merged=clean_train,
            raw=raw,
            cfg=cfg,
            champion_cutoff_ts=champ_cutoff_ts,
            challenger_models_list=list(cfg["models"]["enabled"]),
        )

    # 4. Fit final Challenger ensemble + CQR calibrator across merged clean_train <= actual_cutoff
    data_cfg = cfg.get("data", {})
    grain = str(data_cfg.get("grain", "bank_channel"))
    cutoff_ts = pd.Timestamp(clean_train["timestamp_hour"].max())

    clean_hist = attach_outage_and_peak_flags(clean_train, raw.peak_labels, max_label_end_time=cutoff_ts)
    full_feat, feature_cols = build_feature_table(
        clean_hist,
        banks=raw.banks,
        calendar_events=raw.calendar_events,
        declared_events=raw.declared_events,
        cfg=cfg,
        forecast_origin=cutoff_ts,
        audit_log_df=raw.event_audit_log,
        enforce_as_of_time=True,
        include_pending=False,
    )

    weights = summary.get("ensemble_weights", {})
    active_names = [m for m, w in weights.items() if w > 0.01] or list(cfg["models"]["enabled"])
    fitted_models: Dict[str, BaseForecaster] = {}
    for m_name in active_names:
        try:
            model = build_model_factory(m_name, cfg)
            model.fit(full_feat, feature_cols)
            fitted_models[m_name] = model
        except ImportError:
            pass

    if not fitted_models:
        with store.connect_immediate() as conn:
            conn.execute("UPDATE retraining_requests SET status = 'failed' WHERE request_id = ?", (request_id,))
        raise RuntimeError("Challenger training failed: no models could be fitted.")

    ensemble = EnsembleForecaster(
        models=fitted_models,
        weights=weights,
        random_seed=int(cfg.get("project", {}).get("random_seed", 42)),
    )
    alpha = float(cfg.get("uncertainty", {}).get("conformal_alpha", 0.20))
    calibrator = ConformalIntervalCalibrator(alpha=alpha)
    calibrator.fit(oof_y, oof_p)

    bundle = {
        "ensemble": ensemble,
        "calibrator": calibrator,
        "feature_cols": feature_cols,
        "config": cfg,
        "challenger_version_id": ver_id,
    }
    bundle_path = chal_dir / "model_bundle.joblib"
    joblib.dump(bundle, bundle_path, compress=3)

    # 5. API & uncertainty compatibility check
    sample_slice = full_feat.tail(min(200, len(full_feat))).copy()
    intervals_ok, violations = _compute_bundle_compatibility_and_intervals(
        bundle, sample_slice, raw.calendar_events, raw.event_audit_log
    )

    # Check critical open data-quality alerts cleanly before gating
    open_dq_crit = [
        a
        for a in list_alerts(store, status="open", limit=200)
        if a.get("category") == "data_quality" and a.get("severity") == "critical"
    ]
    data_quality_ok = (
        len(open_dq_crit) == 0
        and data_provenance.get("total_clean_rows", 0) > 0
        and data_provenance.get("missing_field_counts", {}).get("balance_mismatch", 0) == 0
    )

    comp_df = bt_res["comparison_df"]
    chal_best_row = comp_df.loc[comp_df["model"] == best_name].iloc[0].to_dict() if not comp_df.empty else {}
    ch_df = bt_res["channel_df"]
    chal_segments = {
        "by_channel": {
            str(r["channel"]): {"tx_wape_pct": float(r["tx_wape_pct"]), "tx_mae": float(r["tx_mae"])}
            for _, r in ch_df.iterrows()
        }
    }

    champ_cv_metrics = champion["validation_metrics"] if champion else {}
    chal_cv_metrics = {
        k: float(v) if isinstance(v, (int, float, np.floating, np.integer)) else v
        for k, v in chal_best_row.items()
    }
    champ_segments = champion.get("segment_metrics", {}) if champion else {}
    unc_oob = summary.get("uncertainty_metrics_oof", {})

    gate_eval = evaluate_promotion_gates(
        policy=policy,
        leakage_checks=leakage,
        data_quality_passed=data_quality_ok,
        tests_passed=tests_passed,
        cv_challenger_metrics=chal_cv_metrics,
        champion_metrics=champ_cv_metrics,
        cv_challenger_segments=chal_segments,
        champion_segments=champ_segments,
        head_to_head_holdout=head_to_head,
        intervals_ok=intervals_ok,
        interval_order_violations=violations,
        uncertainty_oof=unc_oob,
    )
    gates = gate_eval["gates"]
    promotion_eligible = bool(gate_eval["promotion_eligible"])

    comp_mode = (
        "independent_cv_and_post_cutoff_holdout"
        if head_to_head is not None
        else "walk_forward_cv_only_missing_holdout"
    )
    wape_delta = float(gate_eval["cv_wape_delta_pp"]) if gate_eval["cv_wape_delta_pp"] is not None else 999.0
    seg_deltas = dict(gate_eval["cv_segment_wape_deltas_pp"])

    cutoff_iso = cutoff_ts.strftime("%Y-%m-%dT%H:%M:%S+01:00")
    comparison_report = {
        "request_id": request_id,
        "challenger_version_id": ver_id,
        "champion_version_id": champion["version_id"] if champion else None,
        "evaluated_at": utc_now_iso(),
        "data_cutoff": cutoff_iso,
        "data_provenance": data_provenance,
        "comparison_mode": comp_mode,
        "walk_forward_cv_comparison": {
            "champion_metrics": champ_cv_metrics,
            "challenger_metrics": chal_cv_metrics,
            "tx_wape_delta_pp": gate_eval["cv_wape_delta_pp"],
            "segment_wape_deltas_pp": seg_deltas,
        },
        "head_to_head_post_cutoff": head_to_head,
        "best_model_family": best_name,
        "champion_metrics": champ_cv_metrics,
        "challenger_metrics": chal_cv_metrics,
        "tx_wape_delta_pp": wape_delta,
        "holdout_tx_wape_delta_pp": gate_eval["holdout_wape_delta_pp"],
        "segment_wape_deltas_pp": seg_deltas,
        "holdout_segment_wape_deltas_pp": gate_eval["holdout_segment_wape_deltas_pp"],
        "uncertainty_oof": unc_oob,
        "interval_order_violations": violations,
        "leakage_checks": leakage,
        "data_quality_passed": data_quality_ok,
        "gates": gates,
        "promotion_eligible": promotion_eligible,
    }
    (chal_dir / "comparison_report.json").write_text(json.dumps(comparison_report, indent=2, default=str), encoding="utf-8")

    reg_status = "pending_approval" if promotion_eligible else "rejected"
    register_model_version(
        store,
        version_id=ver_id,
        data_cutoff=cutoff_iso,
        config={"models_enabled": list(fitted_models.keys()), "ensemble_weights": weights, "grain": grain, "data_provenance": data_provenance},
        model_family=f"EnsembleForecaster({'+'.join(fitted_models.keys())})",
        validation_metrics={**comparison_report["challenger_metrics"], "uncertainty": unc_oob, "promotion_gates": gates, "promotion_eligible": promotion_eligible},
        segment_metrics=chal_segments,
        artifact_path=bundle_path,
        status=reg_status,
        notes=f"Request {request_id}: mode={comp_mode}, eligible={promotion_eligible}, WAPE delta={wape_delta:+.4f} pp.",
        actor=actor,
    )

    with store.connect_immediate() as conn:
        conn.execute(
            """
            UPDATE retraining_requests
            SET status = ?, comparison_report_json = ?
            WHERE request_id = ?
            """,
            (reg_status, json.dumps(comparison_report, default=str), request_id),
        )
        store.log_audit(
            "challenger_evaluated",
            actor=actor,
            entity_id=ver_id,
            details={"request_id": request_id, "promotion_eligible": promotion_eligible, "comparison_mode": comp_mode, "data_provenance": data_provenance},
            conn=conn,
        )

    return comparison_report


def approve_challenger(
    store: MonitoringStore,
    version_id: str,
    approved_by: str,
    reason: str,
) -> Dict[str, Any]:
    """Explicit authenticated human approval gate required before promoting a challenger."""
    if not approved_by.strip() or not reason.strip():
        raise ValueError("Verified `approved_by` identity and non-empty `reason` are required.")

    ver = get_model_version(store, version_id)
    if ver is None:
        raise KeyError(f"Challenger version '{version_id}' not found.")

    gates = ver["validation_metrics"].get("promotion_gates", {})
    eligible = bool(ver["validation_metrics"].get("promotion_eligible", False))
    if not isinstance(gates, dict) or not gates or not eligible or not all(bool(v) for v in gates.values()):
        failed_gates = [k for k, v in gates.items() if not v] if isinstance(gates, dict) and gates else ["missing_promotion_gates"]
        store.log_audit(
            "approval_blocked",
            actor=approved_by,
            entity_id=version_id,
            details={"reason": reason, "failed_gates": failed_gates},
        )
        raise PermissionError(
            f"Cannot promote '{version_id}': promotion gate(s) failed ({failed_gates})."
        )

    promo = promote_to_champion(store, version_id=version_id, approved_by=approved_by, reason=reason)
    now = utc_now_iso()
    with store.connect_immediate() as conn:
        conn.execute(
            """
            UPDATE retraining_requests
            SET status = 'approved_promoted', approved_by = ?, decision_reason = ?, decided_at = ?
            WHERE challenger_version_id = ?
            """,
            (approved_by, reason, now, version_id),
        )
        store.log_audit(
            "approval_decision",
            actor=approved_by,
            entity_id=version_id,
            details={"decision": "approved_and_promoted", "reason": reason},
            conn=conn,
        )
    return promo


def reject_challenger(
    store: MonitoringStore,
    version_id: str,
    actor: str,
    reason: str,
) -> Dict[str, Any]:
    """Reject a challenger version explicitly without affecting the active champion."""
    if not actor.strip() or not reason.strip():
        raise ValueError("Verified `actor` identity and non-empty `reason` are required.")
    updated = update_model_status(store, version_id=version_id, new_status="rejected", actor=actor, reason=reason)
    now = utc_now_iso()
    with store.connect_immediate() as conn:
        conn.execute(
            """
            UPDATE retraining_requests
            SET status = 'rejected', approved_by = ?, decision_reason = ?, decided_at = ?
            WHERE challenger_version_id = ?
            """,
            (actor, reason, now, version_id),
        )
        store.log_audit(
            "approval_decision",
            actor=actor,
            entity_id=version_id,
            details={"decision": "rejected", "reason": reason},
            conn=conn,
        )
    return updated


def rollback_champion(
    store: MonitoringStore,
    target_version_id: str,
    actor: str,
    reason: str,
) -> Dict[str, Any]:
    """Delegate rollback cleanly to `model_registry.rollback_to_version`."""
    return rollback_to_version(store, target_version_id=target_version_id, actor=actor, reason=reason)
