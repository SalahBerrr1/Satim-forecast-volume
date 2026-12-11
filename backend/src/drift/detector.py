"""PSI / KS drift detector with minimum-sample guards and explicit data-quality separation."""

from __future__ import annotations

import json
import uuid
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Sequence

import numpy as np
import pandas as pd
from scipy.stats import ks_2samp

from ..monitoring.ingestion import parse_timestamp_to_utc
from ..monitoring.metrics import evaluate_forecasts_vs_actuals
from ..monitoring.schema import MonitoringStore, utc_now_iso

DEFAULT_MONITORED_FEATURES = (
    "hist_how_tx_mean",
    "hist_series_28d_mean",
    "hist_series_7d_mean",
    "hist_series_trend_ratio",
    "log_hist_how_tx_mean",
    "cal_event_count",
    "dec_event_count",
)


@dataclass(frozen=True)
class DriftConfig:
    """Thresholds and minimum sample guards preventing noisy alerts on small samples."""

    psi_warning: float = 0.10
    psi_critical: float = 0.25
    ks_alpha: float = 0.01
    min_feature_samples: int = 168
    min_volume_samples: int = 168
    min_perf_samples: int = 48
    wape_rel_warning: float = 0.15
    wape_rel_critical: float = 0.25
    wape_abs_warning: float = 2.0
    wape_abs_critical: float = 3.5
    missing_rate_warning: float = 0.05
    missing_rate_critical: float = 0.20


def compute_psi(
    expected: np.ndarray,
    actual: np.ndarray,
    n_bins: int = 10,
) -> Dict[str, Any]:
    """Compute Population Stability Index using reference quantile bins with Laplace smoothing."""
    exp = np.asarray(expected, dtype=np.float64)
    act = np.asarray(actual, dtype=np.float64)
    exp = exp[np.isfinite(exp)]
    act = act[np.isfinite(act)]
    if len(exp) == 0 or len(act) == 0:
        return {"psi": None, "n_ref": int(len(exp)), "n_cur": int(len(act))}

    qs = np.linspace(0.0, 1.0, n_bins + 1)
    edges = np.quantile(exp, qs)
    edges = np.unique(edges)
    if len(edges) < 2:
        # Reference has zero variance; compare fraction exact match vs outside
        same_frac = float(np.mean(np.isclose(act, exp[0], atol=1e-9)))
        psi_val = 0.0 if same_frac > 0.99 else float((1.0 - same_frac) * 10.0)
        return {"psi": round(psi_val, 5), "n_ref": int(len(exp)), "n_cur": int(len(act))}

    edges[0] = -np.inf
    edges[-1] = np.inf
    ref_counts, _ = np.histogram(exp, bins=edges)
    cur_counts, _ = np.histogram(act, bins=edges)

    eps = 1e-6
    ref_pct = np.maximum(ref_counts / max(1, len(exp)), eps)
    cur_pct = np.maximum(cur_counts / max(1, len(act)), eps)
    ref_pct = ref_pct / ref_pct.sum()
    cur_pct = cur_pct / cur_pct.sum()

    psi = float(np.sum((cur_pct - ref_pct) * np.log(cur_pct / ref_pct)))
    return {"psi": round(psi, 5), "n_ref": int(len(exp)), "n_cur": int(len(act))}


def compute_ks_test(expected: np.ndarray, actual: np.ndarray) -> Dict[str, Any]:
    """Two-sample Kolmogorov-Smirnov test for distributional shift."""
    exp = np.asarray(expected, dtype=np.float64)
    act = np.asarray(actual, dtype=np.float64)
    exp = exp[np.isfinite(exp)]
    act = act[np.isfinite(act)]
    if len(exp) == 0 or len(act) == 0:
        return {"ks_stat": None, "p_value": None, "n_ref": int(len(exp)), "n_cur": int(len(act))}
    stat, pval = ks_2samp(exp, act)
    return {
        "ks_stat": round(float(stat), 5),
        "p_value": round(float(pval), 6),
        "n_ref": int(len(exp)),
        "n_cur": int(len(act)),
    }


def assess_data_quality(
    df: pd.DataFrame,
    ts_col: str = "target_timestamp",
    value_col: str = "tx_count",
    cfg: Optional[DriftConfig] = None,
) -> Dict[str, Any]:
    """Separate upstream data-quality corruption from true distributional/model drift."""
    cfg = cfg or DriftConfig()
    n = len(df)
    if n == 0:
        return {
            "n_rows": 0,
            "missing_count": 0,
            "missing_rate": 0.0,
            "negative_count": 0,
            "duplicate_key_count": 0,
            "severity": "ok",
            "issues": [],
        }

    if "is_missing" in df.columns:
        miss_mask = (df["is_missing"].astype(int) == 1) | df[value_col].isna()
    else:
        miss_mask = df[value_col].isna()
    miss_cnt = int(miss_mask.sum())
    miss_rate = miss_cnt / n

    vals = pd.to_numeric(df.loc[~miss_mask, value_col], errors="coerce")
    neg_cnt = int((vals < 0).sum()) if len(vals) else 0

    key_cols = [c for c in (ts_col, "bank_id", "channel") if c in df.columns]
    dup_cnt = int(df.duplicated(subset=key_cols).sum()) if key_cols else 0

    issues: List[str] = []
    severity = "ok"
    if miss_rate >= cfg.missing_rate_critical:
        severity = "critical"
        issues.append(f"High missing telemetry rate: {miss_rate:.1%} >= {cfg.missing_rate_critical:.0%}")
    elif miss_rate >= cfg.missing_rate_warning:
        severity = "warning"
        issues.append(f"Elevated missing telemetry rate: {miss_rate:.1%} >= {cfg.missing_rate_warning:.0%}")

    if neg_cnt > 0:
        severity = "critical"
        issues.append(f"Detected {neg_cnt} negative {value_col} actuals")
    if dup_cnt > 0:
        if severity == "ok":
            severity = "warning"
        issues.append(f"Detected {dup_cnt} duplicate key rows")

    return {
        "n_rows": n,
        "missing_count": miss_cnt,
        "missing_rate": round(miss_rate, 4),
        "negative_count": neg_cnt,
        "duplicate_key_count": dup_cnt,
        "severity": severity,
        "issues": issues,
    }


def _severity_rank(sev: str) -> int:
    return {"ok": 0, "insufficient_data": 0, "info": 1, "warning": 2, "critical": 3}.get(sev, 0)


def _create_alert_record(
    conn: Any,
    severity: str,
    category: str,
    metric_name: str,
    metric_value: Optional[float],
    threshold: Optional[float],
    sample_size: int,
    message: str,
    bank_id: str = "ALL",
    channel: str = "ALL",
    horizon_hours: Optional[int] = None,
) -> Dict[str, Any]:
    aid = f"alt_{uuid.uuid4().hex[:12]}"
    now = utc_now_iso()
    conn.execute(
        """
        INSERT INTO alerts (
            alert_id, created_at, severity, category, bank_id, channel,
            horizon_hours, metric_name, metric_value, threshold, sample_size, message, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open')
        """,
        (
            aid,
            now,
            severity,
            category,
            bank_id,
            channel,
            horizon_hours,
            metric_name,
            metric_value,
            threshold,
            int(sample_size),
            message,
        ),
    )
    return {
        "alert_id": aid,
        "created_at": now,
        "severity": severity,
        "category": category,
        "bank_id": bank_id,
        "channel": channel,
        "horizon_hours": horizon_hours,
        "metric_name": metric_name,
        "metric_value": metric_value,
        "threshold": threshold,
        "sample_size": int(sample_size),
        "message": message,
        "status": "open",
    }


def run_drift_detection(
    store: MonitoringStore,
    model_version: str = "v1.0.0-champion",
    data_scope: str = "real",
    reference_actuals_df: Optional[pd.DataFrame] = None,
    reference_features_df: Optional[pd.DataFrame] = None,
    current_features_df: Optional[pd.DataFrame] = None,
    baseline_wape_pct: Optional[float] = None,
    baseline_mae: Optional[float] = None,
    cfg: Optional[DriftConfig] = None,
    feature_cols: Sequence[str] = DEFAULT_MONITORED_FEATURES,
    as_of_time: Optional[str] = None,
    actor: str = "drift_monitor",
) -> Dict[str, Any]:
    """Run data-quality checks, input feature drift, actual volume drift, and performance degradation."""
    cfg = cfg or DriftConfig()
    syn_flag = 1 if data_scope == "synthetic_demo" else 0

    with store.connect() as conn:
        act_df = pd.read_sql_query(
            """
            SELECT target_timestamp, bank_id, channel, tx_count, available_at, is_missing
            FROM actual_records
            WHERE is_synthetic = ?
            ORDER BY target_timestamp, bank_id, channel
            """,
            conn,
            params=[syn_flag],
        )

    if as_of_time is not None and not act_df.empty:
        as_of_utc = parse_timestamp_to_utc(as_of_time)
        av_series = pd.to_datetime(act_df["available_at"], format="ISO8601", utc=True)
        act_df = act_df.loc[av_series <= as_of_utc].reset_index(drop=True)

    # Pull baseline WAPE/MAE from registry if not explicitly overridden
    if baseline_wape_pct is None or baseline_mae is None:
        with store.connect() as conn:
            reg_row = conn.execute(
                "SELECT validation_metrics_json FROM model_registry WHERE version_id = ?",
                (model_version,),
            ).fetchone()
        if reg_row is not None:
            vm = json.loads(reg_row["validation_metrics_json"])
            baseline_wape_pct = baseline_wape_pct or float(vm.get("tx_wape_pct", 11.20))
            baseline_mae = baseline_mae or float(vm.get("tx_mae", 121.39))
    baseline_wape_pct = float(baseline_wape_pct or 11.20)
    baseline_mae = float(baseline_mae or 121.39)

    # 1. Data quality assessment (distinguished from model drift)
    dq = assess_data_quality(act_df, ts_col="target_timestamp", value_col="tx_count", cfg=cfg)
    overall_sev = "ok"
    created_alerts: List[Dict[str, Any]] = []

    valid_act = act_df.loc[(act_df["is_missing"].astype(int) == 0) & act_df["tx_count"].notna()].copy() if not act_df.empty else pd.DataFrame()
    if not valid_act.empty:
        valid_act["_ts"] = pd.to_datetime(valid_act["target_timestamp"], format="ISO8601", utc=True)

    # 2. Input Feature Drift (PSI + KS)
    feature_drift: Dict[str, Any] = {"status": "skipped", "features": {}}
    if reference_features_df is not None and current_features_df is not None:
        n_cur_feat = len(current_features_df)
        if n_cur_feat < cfg.min_feature_samples:
            feature_drift = {
                "status": "insufficient_data",
                "sample_size": n_cur_feat,
                "min_required": cfg.min_feature_samples,
                "features": {},
            }
        else:
            feat_res: Dict[str, Any] = {}
            max_f_sev = "ok"
            for col in feature_cols:
                if col in reference_features_df.columns and col in current_features_df.columns:
                    r_arr = reference_features_df[col].to_numpy(dtype=np.float64)
                    c_arr = current_features_df[col].to_numpy(dtype=np.float64)
                    psi_d = compute_psi(r_arr, c_arr)
                    ks_d = compute_ks_test(r_arr, c_arr)
                    psi_val = psi_d["psi"] or 0.0
                    ks_p = ks_d["p_value"] if ks_d["p_value"] is not None else 1.0
                    f_sev = "ok"
                    if psi_val >= cfg.psi_critical and ks_p < cfg.ks_alpha:
                        f_sev = "critical"
                    elif psi_val >= cfg.psi_warning:
                        f_sev = "warning"
                    if _severity_rank(f_sev) > _severity_rank(max_f_sev):
                        max_f_sev = f_sev
                    feat_res[col] = {**psi_d, **ks_d, "severity": f_sev}
            feature_drift = {"status": max_f_sev, "sample_size": n_cur_feat, "features": feat_res}
            if _severity_rank(max_f_sev) > _severity_rank(overall_sev):
                overall_sev = max_f_sev

    # 3. Actual Volume Drift (PSI + KS, excluding GUICHET scheduled closed zeros)
    volume_drift: Dict[str, Any] = {"status": "insufficient_data", "overall": {}, "by_channel": {}}
    if reference_actuals_df is not None and not valid_act.empty:
        ref_act = reference_actuals_df.copy()
        if "timestamp_hour" in ref_act.columns and "target_timestamp" not in ref_act.columns:
            ref_act = ref_act.rename(columns={"timestamp_hour": "target_timestamp"})
        ref_act = ref_act.loc[ref_act["tx_count"].notna()].copy()

        # Filter closed GUICHET hours in Africa/Algiers local time before comparing volume distributions
        def _active_rows(d: pd.DataFrame) -> pd.DataFrame:
            ts = pd.to_datetime(d["target_timestamp"], format="ISO8601", utc=True).dt.tz_convert("Africa/Algiers")
            is_g_closed = (d["channel"].astype(str) == "GUICHET") & (
                ts.dt.day_of_week.isin([4, 5]) | (ts.dt.hour < 8) | (ts.dt.hour > 15)
            )
            return d.loc[~is_g_closed]

        ref_open = _active_rows(ref_act)
        cur_open = _active_rows(valid_act)
        if len(cur_open) < cfg.min_volume_samples:
            volume_drift = {
                "status": "insufficient_data",
                "sample_size": int(len(cur_open)),
                "min_required": cfg.min_volume_samples,
                "overall": {},
                "by_channel": {},
            }
        else:
            ov_psi = compute_psi(ref_open["tx_count"].to_numpy(), cur_open["tx_count"].to_numpy())
            ov_ks = compute_ks_test(ref_open["tx_count"].to_numpy(), cur_open["tx_count"].to_numpy())
            p_val = ov_psi["psi"] or 0.0
            k_p = ov_ks["p_value"] if ov_ks["p_value"] is not None else 1.0
            vol_sev = "critical" if (p_val >= cfg.psi_critical and k_p < cfg.ks_alpha) else ("warning" if p_val >= cfg.psi_warning else "ok")
            ch_drift: Dict[str, Any] = {}
            for ch, grp in cur_open.groupby("channel"):
                ref_ch = ref_open.loc[ref_open["channel"].astype(str) == str(ch), "tx_count"].to_numpy()
                if len(grp) >= max(48, cfg.min_volume_samples // 4) and len(ref_ch) > 0:
                    c_psi = compute_psi(ref_ch, grp["tx_count"].to_numpy())
                    c_ks = compute_ks_test(ref_ch, grp["tx_count"].to_numpy())
                    cp = c_psi["psi"] or 0.0
                    ck = c_ks["p_value"] if c_ks["p_value"] is not None else 1.0
                    c_sev = "critical" if (cp >= cfg.psi_critical and ck < cfg.ks_alpha) else ("warning" if cp >= cfg.psi_warning else "ok")
                    if _severity_rank(c_sev) > _severity_rank(vol_sev):
                        vol_sev = c_sev
                    ch_drift[str(ch)] = {**c_psi, **c_ks, "severity": c_sev}
            volume_drift = {
                "status": vol_sev,
                "sample_size": int(len(cur_open)),
                "overall": {**ov_psi, **ov_ks, "severity": vol_sev},
                "by_channel": ch_drift,
            }
            if _severity_rank(vol_sev) > _severity_rank(overall_sev):
                overall_sev = vol_sev

    # 4. Performance Degradation Check
    eval_res = evaluate_forecasts_vs_actuals(
        store,
        model_version=model_version,
        data_scope=data_scope,
        as_of_time=as_of_time,
        persist=False,
        actor=actor,
    )
    n_eval = int(eval_res["n_matched_rows"])
    perf_drift: Dict[str, Any] = {
        "status": "insufficient_data",
        "sample_size": n_eval,
        "min_required": cfg.min_perf_samples,
        "baseline_wape_pct": baseline_wape_pct,
        "baseline_mae": baseline_mae,
    }
    if n_eval >= cfg.min_perf_samples and eval_res["metrics_overall"]["wape_pct"] is not None:
        cur_wape = float(eval_res["metrics_overall"]["wape_pct"])
        cur_mae = float(eval_res["metrics_overall"]["mae"])
        rel_wape_inc = (cur_wape - baseline_wape_pct) / max(baseline_wape_pct, 1e-6)
        abs_wape_inc = cur_wape - baseline_wape_pct
        p_sev = "ok"
        if dq["severity"] == "critical":
            # Corrupt actuals must NOT be misclassified as model degradation
            p_sev = "contaminated_by_data_quality"
        elif rel_wape_inc >= cfg.wape_rel_critical or abs_wape_inc >= cfg.wape_abs_critical:
            p_sev = "critical"
        elif rel_wape_inc >= cfg.wape_rel_warning or abs_wape_inc >= cfg.wape_abs_warning:
            p_sev = "warning"
        perf_drift.update(
            {
                "status": p_sev,
                "current_wape_pct": cur_wape,
                "current_mae": cur_mae,
                "relative_wape_increase": round(rel_wape_inc, 4),
                "absolute_wape_increase_pp": round(abs_wape_inc, 4),
                "eval_id": eval_res.get("eval_id"),
            }
        )
        if p_sev in ("warning", "critical") and _severity_rank(p_sev) > _severity_rank(overall_sev):
            overall_sev = p_sev

    if dq["severity"] in ("warning", "critical") and _severity_rank(dq["severity"]) > _severity_rank(overall_sev):
        overall_sev = dq["severity"]
    elif overall_sev == "ok" and n_eval < cfg.min_perf_samples and volume_drift["status"] == "insufficient_data":
        overall_sev = "insufficient_data"

    report_id = f"drf_{uuid.uuid4().hex[:12]}"
    created_at = utc_now_iso()
    cur_win = f"{valid_act['target_timestamp'].min()}..{valid_act['target_timestamp'].max()}" if not valid_act.empty else "empty"
    ref_win = "reference_provided" if (reference_actuals_df is not None or reference_features_df is not None) else "none"

    with store.connect() as conn:
        conn.execute(
            """
            INSERT INTO drift_reports (
                report_id, created_at, data_scope, reference_window, current_window,
                feature_drift_json, volume_drift_json, performance_drift_json,
                data_quality_issues_json, overall_severity
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                report_id,
                created_at,
                data_scope,
                ref_win,
                cur_win,
                json.dumps(feature_drift),
                json.dumps(volume_drift),
                json.dumps(perf_drift),
                json.dumps(dq),
                overall_sev,
            ),
        )

        # Emit persisted alerts
        if dq["severity"] in ("warning", "critical"):
            created_alerts.append(
                _create_alert_record(
                    conn,
                    severity=dq["severity"],
                    category="data_quality",
                    metric_name="missing_rate",
                    metric_value=dq["missing_rate"],
                    threshold=cfg.missing_rate_warning,
                    sample_size=dq["n_rows"],
                    message="; ".join(dq["issues"]),
                )
            )

        if feature_drift.get("status") in ("warning", "critical"):
            top_f = max(
                feature_drift["features"].items(),
                key=lambda kv: kv[1].get("psi") or 0.0,
            )
            created_alerts.append(
                _create_alert_record(
                    conn,
                    severity=feature_drift["status"],
                    category="feature_drift",
                    metric_name=f"psi_{top_f[0]}",
                    metric_value=top_f[1]["psi"],
                    threshold=cfg.psi_warning,
                    sample_size=feature_drift["sample_size"],
                    message=f"Input feature drift on {top_f[0]} (PSI={top_f[1]['psi']}, p={top_f[1]['p_value']}).",
                )
            )

        if volume_drift.get("status") in ("warning", "critical"):
            ov_p = volume_drift["overall"].get("psi")
            created_alerts.append(
                _create_alert_record(
                    conn,
                    severity=volume_drift["status"],
                    category="volume_drift",
                    metric_name="actual_tx_count_psi",
                    metric_value=ov_p,
                    threshold=cfg.psi_warning,
                    sample_size=volume_drift["sample_size"],
                    message=f"Actual transaction volume drift detected (PSI={ov_p}, p={volume_drift['overall'].get('p_value')}).",
                )
            )

        if perf_drift.get("status") in ("warning", "critical"):
            created_alerts.append(
                _create_alert_record(
                    conn,
                    severity=perf_drift["status"],
                    category="performance_degradation",
                    metric_name="wape_pct",
                    metric_value=perf_drift["current_wape_pct"],
                    threshold=baseline_wape_pct,
                    sample_size=n_eval,
                    message=(
                        f"WAPE degraded from {baseline_wape_pct:.2f}% to {perf_drift['current_wape_pct']:.2f}% "
                        f"(+{perf_drift['absolute_wape_increase_pp']:.2f} pp, n={n_eval})."
                    ),
                )
            )

        store.log_audit(
            "drift_check",
            actor=actor,
            entity_id=report_id,
            details={
                "data_scope": data_scope,
                "overall_severity": overall_sev,
                "alerts_created": len(created_alerts),
            },
            conn=conn,
        )

    return {
        "report_id": report_id,
        "created_at": created_at,
        "data_scope": data_scope,
        "overall_severity": overall_sev,
        "data_quality": dq,
        "feature_drift": feature_drift,
        "volume_drift": volume_drift,
        "performance_drift": perf_drift,
        "alerts_created": created_alerts,
    }


def list_alerts(store: MonitoringStore, status: Optional[str] = None, limit: int = 100) -> List[Dict[str, Any]]:
    with store.connect() as conn:
        if status is not None:
            rows = conn.execute(
                "SELECT * FROM alerts WHERE status = ? ORDER BY created_at DESC LIMIT ?",
                (status, int(limit)),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM alerts ORDER BY created_at DESC LIMIT ?",
                (int(limit),),
            ).fetchall()
    return [dict(r) for r in rows]
