"""Data loading, deduplication, official grain aggregation, missingness preservation, and future grid."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import pandas as pd

from .config import ProjectPaths


RAW_SERIES_KEY = ["bank_id", "channel", "tx_type"]
RAW_ROW_KEY = ["timestamp_hour", "bank_id", "channel", "tx_type"]
GRAIN_SERIES_KEYS = {
    "bank_channel": ["bank_id", "channel"],
    "bank_channel_tx_type": ["bank_id", "channel", "tx_type"],
}
TARGET_COLS = ["tx_count", "approved_count", "declined_count", "amount_dzd"]


def get_series_key(grain: str = "bank_channel") -> List[str]:
    """Return grouping key columns for the configured forecasting grain."""
    if grain not in GRAIN_SERIES_KEYS:
        raise ValueError(f"Unsupported grain '{grain}'. Choose from {list(GRAIN_SERIES_KEYS)}.")
    return list(GRAIN_SERIES_KEYS[grain])


def get_row_key(grain: str = "bank_channel") -> List[str]:
    """Return unique hourly row key columns for the configured forecasting grain."""
    return ["timestamp_hour"] + get_series_key(grain)


@dataclass
class RawDatasets:
    """Container for all 7 raw DataFrames."""

    banks: pd.DataFrame
    users: pd.DataFrame
    transactions: pd.DataFrame
    calendar_events: pd.DataFrame
    declared_events: pd.DataFrame
    event_audit_log: pd.DataFrame
    peak_labels: pd.DataFrame


def load_raw_datasets(paths: ProjectPaths) -> RawDatasets:
    """Load all 7 raw CSV files with canonical UTC+1 timezone-aware timestamps."""
    banks = pd.read_csv(paths.raw_file("banks.csv"))
    for col in ("launch_TPE", "launch_GAB", "launch_ECOMMERCE", "launch_MOBILE", "launch_GUICHET"):
        banks[col] = pd.to_datetime(banks[col])

    users = pd.read_csv(paths.raw_file("users.csv"))
    users["created_at"] = pd.to_datetime(users["created_at"])

    tx = pd.read_csv(
        paths.raw_file("transactions_hourly_train.csv"),
        dtype={
            "bank_id": "string",
            "channel": "string",
            "tx_type": "string",
            "tx_count": "float64",
            "approved_count": "float64",
            "declined_count": "float64",
            "amount_dzd": "float64",
        },
    )
    tx["timestamp_hour"] = pd.to_datetime(tx["timestamp_hour"])

    cal = pd.read_csv(paths.raw_file("calendar_events.csv"))
    cal["start_datetime"] = pd.to_datetime(cal["start_datetime"])
    cal["end_datetime"] = pd.to_datetime(cal["end_datetime"])

    dec = pd.read_csv(paths.raw_file("declared_events.csv"))
    for col in ("start_datetime", "end_datetime", "declared_at", "validated_at"):
        dec[col] = pd.to_datetime(dec[col], errors="coerce")

    aud = pd.read_csv(paths.raw_file("event_audit_log.csv"))
    aud["action_timestamp"] = pd.to_datetime(aud["action_timestamp"])

    pk = pd.read_csv(paths.raw_file("peak_labels_train.csv"))
    pk["start_datetime"] = pd.to_datetime(pk["start_datetime"])
    pk["end_datetime"] = pd.to_datetime(pk["end_datetime"])

    return RawDatasets(
        banks=banks,
        users=users,
        transactions=tx,
        calendar_events=cal,
        declared_events=dec,
        event_audit_log=aud,
        peak_labels=pk,
    )


def deduplicate_transactions(
    df: pd.DataFrame,
    strategy: str = "keep_first",
) -> Tuple[pd.DataFrame, int]:
    """Remove duplicate `(timestamp_hour, bank_id, channel, tx_type)` rows."""
    n_before = len(df)
    if strategy == "mean_numeric":
        agg = {
            "tx_count": "mean",
            "approved_count": "mean",
            "declined_count": "mean",
            "amount_dzd": "mean",
        }
        deduped = df.groupby(RAW_ROW_KEY, as_index=False, observed=True).agg(agg)
    else:
        deduped = df.drop_duplicates(subset=RAW_ROW_KEY, keep="first").copy()
    deduped = deduped.sort_values(RAW_ROW_KEY).reset_index(drop=True)
    return deduped, n_before - len(deduped)


def aggregate_to_grain(
    deduped_df: pd.DataFrame,
    grain: str = "bank_channel",
) -> pd.DataFrame:
    """Aggregate deduplicated transactions to the official forecasting grain.

    Preserves missingness strictly: `sum(min_count=1)` returns `NaN` when all
    constituent measurements at a `(timestamp_hour, bank_id, channel)` are missing,
    and returns `0.0` only when genuine `0` activity was observed.
    """
    if grain == "bank_channel_tx_type":
        out = deduped_df.copy()
    elif grain == "bank_channel":
        grp_cols = ["timestamp_hour", "bank_id", "channel"]
        # Use min_count=1 so missing rows remain NaN and are NEVER converted to 0.0
        agg_dict = {col: (col, lambda s: s.sum(min_count=1)) for col in TARGET_COLS}
        # Vectorized pandas groupby sum(min_count=1)
        out = (
            deduped_df.groupby(grp_cols, as_index=False, observed=True)[TARGET_COLS]
            .sum(min_count=1)
        )
    else:
        raise ValueError(f"Unsupported grain: {grain}")

    out["is_missing_raw"] = out["tx_count"].isna().astype(np.int8)

    # Derive approval_rate ONLY on non-missing rows (preserve NaN on missing rows)
    out["approval_rate"] = np.where(
        out["is_missing_raw"] == 1,
        np.nan,
        np.where(
            out["tx_count"] > 0,
            np.clip(out["approved_count"] / np.maximum(out["tx_count"], 1.0), 0.0, 1.0),
            np.nan,
        ),
    )
    out = out.sort_values(get_row_key(grain)).reset_index(drop=True)
    return out


def attach_outage_and_peak_flags(
    df: pd.DataFrame,
    peak_labels: pd.DataFrame,
    max_label_end_time: Optional[pd.Timestamp] = None,
) -> pd.DataFrame:
    """Flag historical maintenance/incident/peak windows without touching future labels.

    Uses hour-floored inclusive endpoints (`start.floor('1h') <= ts <= end.floor('1h')`)
    so sub-hour starts like `01:30` are matched to their `[01:00, 02:00)` hourly bin.
    """
    out = df.copy()
    out["is_known_maintenance"] = np.int8(0)
    out["is_known_incident_drop"] = np.int8(0)
    out["is_labeled_peak_event"] = np.int8(0)

    if peak_labels.empty:
        return out

    pk = peak_labels.copy()
    if max_label_end_time is not None:
        pk = pk.loc[pk["start_datetime"] < max_label_end_time].copy()
        if pk.empty:
            return out

    ts_vals = out["timestamp_hour"]
    bank_vals = out["bank_id"].astype(str).to_numpy()
    ch_vals = out["channel"].astype(str).to_numpy()

    maint_mask = np.zeros(len(out), dtype=bool)
    inc_mask = np.zeros(len(out), dtype=bool)
    peak_mask = np.zeros(len(out), dtype=bool)

    for row in pk.itertuples(index=False):
        s_floor = pd.Timestamp(row.start_datetime).floor("1h")
        e_floor = pd.Timestamp(row.end_datetime).floor("1h")
        if max_label_end_time is not None and e_floor >= max_label_end_time:
            e_floor = max_label_end_time - pd.Timedelta(hours=1)
        if e_floor < s_floor:
            continue

        t_mask = ((ts_vals >= s_floor) & (ts_vals <= e_floor)).to_numpy(dtype=bool)
        c_mask = ch_vals == str(row.channel)
        if pd.notna(row.bank_id) and str(row.bank_id).strip() != "":
            full_mask = t_mask & c_mask & (bank_vals == str(row.bank_id))
        else:
            full_mask = t_mask & c_mask

        ltype = str(row.label_type)
        if ltype == "maintenance":
            maint_mask |= full_mask
        elif ltype == "incident_baisse":
            inc_mask |= full_mask
        elif ltype in ("pic_événement", "pic_inexpliqué"):
            peak_mask |= full_mask

    out["is_known_maintenance"] = maint_mask.astype(np.int8)
    out["is_known_incident_drop"] = inc_mask.astype(np.int8)
    out["is_labeled_peak_event"] = peak_mask.astype(np.int8)
    return out


def preprocess_transactions(
    raw: RawDatasets,
    cfg: Dict[str, Any],
) -> Tuple[pd.DataFrame, Dict[str, Any]]:
    """Run deterministic preprocessing preserving missingness and aggregating to official grain."""
    data_cfg = cfg.get("data", {})
    prep_cfg = cfg.get("preprocessing", {})
    grain = str(data_cfg.get("grain", "bank_channel"))

    deduped, n_dups = deduplicate_transactions(
        raw.transactions,
        strategy=prep_cfg.get("deduplicate_strategy", "keep_first"),
    )
    aggregated = aggregate_to_grain(deduped, grain=grain)
    cleaned = attach_outage_and_peak_flags(aggregated, raw.peak_labels)
    cleaned["is_future"] = np.int8(0)

    series_key = get_series_key(grain)
    stats = {
        "grain": grain,
        "raw_rows": int(len(raw.transactions)),
        "duplicates_removed": int(n_dups),
        "clean_rows": int(len(cleaned)),
        "missing_raw_rows": int(cleaned["is_missing_raw"].sum()),
        "genuine_zero_tx_rows": int(((cleaned["is_missing_raw"] == 0) & (cleaned["tx_count"] == 0)).sum()),
        "known_maintenance_rows": int(cleaned["is_known_maintenance"].sum()),
        "known_incident_rows": int(cleaned["is_known_incident_drop"].sum()),
        "series_count": int(cleaned.groupby(series_key, observed=True).ngroups),
    }
    return cleaned, stats


def build_future_grid(
    clean_train: pd.DataFrame,
    forecast_start: str = "2026-11-01T00:00:00+01:00",
    forecast_end: str = "2026-11-30T23:00:00+01:00",
    grain: str = "bank_channel",
) -> pd.DataFrame:
    """Create the exact hourly forecast grid (e.g., 720h x 25 bank x channel = 18,000 rows)."""
    series_key = get_series_key(grain)
    row_key = get_row_key(grain)
    series_df = (
        clean_train[series_key].drop_duplicates().sort_values(series_key).reset_index(drop=True)
    )
    hours = pd.date_range(start=forecast_start, end=forecast_end, freq="1h")

    hours_df = pd.DataFrame({"timestamp_hour": hours, "_k": 1})
    series_df["_k"] = 1
    grid = hours_df.merge(series_df, on="_k", how="inner").drop(columns=["_k"])

    for col in TARGET_COLS + ["approval_rate"]:
        grid[col] = np.nan
    for flag in ("is_known_maintenance", "is_known_incident_drop", "is_labeled_peak_event", "is_missing_raw"):
        grid[flag] = np.int8(0)
    grid["is_future"] = np.int8(1)
    grid = grid.sort_values(row_key).reset_index(drop=True)
    return grid
