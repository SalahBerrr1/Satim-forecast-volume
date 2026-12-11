"""Post-processing helpers: GUICHET closed/holiday zero mask and ordered raw-space conformal bounds."""

from __future__ import annotations

from typing import Optional

import numpy as np
import pandas as pd

from .event_intelligence import filter_calendar_events_as_of
from .uncertainty import ConformalIntervalCalibrator


def get_guichet_zero_mask(
    df: pd.DataFrame,
    calendar_events: Optional[pd.DataFrame] = None,
    as_of_time: Optional[pd.Timestamp] = None,
    audit_log_df: Optional[pd.DataFrame] = None,
) -> np.ndarray:
    """Return mask for GUICHET closed hours (Fri/Sat, <08h, >=16h) and verified national/religious holidays."""
    ts = pd.to_datetime(df["timestamp_hour"])
    is_guichet = (df["channel"].astype(str) == "GUICHET").to_numpy()
    is_closed = (ts.dt.day_of_week.isin([4, 5]) | (ts.dt.hour < 8) | (ts.dt.hour > 15)).to_numpy()

    is_hol = np.zeros(len(df), dtype=bool)
    if calendar_events is not None and not calendar_events.empty:
        cal = filter_calendar_events_as_of(
            calendar_events,
            as_of_time=as_of_time,
            audit_log_df=audit_log_df,
            exclude_propose=True,
        )
        hol_hours: set[pd.Timestamp] = set()
        for row in cal.itertuples(index=False):
            cat = str(row.category).strip()
            title = str(row.title).lower()
            scope = str(getattr(row, "scope", "national")).strip().lower()
            if scope != "national" and scope != "":
                continue
            if cat == "jour férié national" or (
                cat == "fête religieuse" and "pré-aïd" not in title and "pre-aid" not in title
            ):
                hrs = pd.date_range(
                    pd.Timestamp(row.start_datetime).floor("1h"),
                    pd.Timestamp(row.end_datetime).floor("1h"),
                    freq="1h",
                )
                hol_hours.update(hrs)
        if hol_hours:
            is_hol = ts.isin(hol_hours).to_numpy()

    return is_guichet & (is_closed | is_hol)


def apply_guichet_zero_mask(
    context_df: pd.DataFrame,
    preds_df: pd.DataFrame,
    calendar_events: Optional[pd.DataFrame] = None,
    as_of_time: Optional[pd.Timestamp] = None,
    audit_log_df: Optional[pd.DataFrame] = None,
) -> pd.DataFrame:
    """Force GUICHET closed/holiday forecasts and bounds to 0.0 without altering other channels."""
    out = preds_df.copy()
    mask = get_guichet_zero_mask(
        context_df,
        calendar_events=calendar_events,
        as_of_time=as_of_time,
        audit_log_df=audit_log_df,
    )
    for col in (
        "tx_count_pred",
        "tx_count_p10",
        "tx_count_p50",
        "tx_count_p90",
        "approved_count_pred",
        "declined_count_pred",
        "amount_dzd_pred",
    ):
        if col in out.columns:
            out[col] = np.where(mask, 0.0, np.maximum(0.0, out[col].to_numpy(dtype=np.float64)))
    return out


def apply_ordered_raw_conformal_bounds(
    calibrator: ConformalIntervalCalibrator,
    context_df: pd.DataFrame,
    preds_df: pd.DataFrame,
    calendar_events: Optional[pd.DataFrame] = None,
    as_of_time: Optional[pd.Timestamp] = None,
    audit_log_df: Optional[pd.DataFrame] = None,
) -> pd.DataFrame:
    """Apply raw-space CQR bounds enforcing P10 <= P50 <= P90 after rounding, non-negativity, and GUICHET mask."""
    applied = calibrator.apply(context_df, preds_df)

    p50 = np.round(np.maximum(0.0, applied["tx_count_p50"].to_numpy(dtype=np.float64)), 2)
    p10 = np.round(np.maximum(0.0, applied["tx_count_p10"].to_numpy(dtype=np.float64)), 2)
    p90 = np.round(np.maximum(0.0, applied["tx_count_p90"].to_numpy(dtype=np.float64)), 2)

    p10 = np.minimum(p10, p50)
    p90 = np.maximum(p90, p50)

    applied["tx_count_p10"] = p10
    applied["tx_count_p50"] = p50
    applied["tx_count_p90"] = p90

    return apply_guichet_zero_mask(
        context_df,
        applied,
        calendar_events=calendar_events,
        as_of_time=as_of_time,
        audit_log_df=audit_log_df,
    )


def apply_submission_postprocessing(
    submission_df: pd.DataFrame,
    calendar_events: Optional[pd.DataFrame] = None,
    as_of_time: Optional[pd.Timestamp] = None,
    audit_log_df: Optional[pd.DataFrame] = None,
) -> pd.DataFrame:
    """Apply GUICHET closed/holiday zero mask, non-negativity, and P10 <= P50 <= P90 ordering in memory."""
    out = apply_guichet_zero_mask(
        submission_df,
        submission_df,
        calendar_events=calendar_events,
        as_of_time=as_of_time,
        audit_log_df=audit_log_df,
    )
    p50 = np.maximum(0.0, out["tx_count_p50"].to_numpy(dtype=np.float64))
    p10 = np.minimum(np.maximum(0.0, out["tx_count_p10"].to_numpy(dtype=np.float64)), p50)
    p90 = np.maximum(np.maximum(0.0, out["tx_count_p90"].to_numpy(dtype=np.float64)), p50)
    out["tx_count_p10"] = p10
    out["tx_count_p50"] = p50
    out["tx_count_p90"] = p90
    return out
