"""Peak detection, anomaly classification, and business-rule compliant volume alerts."""

from __future__ import annotations

from typing import Any, Dict, Optional

import numpy as np
import pandas as pd

from .event_intelligence import describe_active_events_for_rows


def detect_peaks_and_drops(
    df: pd.DataFrame,
    value_col: str = "tx_count_pred",
    z_peak: float = 2.5,
    z_drop: float = -2.2,
    ratio_peak: float = 1.45,
    ratio_drop: float = 0.55,
) -> pd.DataFrame:
    """Detect volume surges and drops relative to historical hour-of-week baseline.

    Works on both `bank × channel` (primary grain) and `bank × channel × tx_type`.
    Preserves missing values (`NaN` rows remain `'missing'`, never flagged as drops).
    """
    data: Dict[str, Any] = {
        "timestamp_hour": df["timestamp_hour"].reset_index(drop=True),
        "bank_id": df["bank_id"].astype(str).to_numpy(),
        "channel": df["channel"].astype(str).to_numpy(),
    }
    if "tx_type" in df.columns:
        data["tx_type"] = df["tx_type"].astype(str).to_numpy()
    out = pd.DataFrame(data)

    vals = df[value_col].to_numpy(dtype=np.float64)
    is_valid = ~np.isnan(vals)
    if "is_missing_raw" in df.columns and value_col == "tx_count":
        is_valid &= df["is_missing_raw"].to_numpy() == 0

    base_mean = df["hist_how_tx_mean"].to_numpy(dtype=np.float64)
    base_std = np.maximum(
        df["hist_how_tx_std"].to_numpy(dtype=np.float64), np.sqrt(np.maximum(base_mean, 1.0))
    )

    z_score = np.where(is_valid, (vals - base_mean) / np.maximum(base_std, 1.0), np.nan)
    ratio = np.where(is_valid & (base_mean >= 5.0), vals / np.maximum(base_mean, 1.0), 1.0)

    has_cal = df.get("cal_event_count", pd.Series(0, index=df.index)).to_numpy(dtype=np.float64) > 0
    has_dec = df.get("dec_event_count", pd.Series(0, index=df.index)).to_numpy(dtype=np.float64) > 0
    has_reb = df.get("evt_is_sport_rebound_2h", pd.Series(0, index=df.index)).to_numpy(dtype=np.float64) > 0
    has_event = has_cal | has_dec | has_reb

    is_surge = is_valid & ((z_score >= z_peak) | (ratio >= ratio_peak)) & (vals >= 20.0)
    is_drop = is_valid & ((z_score <= z_drop) | (ratio <= ratio_drop)) & (base_mean >= 20.0)

    labels = np.full(len(df), "normal", dtype=object)
    labels[~is_valid] = "missing"
    labels[is_surge & has_event] = "pic_événement"
    labels[is_surge & (~has_event)] = "pic_inexpliqué"
    labels[is_drop & has_event] = "baisse_événement"
    labels[is_drop & (~has_event)] = "incident_baisse"

    out["value"] = vals
    out["baseline_mean"] = np.round(base_mean, 2)
    out["z_score"] = np.round(z_score, 3)
    out["ratio_vs_baseline"] = np.round(ratio, 3)
    out["has_active_event"] = has_event.astype(np.int8)
    out["detected_label"] = labels
    return out


def evaluate_peak_detection_against_labels(
    df: pd.DataFrame,
    peak_labels: pd.DataFrame,
    value_col: str = "tx_count",
    z_peak: float = 2.5,
    z_drop: float = -2.2,
    ratio_peak: float = 1.45,
    ratio_drop: float = 0.55,
) -> Dict[str, Any]:
    """Evaluate peak detection precision/recall/F1 on observed non-missing channel-hours."""
    det = detect_peaks_and_drops(
        df,
        value_col=value_col,
        z_peak=z_peak,
        z_drop=z_drop,
        ratio_peak=ratio_peak,
        ratio_drop=ratio_drop,
    )
    det = det.loc[det["detected_label"] != "missing"].copy()
    ch_det = (
        det.groupby(["timestamp_hour", "bank_id", "channel"], as_index=False)
        .agg(
            max_z=("z_score", "max"),
            min_z=("z_score", "min"),
            is_any_peak=("detected_label", lambda s: int(any(x in ("pic_événement", "pic_inexpliqué") for x in s))),
            is_any_anomaly=("detected_label", lambda s: int(any(x != "normal" for x in s))),
        )
    )

    if ch_det.empty:
        return {
            "evaluated_channel_hours": 0,
            "labeled_windows_in_range": 0,
            "window_hit_rate": 0.0,
            "hourly_anomaly_precision": 0.0,
            "hourly_anomaly_recall": 0.0,
            "hourly_anomaly_f1": 0.0,
        }

    t_min = ch_det["timestamp_hour"].min()
    t_max = ch_det["timestamp_hour"].max()
    sub_labels = peak_labels.loc[
        (peak_labels["end_datetime"] >= t_min) & (peak_labels["start_datetime"] <= t_max)
    ]

    ts_vals = ch_det["timestamp_hour"]
    b_vals = ch_det["bank_id"].astype(str).to_numpy()
    c_vals = ch_det["channel"].astype(str).to_numpy()

    gt_any = np.zeros(len(ch_det), dtype=bool)
    window_hits = 0
    total_windows = len(sub_labels)

    for row in sub_labels.itertuples(index=False):
        s_fl = pd.Timestamp(row.start_datetime).floor("1h")
        e_fl = pd.Timestamp(row.end_datetime).floor("1h")
        m = ((ts_vals >= s_fl) & (ts_vals <= e_fl)).to_numpy(dtype=bool, copy=True)
        m &= c_vals == str(row.channel)
        if pd.notna(row.bank_id) and str(row.bank_id).strip() != "":
            m &= b_vals == str(row.bank_id)
        gt_any |= m
        if str(row.label_type) in ("pic_événement", "pic_inexpliqué"):
            if np.any(m & (ch_det["is_any_peak"].to_numpy() == 1)):
                window_hits += 1
        else:
            if np.any(m & (ch_det["is_any_anomaly"].to_numpy() == 1)):
                window_hits += 1

    pred_any = ch_det["is_any_anomaly"].to_numpy() == 1
    tp = int(np.sum(pred_any & gt_any))
    fp = int(np.sum(pred_any & (~gt_any)))
    fn = int(np.sum((~pred_any) & gt_any))
    prec = tp / max(1, tp + fp)
    rec = tp / max(1, tp + fn)
    f1 = (2 * prec * rec / (prec + rec)) if (prec + rec) > 0 else 0.0

    return {
        "evaluated_channel_hours": len(ch_det),
        "labeled_windows_in_range": total_windows,
        "window_hit_rate": round(window_hits / max(1, total_windows), 4),
        "hourly_anomaly_precision": round(prec, 4),
        "hourly_anomaly_recall": round(rec, 4),
        "hourly_anomaly_f1": round(f1, 4),
    }


def generate_volume_peak_alerts(
    forecast_df: pd.DataFrame,
    banks: pd.DataFrame,
    calendar_events: pd.DataFrame,
    declared_events: pd.DataFrame,
    cfg: Dict[str, Any],
    isolation_mode: str = "central_public_only",
    viewer_bank_id: Optional[str] = None,
    as_of_time: Optional[pd.Timestamp] = None,
    audit_log_df: Optional[pd.DataFrame] = None,
) -> pd.DataFrame:
    """Generate business-rule compliant alerts strictly framed as 'pic de volume attendu'."""
    pk_cfg = cfg.get("peak_detection", {})
    alert_label = str(pk_cfg.get("alert_label", "pic de volume attendu"))
    load_thresh = float(pk_cfg.get("volume_load_alert_ratio", 0.70))

    det = detect_peaks_and_drops(
        forecast_df,
        value_col="tx_count_pred",
        z_peak=float(pk_cfg.get("z_score_threshold", 2.5)),
        z_drop=float(pk_cfg.get("drop_z_threshold", -2.2)),
        ratio_peak=float(pk_cfg.get("ratio_peak_threshold", 1.45)),
        ratio_drop=float(pk_cfg.get("ratio_drop_threshold", 0.55)),
    )

    bank_hourly = (
        forecast_df.groupby(["timestamp_hour", "bank_id"], as_index=False, observed=True)
        .agg(
            bank_total_tx_pred=("tx_count_pred", "sum"),
            bank_total_amount_pred=("amount_dzd_pred", "sum"),
        )
        .merge(
            banks[["bank_id", "bank_name", "capacity_tx_per_hour"]],
            on="bank_id",
            how="left",
        )
    )
    bank_hourly["volume_to_nominal_capacity_ratio"] = np.round(
        bank_hourly["bank_total_tx_pred"] / np.maximum(bank_hourly["capacity_tx_per_hour"], 1.0),
        4,
    )

    merged = det.merge(
        bank_hourly[
            [
                "timestamp_hour",
                "bank_id",
                "bank_name",
                "bank_total_tx_pred",
                "capacity_tx_per_hour",
                "volume_to_nominal_capacity_ratio",
            ]
        ],
        on=["timestamp_hour", "bank_id"],
        how="left",
    )

    alert_mask = merged["detected_label"].isin(["pic_événement", "pic_inexpliqué"]) | (
        merged["volume_to_nominal_capacity_ratio"] >= load_thresh
    )
    alerts = merged.loc[alert_mask].copy()

    base_cols = [
        "timestamp_hour",
        "bank_id",
        "bank_name",
        "channel",
        *(["tx_type"] if "tx_type" in merged.columns else []),
        "alert_type",
        "detected_label",
        "tx_count_pred",
        "baseline_mean",
        "ratio_vs_baseline",
        "z_score",
        "bank_total_tx_pred",
        "capacity_tx_per_hour",
        "volume_to_nominal_capacity_ratio",
        "event_drivers",
    ]
    if alerts.empty:
        return pd.DataFrame(columns=base_cols)

    alerts = alerts.rename(columns={"value": "tx_count_pred"})
    alerts["alert_type"] = alert_label
    alerts["event_drivers"] = describe_active_events_for_rows(
        alerts[["timestamp_hour", "bank_id", "channel"]],
        calendar_events=calendar_events,
        declared_events=declared_events,
        banks=banks,
        isolation_mode=isolation_mode,
        viewer_bank_id=viewer_bank_id,
        as_of_time=as_of_time,
        audit_log_df=audit_log_df,
    )
    return alerts[base_cols].sort_values(["tx_count_pred", "z_score"], ascending=[False, False]).reset_index(drop=True)
