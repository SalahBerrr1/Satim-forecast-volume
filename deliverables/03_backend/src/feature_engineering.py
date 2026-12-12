"""Leakage-safe feature engineering with uniform 720h block-origin historical snapshots."""

from __future__ import annotations

from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import pandas as pd

from .event_intelligence import build_event_feature_grid
from .preprocessing import get_row_key, get_series_key


CATEGORICAL_COLS_BY_GRAIN = {
    "bank_channel": ["bank_id", "channel", "bank_type", "card_network"],
    "bank_channel_tx_type": ["bank_id", "channel", "tx_type", "bank_type", "card_network"],
}
ALL_CATEGORICAL_COLS = ["bank_id", "channel", "tx_type", "bank_type", "card_network"]


def add_calendar_and_cyclical_features(df: pd.DataFrame) -> pd.DataFrame:
    """Add Algerian calendar, banking-hour, and cyclical Fourier features."""
    out = df.copy()
    ts = out["timestamp_hour"]
    hour = ts.dt.hour.astype(np.float32)
    dow = ts.dt.day_of_week.astype(np.float32)  # Mon=0 .. Fri=4, Sat=5, Sun=6
    dom = ts.dt.day.astype(np.float32)
    doy = ts.dt.day_of_year.astype(np.float32)
    month = ts.dt.month.astype(np.float32)

    out["hour"] = hour
    out["dayofweek"] = dow
    out["day_of_month"] = dom
    out["month"] = month

    # Algeria weekend is Friday (4) and Saturday (5); workweek is Sunday (6) - Thursday (3)
    out["is_algerian_weekend"] = ts.dt.day_of_week.isin([4, 5]).astype(np.float32)
    out["is_friday"] = (ts.dt.day_of_week == 4).astype(np.float32)
    out["is_bank_open_hour"] = (
        (out["is_algerian_weekend"] == 0) & (hour >= 8) & (hour <= 16)
    ).astype(np.float32)
    out["is_month_start_3d"] = (dom <= 3).astype(np.float32)
    out["is_month_end_3d"] = (dom >= 28).astype(np.float32)
    out["is_pay_window_day"] = ((dom >= 15) & (dom <= 28)).astype(np.float32)

    out["hour_sin"] = np.sin(2.0 * np.pi * hour / 24.0).astype(np.float32)
    out["hour_cos"] = np.cos(2.0 * np.pi * hour / 24.0).astype(np.float32)
    out["hour_sin2"] = np.sin(4.0 * np.pi * hour / 24.0).astype(np.float32)
    out["hour_cos2"] = np.cos(4.0 * np.pi * hour / 24.0).astype(np.float32)
    out["dow_sin"] = np.sin(2.0 * np.pi * dow / 7.0).astype(np.float32)
    out["dow_cos"] = np.cos(2.0 * np.pi * dow / 7.0).astype(np.float32)
    out["doy_sin"] = np.sin(2.0 * np.pi * doy / 365.25).astype(np.float32)
    out["doy_cos"] = np.cos(2.0 * np.pi * doy / 365.25).astype(np.float32)

    origin = pd.Timestamp("2025-01-01T00:00:00+01:00")
    out["days_since_2025"] = ((ts - origin).dt.total_seconds() / 86400.0).astype(np.float32)
    return out


def add_bank_static_features(df: pd.DataFrame, banks: pd.DataFrame) -> pd.DataFrame:
    """Merge bank structural capacity and channel maturity (`months_since_launch`)."""
    bank_cols = [
        "bank_id",
        "bank_type",
        "card_network",
        "estimated_active_cards",
        "gab_count",
        "tpe_count",
        "branch_count",
        "capacity_tx_per_hour",
        "launch_TPE",
        "launch_GAB",
        "launch_ECOMMERCE",
        "launch_MOBILE",
        "launch_GUICHET",
    ]
    out = df.merge(banks[bank_cols], on="bank_id", how="left")

    launch_ts = pd.Series(pd.NaT, index=out.index, dtype=out["timestamp_hour"].dtype)
    for ch in ("TPE", "GAB", "ECOMMERCE", "MOBILE", "GUICHET"):
        mask = out["channel"] == ch
        if mask.any():
            launch_ts.loc[mask] = pd.to_datetime(out.loc[mask, f"launch_{ch}"]).astype(
                out["timestamp_hour"].dtype
            )

    days_launched = (out["timestamp_hour"] - launch_ts).dt.total_seconds() / 86400.0
    out["months_since_launch"] = np.maximum(0.0, days_launched / 30.4375).astype(np.float32)
    out["log_active_cards"] = np.log1p(out["estimated_active_cards"].astype(np.float64)).astype(np.float32)
    out["log_capacity"] = np.log1p(out["capacity_tx_per_hour"].astype(np.float64)).astype(np.float32)

    out = out.drop(
        columns=["launch_TPE", "launch_GAB", "launch_ECOMMERCE", "launch_MOBILE", "launch_GUICHET"]
    )
    return out


def add_origin_safe_historical_features(
    df: pd.DataFrame,
    forecast_origin: Optional[pd.Timestamp] = None,
    grain: str = "bank_channel",
    block_horizon_hours: int = 720,
    profile_window_days: int = 56,
    recent_window_days: int = 28,
    short_window_days: int = 7,
) -> pd.DataFrame:
    """Compute uniform 720h block-origin-anchored historical features with zero leakage.

    Every timestamp `t` belongs to a 720h horizon block `b = floor((t - forecast_origin) / 720h)`.
    Block `b = 0` is `[forecast_origin, forecast_origin + 719h]`.
    For EVERY row in block `b`, historical features (`hist_*`) are computed STRICTLY from
    non-missing, non-outage historical observations with `timestamp_hour < block_origin(b)`:
    - Missing measurements (`is_missing_raw == 1`) remain `NaN` and are skipped by rolling stats
      (never converted to `0`).
    - Both training blocks (`b < 0`) and validation/submission blocks (`b >= 0`) observe the exact
      same pre-block 720h-horizon snapshot structure, eliminating train/inference feature skew.
    """
    series_key = get_series_key(grain)
    row_key = get_row_key(grain)
    out = df.sort_values(series_key + ["timestamp_hour"]).reset_index(drop=True).copy()

    if forecast_origin is None:
        future_rows = out.loc[out["is_future"] == 1, "timestamp_hour"]
        forecast_origin = (
            future_rows.min()
            if not future_rows.empty
            else out["timestamp_hour"].max() + pd.Timedelta(hours=1)
        )

    hist_mask = out["timestamp_hour"] < forecast_origin
    is_obs = (out["is_missing_raw"] == 0) & out["tx_count"].notna()
    valid_hist = hist_mask & is_obs

    # Exclude known historical maintenance/incidents strictly < forecast_origin from clean baselines
    if "is_known_maintenance" in out.columns:
        valid_base = valid_hist & (out["is_known_maintenance"] == 0) & (out["is_known_incident_drop"] == 0)
    else:
        valid_base = valid_hist

    out["_tx_base"] = np.where(valid_base, out["tx_count"].astype(np.float64), np.nan)
    out["_app_base"] = np.where(valid_base, out["approval_rate"].astype(np.float64), np.nan)
    out["_amt_base"] = np.where(valid_base, out["amount_dzd"].astype(np.float64), np.nan)
    out["_dow"] = out["timestamp_hour"].dt.day_of_week
    out["_hour"] = out["timestamp_hour"].dt.hour

    # Assign 720h block ID aligned to forecast_origin so [forecast_origin, forecast_origin+719h] is block 0
    hours_from_origin = (out["timestamp_hour"] - forecast_origin).dt.total_seconds() / 3600.0
    out["_block_id"] = np.floor(hours_from_origin / float(block_horizon_hours)).astype(np.int64)
    # Collapse any block_id > 0 into block 0 snapshot (all future rows use forecast_origin snapshot)
    out["_snap_block_id"] = np.minimum(out["_block_id"], 0)
    out["hours_into_horizon"] = np.where(
        out["_block_id"] >= 0,
        hours_from_origin,
        hours_from_origin - out["_block_id"] * float(block_horizon_hours),
    ).astype(np.float32)

    # 1. Compute trailing series rolling stats ending at each hour (strictly masked < forecast_origin)
    grp = out.groupby(series_key, observed=True, sort=False)
    out["_r28_tx"] = grp["_tx_base"].transform(
        lambda s: s.rolling(recent_window_days * 24, min_periods=24).mean()
    )
    out["_r7_tx"] = grp["_tx_base"].transform(
        lambda s: s.rolling(short_window_days * 24, min_periods=12).mean()
    )
    out["_r28_app"] = grp["_app_base"].transform(
        lambda s: s.rolling(recent_window_days * 24, min_periods=12).mean()
    )
    out["_r28_amt"] = grp["_amt_base"].transform(
        lambda s: s.rolling(recent_window_days * 24, min_periods=24).mean()
    )

    # Snapshot at end of each block `b - 1` -> joined onto block `b`!
    # Mask >= forecast_origin before taking block-end snapshots so >= forecast_origin NEVER leaks.
    hist_only = out.loc[hist_mask].copy()
    if hist_only.empty:
        for col in (
            "hist_series_28d_mean",
            "hist_series_7d_mean",
            "hist_series_app_rate_28d",
            "hist_series_amount_28d_mean",
            "hist_how_tx_mean",
            "hist_how_tx_std",
            "hist_how_app_rate",
            "hist_how_amount_mean",
            "hist_lag_recent_how_tx",
        ):
            out[col] = np.nan
    else:
        # Series-level snapshots at the end of block (b_prev), applied to snap_block_id = b_prev + 1
        ser_end = (
            hist_only.groupby(series_key + ["_block_id"], observed=True, sort=False)
            .last()
            .reset_index()
        )
        ser_end["_snap_block_id"] = ser_end["_block_id"] + 1
        ser_snap = ser_end[
            series_key + ["_snap_block_id", "_r28_tx", "_r7_tx", "_r28_app", "_r28_amt"]
        ].rename(
            columns={
                "_r28_tx": "hist_series_28d_mean",
                "_r7_tx": "hist_series_7d_mean",
                "_r28_app": "hist_series_app_rate_28d",
                "_r28_amt": "hist_series_amount_28d_mean",
            }
        )
        # Forward-fill across any gap blocks if needed (within each series)
        out = out.merge(ser_snap, on=series_key + ["_snap_block_id"], how="left")

        # 2. Hour-of-week rolling stats per (series, dow, hour) strictly inside hist_only
        n_weeks_win = max(4, int(np.ceil(profile_window_days / 7.0)))
        how_keys = series_key + ["_dow", "_hour"]
        how_grp = hist_only.groupby(how_keys, observed=True, sort=False)
        hist_only["_how_tx_mean"] = how_grp["_tx_base"].transform(
            lambda s: s.rolling(n_weeks_win, min_periods=1).mean()
        )
        hist_only["_how_tx_std"] = how_grp["_tx_base"].transform(
            lambda s: s.rolling(n_weeks_win, min_periods=2).std()
        )
        hist_only["_how_app_mean"] = how_grp["_app_base"].transform(
            lambda s: s.rolling(n_weeks_win, min_periods=1).mean()
        )
        hist_only["_how_amt_mean"] = how_grp["_amt_base"].transform(
            lambda s: s.rolling(n_weeks_win, min_periods=1).mean()
        )
        hist_only["_how_last_obs"] = how_grp["_tx_base"].ffill()

        how_end = (
            hist_only.groupby(how_keys + ["_block_id"], observed=True, sort=False)
            .last()
            .reset_index()
        )
        how_end["_snap_block_id"] = how_end["_block_id"] + 1
        how_snap = how_end[
            how_keys
            + [
                "_snap_block_id",
                "_how_tx_mean",
                "_how_tx_std",
                "_how_app_mean",
                "_how_amt_mean",
                "_how_last_obs",
            ]
        ].rename(
            columns={
                "_how_tx_mean": "hist_how_tx_mean",
                "_how_tx_std": "hist_how_tx_std",
                "_how_app_mean": "hist_how_app_rate",
                "_how_amt_mean": "hist_how_amount_mean",
                "_how_last_obs": "hist_lag_recent_how_tx",
            }
        )
        out = out.merge(how_snap, on=how_keys + ["_snap_block_id"], how="left")

    # Fill cold-start earliest block or rare missing DOW-hour cells cleanly (without touching future targets)
    out["hist_series_28d_mean"] = out["hist_series_28d_mean"].fillna(out["hist_how_tx_mean"]).fillna(0.0).astype(np.float32)
    out["hist_series_7d_mean"] = out["hist_series_7d_mean"].fillna(out["hist_series_28d_mean"]).fillna(0.0).astype(np.float32)
    out["hist_series_app_rate_28d"] = out["hist_series_app_rate_28d"].fillna(0.95).astype(np.float32)
    out["hist_series_amount_28d_mean"] = out["hist_series_amount_28d_mean"].fillna(0.0).astype(np.float32)

    out["hist_how_tx_mean"] = out["hist_how_tx_mean"].fillna(out["hist_series_28d_mean"]).fillna(0.0).astype(np.float32)
    out["hist_how_tx_std"] = out["hist_how_tx_std"].fillna(0.0).astype(np.float32)
    out["hist_how_app_rate"] = out["hist_how_app_rate"].fillna(out["hist_series_app_rate_28d"]).fillna(0.95).astype(np.float32)
    out["hist_how_amount_mean"] = out["hist_how_amount_mean"].fillna(out["hist_series_amount_28d_mean"]).fillna(0.0).astype(np.float32)
    out["hist_lag_recent_how_tx"] = out["hist_lag_recent_how_tx"].fillna(out["hist_how_tx_mean"]).fillna(0.0).astype(np.float32)

    out["hist_series_trend_ratio"] = np.where(
        out["hist_series_28d_mean"] > 1.0,
        out["hist_series_7d_mean"] / np.maximum(out["hist_series_28d_mean"], 1.0),
        1.0,
    ).astype(np.float32)

    out["log_hist_how_tx_mean"] = np.log1p(np.maximum(0.0, out["hist_how_tx_mean"])).astype(np.float32)
    out["log_hist_series_28d_mean"] = np.log1p(np.maximum(0.0, out["hist_series_28d_mean"])).astype(np.float32)
    out["log_hist_how_amount_mean"] = np.log1p(np.maximum(0.0, out["hist_how_amount_mean"])).astype(np.float32)

    drop_tmp = [
        "_tx_base",
        "_app_base",
        "_amt_base",
        "_dow",
        "_hour",
        "_block_id",
        "_snap_block_id",
        "_r28_tx",
        "_r7_tx",
        "_r28_app",
        "_r28_amt",
    ]
    out = out.drop(columns=[c for c in drop_tmp if c in out.columns])
    out = out.sort_values(row_key).reset_index(drop=True)
    return out


def build_feature_table(
    combined_df: pd.DataFrame,
    banks: pd.DataFrame,
    calendar_events: pd.DataFrame,
    declared_events: pd.DataFrame,
    cfg: Dict[str, Any],
    forecast_origin: Optional[pd.Timestamp] = None,
    viewer_bank_id: Optional[str] = None,
    audit_log_df: Optional[pd.DataFrame] = None,
    enforce_as_of_time: Optional[bool] = None,
    include_pending: bool = False,
) -> Tuple[pd.DataFrame, List[str]]:
    """Build the full leakage-safe feature table and return `(df, feature_columns)`."""
    data_cfg = cfg.get("data", {})
    feat_cfg = cfg.get("features", {})
    grain = str(data_cfg.get("grain", "bank_channel"))
    isolation_mode = data_cfg.get("isolation_mode", "central_public_only")
    if enforce_as_of_time is None:
        enforce_as_of_time = bool(data_cfg.get("backtest_enforce_as_of_time", True))
    as_of_time = forecast_origin if enforce_as_of_time else None

    df = add_calendar_and_cyclical_features(combined_df)
    df = add_bank_static_features(df, banks)

    event_grid = build_event_feature_grid(
        timestamps=df["timestamp_hour"].unique(),
        banks=banks,
        calendar_events=calendar_events,
        declared_events=declared_events,
        isolation_mode=isolation_mode,
        viewer_bank_id=viewer_bank_id,
        as_of_time=as_of_time,
        audit_log_df=audit_log_df,
        include_pending=include_pending,
    )
    df = df.merge(event_grid, on=["timestamp_hour", "bank_id", "channel"], how="left")

    df = add_origin_safe_historical_features(
        df,
        forecast_origin=forecast_origin,
        grain=grain,
        block_horizon_hours=int(feat_cfg.get("block_horizon_hours", 720)),
        profile_window_days=int(feat_cfg.get("profile_window_days", 56)),
        recent_window_days=int(feat_cfg.get("recent_window_days", 28)),
        short_window_days=int(feat_cfg.get("short_window_days", 7)),
    )

    cat_cols = CATEGORICAL_COLS_BY_GRAIN.get(grain, ALL_CATEGORICAL_COLS)
    for col in cat_cols:
        if col in df.columns:
            df[col] = df[col].astype("category")

    non_feature_cols = {
        "timestamp_hour",
        "tx_count",
        "approved_count",
        "declined_count",
        "amount_dzd",
        "approval_rate",
        "is_known_maintenance",
        "is_known_incident_drop",
        "is_labeled_peak_event",
        "is_missing_raw",
        "is_future",
    }
    feature_cols = [c for c in df.columns if c not in non_feature_cols]
    return df, feature_cols
