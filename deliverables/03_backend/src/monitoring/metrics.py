"""Monitoring evaluation metrics broken down by horizon, bank, channel, model, and period."""

from __future__ import annotations

import json
import uuid
from typing import Any, Dict, List, Optional

import numpy as np
import pandas as pd

from .ingestion import parse_timestamp_to_utc
from .schema import MonitoringStore, utc_now_iso

SMAPE_ZERO_HANDLING_DOC = (
    "sMAPE uses 200 * |y_pred - y_true| / (|y_pred| + |y_true|) with 0/0 = 0.0 when both actual and "
    "prediction equal zero; `active_smape_pct` is always reported separately for rows where y_true > 0."
)


def compute_monitoring_metrics(
    y_true: np.ndarray,
    y_pred: np.ndarray,
) -> Dict[str, Any]:
    """Compute WAPE, MAE, RMSE, Bias, sMAPE (documented 0/0=0), and active sMAPE on non-NaN rows."""
    yt_all = np.asarray(y_true, dtype=np.float64)
    yp_all = np.asarray(y_pred, dtype=np.float64)
    valid = (~np.isnan(yt_all)) & (~np.isnan(yp_all))
    n = int(np.sum(valid))
    if n == 0:
        return {
            "n_rows": 0,
            "n_zero_actuals": 0,
            "actual_sum": 0.0,
            "pred_sum": 0.0,
            "wape_pct": None,
            "mae": None,
            "rmse": None,
            "bias": None,
            "bias_pct": None,
            "smape_pct": None,
            "active_smape_pct": None,
        }

    yt = yt_all[valid]
    yp = yp_all[valid]
    err = yp - yt
    abs_err = np.abs(err)
    sum_yt = float(np.sum(yt))
    sum_abs_yt = float(np.sum(np.abs(yt)))
    sum_yp = float(np.sum(yp))

    wape = (100.0 * float(np.sum(abs_err)) / sum_abs_yt) if sum_abs_yt > 0 else None
    mae = float(np.mean(abs_err))
    rmse = float(np.sqrt(np.mean(err**2)))
    bias = float(np.mean(err))
    bias_pct = (100.0 * (sum_yp - sum_yt) / sum_abs_yt) if sum_abs_yt > 0 else None

    denom = np.abs(yt) + np.abs(yp)
    smape_arr = np.divide(200.0 * abs_err, denom, out=np.zeros_like(abs_err), where=denom > 0)
    zero_actuals = int(np.sum(yt == 0))
    active = yt > 0
    active_smape = float(np.mean(smape_arr[active])) if np.any(active) else None

    return {
        "n_rows": n,
        "n_zero_actuals": zero_actuals,
        "actual_sum": round(sum_yt, 2),
        "pred_sum": round(sum_yp, 2),
        "wape_pct": round(wape, 4) if wape is not None else None,
        "mae": round(mae, 4),
        "rmse": round(rmse, 4),
        "bias": round(bias, 4),
        "bias_pct": round(bias_pct, 4) if bias_pct is not None else None,
        "smape_pct": round(float(np.mean(smape_arr)), 4),
        "active_smape_pct": round(active_smape, 4) if active_smape is not None else None,
    }


def load_matched_forecast_actuals(
    store: MonitoringStore,
    model_version: str,
    data_scope: str = "real",
    as_of_time: Optional[str] = None,
    start_time: Optional[str] = None,
    end_time: Optional[str] = None,
) -> pd.DataFrame:
    """Join forecasts with available actuals matching bank, channel, target_timestamp, and scope."""
    if data_scope not in ("real", "synthetic_demo"):
        raise ValueError("data_scope must be 'real' or 'synthetic_demo'.")
    syn_flag = 1 if data_scope == "synthetic_demo" else 0

    query = """
    SELECT
        f.forecast_id,
        f.created_at,
        f.target_timestamp,
        f.origin_timestamp,
        f.bank_id,
        f.channel,
        f.horizon_hours,
        f.model_version,
        f.tx_count_pred,
        f.tx_count_p10,
        f.tx_count_p50,
        f.tx_count_p90,
        f.approved_count_pred,
        f.declined_count_pred,
        f.amount_dzd_pred,
        a.actual_id,
        a.tx_count,
        a.approved_count,
        a.declined_count,
        a.amount_dzd,
        a.available_at,
        a.is_missing
    FROM forecast_records f
    INNER JOIN actual_records a
        ON f.bank_id = a.bank_id
       AND f.channel = a.channel
       AND f.target_timestamp = a.target_timestamp
    WHERE f.source_type = ?
      AND a.is_synthetic = ?
      AND f.model_version = ?
      AND f.created_at < f.target_timestamp
    """
    params: List[Any] = [data_scope, syn_flag, model_version]
    if as_of_time is not None:
        query += " AND a.available_at <= ?"
        params.append(parse_timestamp_to_utc(as_of_time).strftime("%Y-%m-%dT%H:%M:%SZ"))
    if start_time is not None:
        query += " AND f.target_timestamp >= ?"
        params.append(parse_timestamp_to_utc(start_time).strftime("%Y-%m-%dT%H:%M:%SZ"))
    if end_time is not None:
        query += " AND f.target_timestamp <= ?"
        params.append(parse_timestamp_to_utc(end_time).strftime("%Y-%m-%dT%H:%M:%SZ"))

    query += " ORDER BY f.target_timestamp, f.bank_id, f.channel"

    with store.connect() as conn:
        df = pd.read_sql_query(query, conn, params=params)

    # Extra pandas timestamp check across timezone normalization
    if not df.empty:
        c_ts = pd.to_datetime(df["created_at"], format="ISO8601", utc=True)
        t_ts = pd.to_datetime(df["target_timestamp"], format="ISO8601", utc=True)
        valid_order = c_ts < t_ts
        if as_of_time is not None:
            av_ts = pd.to_datetime(df["available_at"], format="ISO8601", utc=True)
            valid_order = valid_order & (av_ts <= parse_timestamp_to_utc(as_of_time))
        df = df.loc[valid_order].reset_index(drop=True)
    return df


def evaluate_forecasts_vs_actuals(
    store: MonitoringStore,
    model_version: str = "v1.0.0-champion",
    data_scope: str = "real",
    as_of_time: Optional[str] = None,
    start_time: Optional[str] = None,
    end_time: Optional[str] = None,
    evaluation_period: Optional[str] = None,
    persist: bool = True,
    actor: str = "monitoring_engine",
) -> Dict[str, Any]:
    """Compute matched forecast-vs-actual metrics broken down by horizon, bank, channel, and target."""
    df = load_matched_forecast_actuals(
        store,
        model_version=model_version,
        data_scope=data_scope,
        as_of_time=as_of_time,
        start_time=start_time,
        end_time=end_time,
    )

    if df.empty:
        return {
            "eval_id": None,
            "model_version": model_version,
            "data_scope": data_scope,
            "evaluation_period": evaluation_period or "empty",
            "n_matched_rows": 0,
            "n_missing_actuals": 0,
            "n_zero_actuals": 0,
            "smape_handling": SMAPE_ZERO_HANDLING_DOC,
            "metrics_overall": compute_monitoring_metrics(np.array([]), np.array([])),
            "metrics_by_horizon": {},
            "metrics_by_bank": {},
            "metrics_by_channel": {},
            "secondary_targets": {},
        }

    missing_mask = (df["is_missing"].astype(int) == 1) | df["tx_count"].isna()
    n_missing = int(missing_mask.sum())
    valid_df = df.loc[~missing_mask].copy()

    t_min = str(df["target_timestamp"].min())
    t_max = str(df["target_timestamp"].max())
    period_label = evaluation_period or f"{t_min}..{t_max}"

    overall = compute_monitoring_metrics(
        valid_df["tx_count"].to_numpy(dtype=np.float64),
        valid_df["tx_count_pred"].to_numpy(dtype=np.float64),
    )

    # Interval empirical coverage on valid rows
    if not valid_df.empty:
        yt_v = valid_df["tx_count"].to_numpy(dtype=np.float64)
        lo_v = valid_df["tx_count_p10"].to_numpy(dtype=np.float64)
        hi_v = valid_df["tx_count_p90"].to_numpy(dtype=np.float64)
        overall["interval_coverage_80pct"] = round(float(np.mean((yt_v >= lo_v) & (yt_v <= hi_v))), 4)
        overall["mean_interval_width"] = round(float(np.mean(np.maximum(0.0, hi_v - lo_v))), 2)
    else:
        overall["interval_coverage_80pct"] = None
        overall["mean_interval_width"] = None

    by_horizon: Dict[str, Any] = {}
    for h_val, grp in valid_df.groupby("horizon_hours"):
        by_horizon[str(int(h_val))] = compute_monitoring_metrics(
            grp["tx_count"].to_numpy(dtype=np.float64),
            grp["tx_count_pred"].to_numpy(dtype=np.float64),
        )

    by_bank: Dict[str, Any] = {}
    for bnk, grp in valid_df.groupby("bank_id"):
        by_bank[str(bnk)] = compute_monitoring_metrics(
            grp["tx_count"].to_numpy(dtype=np.float64),
            grp["tx_count_pred"].to_numpy(dtype=np.float64),
        )

    by_channel: Dict[str, Any] = {}
    for ch, grp in valid_df.groupby("channel"):
        by_channel[str(ch)] = compute_monitoring_metrics(
            grp["tx_count"].to_numpy(dtype=np.float64),
            grp["tx_count_pred"].to_numpy(dtype=np.float64),
        )

    # Secondary targets evaluated strictly where BOTH actual & pred values exist
    secondary: Dict[str, Any] = {}
    for tgt_col, pred_col in (
        ("approved_count", "approved_count_pred"),
        ("declined_count", "declined_count_pred"),
        ("amount_dzd", "amount_dzd_pred"),
    ):
        sec_mask = valid_df[tgt_col].notna() & valid_df[pred_col].notna()
        if sec_mask.any():
            secondary[tgt_col] = compute_monitoring_metrics(
                valid_df.loc[sec_mask, tgt_col].to_numpy(dtype=np.float64),
                valid_df.loc[sec_mask, pred_col].to_numpy(dtype=np.float64),
            )

    eval_id = f"eval_{uuid.uuid4().hex[:12]}"
    result = {
        "eval_id": eval_id,
        "run_at": utc_now_iso(),
        "model_version": model_version,
        "data_scope": data_scope,
        "evaluation_period": period_label,
        "n_matched_rows": len(valid_df),
        "n_missing_actuals": n_missing,
        "n_zero_actuals": int(overall["n_zero_actuals"]),
        "smape_handling": SMAPE_ZERO_HANDLING_DOC,
        "metrics_overall": overall,
        "metrics_by_horizon": by_horizon,
        "metrics_by_bank": by_bank,
        "metrics_by_channel": by_channel,
        "secondary_targets": secondary,
    }

    if persist:
        with store.connect() as conn:
            conn.execute(
                """
                INSERT INTO evaluation_runs (
                    eval_id, run_at, evaluation_period, model_version, data_scope,
                    n_matched_rows, n_missing_actuals, n_zero_actuals,
                    metrics_overall_json, metrics_by_horizon_json,
                    metrics_by_bank_json, metrics_by_channel_json, secondary_targets_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    eval_id,
                    result["run_at"],
                    period_label,
                    model_version,
                    data_scope,
                    result["n_matched_rows"],
                    result["n_missing_actuals"],
                    result["n_zero_actuals"],
                    json.dumps(overall),
                    json.dumps(by_horizon),
                    json.dumps(by_bank),
                    json.dumps(by_channel),
                    json.dumps(secondary),
                ),
            )
            store.log_audit(
                "monitoring_run",
                actor=actor,
                entity_id=eval_id,
                details={
                    "model_version": model_version,
                    "data_scope": data_scope,
                    "n_matched_rows": len(valid_df),
                    "wape_pct": overall["wape_pct"],
                },
                conn=conn,
            )

    return result
