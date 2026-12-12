"""Peak detection, anomaly classification, and business-rule compliant volume alerts."""

from __future__ import annotations

from typing import Any, Dict, Optional

import numpy as np
import pandas as pd

from .event_intelligence import describe_active_events_for_rows


CHANNEL_PEAK_Z = {
    "ECOMMERCE": 2.2,
    "MOBILE": 2.2,
    "GAB": 2.3,
    "TPE": 2.8,
    "GUICHET": 3.0,
}
CHANNEL_PEAK_RATIO = {
    "ECOMMERCE": 1.35,
    "MOBILE": 1.35,
    "GAB": 1.40,
    "TPE": 1.60,
    "GUICHET": 1.75,
}


def attach_clean_robust_baselines(
    clean_train: pd.DataFrame,
    peak_labels: pd.DataFrame,
    eval_df: pd.DataFrame,
    origin_col: str = "origin",
) -> pd.DataFrame:
    """Compute leak-free 8-week median/MAD HOW baselines excluding labeled anomalies strictly < origin."""
    out_parts = []
    for _, grp in eval_df.groupby(origin_col):
        origin = pd.Timestamp(grp[origin_col].iloc[0])
        hist = clean_train.loc[
            (clean_train["timestamp_hour"] < origin)
            & (clean_train["is_missing_raw"] == 0)
            & clean_train["tx_count"].notna()
        ].copy()

        if not peak_labels.empty:
            pk = peak_labels.loc[peak_labels["start_datetime"] < origin]
            ts_vals = hist["timestamp_hour"]
            b_vals = hist["bank_id"].astype(str).to_numpy()
            c_vals = hist["channel"].astype(str).to_numpy()
            exclude = np.zeros(len(hist), dtype=bool)
            for row in pk.itertuples(index=False):
                s_fl = pd.Timestamp(row.start_datetime).floor("1h")
                e_fl = min(pd.Timestamp(row.end_datetime).floor("1h"), origin - pd.Timedelta(hours=1))
                if e_fl < s_fl:
                    continue
                m = ((ts_vals >= s_fl) & (ts_vals <= e_fl)).to_numpy(dtype=bool, copy=True)
                m &= c_vals == str(row.channel)
                if pd.notna(row.bank_id) and str(row.bank_id).strip():
                    m &= b_vals == str(row.bank_id)
                exclude |= m
            clean_hist = hist.loc[~exclude].copy()
        else:
            clean_hist = hist

        clean_hist["_dow"] = clean_hist["timestamp_hour"].dt.day_of_week
        clean_hist["_hour"] = clean_hist["timestamp_hour"].dt.hour
        clean_hist = clean_hist.sort_values("timestamp_hour")

        stats = (
            clean_hist.groupby(["bank_id", "channel", "_dow", "_hour"], observed=True)["tx_count"]
            .apply(
                lambda s: pd.Series(
                    {
                        "clean_how_median": float(np.median(s.tail(8))),
                        "clean_how_mad": float(
                            1.4826 * np.median(np.abs(s.tail(8) - np.median(s.tail(8))))
                        ),
                    }
                )
            )
            .unstack()
            .reset_index()
        )
        g = grp.copy()
        ts_g = pd.to_datetime(g["timestamp_hour"])
        g["_dow"] = ts_g.dt.day_of_week
        g["_hour"] = ts_g.dt.hour
        g = g.merge(stats, on=["bank_id", "channel", "_dow", "_hour"], how="left")
        if "hist_how_tx_mean" in g.columns:
            g["clean_how_median"] = g["clean_how_median"].fillna(g["hist_how_tx_mean"])
        if "hist_how_tx_std" in g.columns:
            g["clean_how_mad"] = g["clean_how_mad"].fillna(g["hist_how_tx_std"])
        g["clean_how_median"] = g["clean_how_median"].fillna(0.0)
        g["clean_how_mad"] = g["clean_how_mad"].fillna(0.0)
        out_parts.append(g.drop(columns=["_dow", "_hour"]))

    return pd.concat(out_parts, ignore_index=True)


def detect_anomalies_robust(
    df: pd.DataFrame,
    value_col: str = "tx_count_pred",
    z_drop: float = -2.5,
    ratio_drop: float = 0.50,
    min_surge_val: float = 10.0,
    min_drop_base: float = 3.0,
) -> pd.DataFrame:
    """Detect volume surges and drops using clean median/MAD, channel thresholds, and GUICHET closed mask."""
    ts = pd.to_datetime(df["timestamp_hour"])
    data: Dict[str, Any] = {
        "timestamp_hour": ts,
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

    med_col = "clean_how_median" if "clean_how_median" in df.columns else "hist_how_tx_mean"
    mad_col = "clean_how_mad" if "clean_how_mad" in df.columns else "hist_how_tx_std"
    base_med = df[med_col].to_numpy(dtype=np.float64)
    base_mad = np.maximum(df[mad_col].to_numpy(dtype=np.float64), np.sqrt(np.maximum(base_med, 1.0)))

    z_score = np.where(is_valid, (vals - base_med) / np.maximum(base_mad, 1.0), np.nan)
    ratio = np.where(is_valid & (base_med >= min_drop_base), vals / np.maximum(base_med, 1.0), 1.0)

    z_pk_arr = df["channel"].astype(str).map(lambda c: CHANNEL_PEAK_Z.get(c, 2.5)).to_numpy(dtype=np.float64)
    r_pk_arr = df["channel"].astype(str).map(lambda c: CHANNEL_PEAK_RATIO.get(c, 1.45)).to_numpy(dtype=np.float64)

    is_guichet_closed = (
        (df["channel"].astype(str) == "GUICHET")
        & (ts.dt.day_of_week.isin([4, 5]) | (ts.dt.hour < 8) | (ts.dt.hour > 15))
    ).to_numpy()
    if "is_guichet_closed" in df.columns:
        is_guichet_closed = is_guichet_closed | df["is_guichet_closed"].to_numpy(dtype=bool)

    is_surge = is_valid & (~is_guichet_closed) & ((z_score >= z_pk_arr) | (ratio >= r_pk_arr)) & (vals >= min_surge_val)
    is_drop = is_valid & (~is_guichet_closed) & ((z_score <= z_drop) | (ratio <= ratio_drop)) & (base_med >= min_drop_base)

    has_cal = df.get("cal_event_count", pd.Series(0, index=df.index)).to_numpy(dtype=np.float64) > 0
    has_dec = df.get("dec_event_count", pd.Series(0, index=df.index)).to_numpy(dtype=np.float64) > 0
    has_reb = df.get("evt_is_sport_rebound_2h", pd.Series(0, index=df.index)).to_numpy(dtype=np.float64) > 0
    has_event = has_cal | has_dec | has_reb

    labels = np.full(len(df), "normal", dtype=object)
    labels[~is_valid] = "missing"
    labels[is_surge & has_event] = "pic_événement"
    labels[is_surge & (~has_event)] = "pic_inexpliqué"
    labels[is_drop & has_event] = "baisse_événement"
    labels[is_drop & (~has_event)] = "incident_baisse"

    out["value"] = vals
    out["baseline_median"] = np.round(base_med, 2)
    out["baseline_mean"] = np.round(base_med, 2)
    out["z_score"] = np.round(z_score, 3)
    out["ratio_vs_baseline"] = np.round(ratio, 3)
    out["has_active_event"] = has_event.astype(np.int8)
    out["detected_label"] = labels
    return out


def evaluate_peak_and_anomaly_detection(
    df: pd.DataFrame,
    peak_labels: pd.DataFrame,
    value_col: str = "tx_count_pred",
    gt_types_filter: Optional[tuple[str, ...]] = None,
) -> Dict[str, Any]:
    """Evaluate predicted (or observed) anomaly detection with separate window and hourly metrics."""
    det = detect_anomalies_robust(df, value_col=value_col)
    det = det.loc[det["detected_label"] != "missing"].copy()
    if det.empty:
        return {
            "evaluated_channel_hours": 0,
            "gt_windows": 0,
            "hit_windows": 0,
            "window_precision": 0.0,
            "window_recall": 0.0,
            "window_f1": 0.0,
            "hourly_precision": 0.0,
            "hourly_recall": 0.0,
            "hourly_f1": 0.0,
            "false_alarm_rate": 0.0,
        }

    ts_vals = det["timestamp_hour"]
    b_vals = det["bank_id"].to_numpy()
    c_vals = det["channel"].to_numpy()
    pred_flag = (det["detected_label"] != "normal").to_numpy()

    t_min, t_max = ts_vals.min(), ts_vals.max()
    sub_lbl = peak_labels.loc[
        (peak_labels["end_datetime"] >= t_min) & (peak_labels["start_datetime"] <= t_max)
    ].copy()
    if gt_types_filter is not None:
        sub_lbl = sub_lbl.loc[sub_lbl["label_type"].isin(gt_types_filter)].copy()

    gt_mask = np.zeros(len(det), dtype=bool)
    win_tp = 0
    for row in sub_lbl.itertuples(index=False):
        s_fl = pd.Timestamp(row.start_datetime).floor("1h")
        e_fl = pd.Timestamp(row.end_datetime).floor("1h")
        m = ((ts_vals >= s_fl) & (ts_vals <= e_fl)).to_numpy(dtype=bool, copy=True)
        m &= c_vals == str(row.channel)
        if pd.notna(row.bank_id) and str(row.bank_id).strip():
            m &= b_vals == str(row.bank_id)
        gt_mask |= m
        if np.any(m & pred_flag):
            win_tp += 1

    pred_episodes = 0
    pred_episodes_hit = 0
    for _, grp in det.assign(_pred=pred_flag, _gt=gt_mask).groupby(["bank_id", "channel"]):
        p_arr = grp["_pred"].to_numpy(dtype=bool)
        g_arr = grp["_gt"].to_numpy(dtype=bool)
        in_ep = False
        ep_hit = False
        for i in range(len(p_arr)):
            if p_arr[i]:
                if not in_ep:
                    in_ep = True
                    ep_hit = False
                    pred_episodes += 1
                if g_arr[i]:
                    ep_hit = True
            else:
                if in_ep and ep_hit:
                    pred_episodes_hit += 1
                in_ep = False
        if in_ep and ep_hit:
            pred_episodes_hit += 1

    win_rec = win_tp / max(1, len(sub_lbl))
    win_prec = pred_episodes_hit / max(1, pred_episodes)
    win_f1 = (2 * win_prec * win_rec / (win_prec + win_rec)) if (win_prec + win_rec) > 0 else 0.0

    tp = int(np.sum(pred_flag & gt_mask))
    fp = int(np.sum(pred_flag & (~gt_mask)))
    fn = int(np.sum((~pred_flag) & gt_mask))
    tn = int(np.sum((~pred_flag) & (~gt_mask)))
    prec = tp / max(1, tp + fp)
    rec = tp / max(1, tp + fn)
    f1 = (2 * prec * rec / (prec + rec)) if (prec + rec) > 0 else 0.0
    far = fp / max(1, fp + tn)

    return {
        "evaluated_channel_hours": int(len(det)),
        "gt_windows": int(len(sub_lbl)),
        "hit_windows": int(win_tp),
        "pred_episodes": int(pred_episodes),
        "hit_episodes": int(pred_episodes_hit),
        "window_precision": round(win_prec, 4),
        "window_recall": round(win_rec, 4),
        "window_f1": round(win_f1, 4),
        "tp_hours": tp,
        "fp_hours": fp,
        "fn_hours": fn,
        "hourly_precision": round(prec, 4),
        "hourly_recall": round(rec, 4),
        "hourly_f1": round(f1, 4),
        "false_alarm_rate": round(far, 4),
    }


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
    value_col: str = "tx_count_pred",
    z_peak: float = 2.5,
    z_drop: float = -2.2,
    ratio_peak: float = 1.45,
    ratio_drop: float = 0.55,
) -> Dict[str, Any]:
    """Evaluate peak detection on predicted (`tx_count_pred`) or actual values with separated metrics."""
    res = evaluate_peak_and_anomaly_detection(
        df=df,
        peak_labels=peak_labels,
        value_col=value_col,
    )
    return {
        **res,
        "labeled_windows_in_range": res["gt_windows"],
        "window_hit_rate": res["window_recall"],
        "hourly_anomaly_precision": res["hourly_precision"],
        "hourly_anomaly_recall": res["hourly_recall"],
        "hourly_anomaly_f1": res["hourly_f1"],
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
    include_pending: bool = False,
) -> pd.DataFrame:
    """Generate business-rule compliant alerts strictly framed as 'pic de volume attendu'."""
    pk_cfg = cfg.get("peak_detection", {})
    alert_label = str(pk_cfg.get("alert_label", "pic de volume attendu"))
    load_thresh = float(pk_cfg.get("volume_load_alert_ratio", 0.70))

    det = detect_anomalies_robust(
        forecast_df,
        value_col="tx_count_pred",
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
        include_pending=include_pending,
        exclude_propose=True,
    )
    return alerts[base_cols].sort_values(["tx_count_pred", "z_score"], ascending=[False, False]).reset_index(drop=True)
