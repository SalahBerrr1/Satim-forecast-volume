"""Forecast & actual ingestion adapters with mixed-TZ UTC normalization, strict validation & dedup."""

from __future__ import annotations

from abc import ABC, abstractmethod
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import pandas as pd

from .schema import MonitoringStore, utc_now_iso

VALID_BANKS = frozenset({"BNK_01", "BNK_02", "BNK_03", "BNK_04", "BNK_05"})
VALID_CHANNELS = frozenset({"ECOMMERCE", "GAB", "GUICHET", "MOBILE", "TPE"})
DEFAULT_LOCAL_TZ = "Africa/Algiers"


def parse_timestamp_to_utc(val: Any, default_tz: str = DEFAULT_LOCAL_TZ) -> pd.Timestamp:
    """Parse naive, `+HH:MM`, or `Z` ISO-8601 timestamps individually into canonical UTC `pd.Timestamp`."""
    if val is None or (isinstance(val, float) and np.isnan(val)):
        raise ValueError("Missing timestamp value")
    raw_str = str(val).strip()
    if not raw_str or raw_str.lower() in ("nan", "nat", "none", "null"):
        raise ValueError(f"Empty/null timestamp: '{val}'")
    ts = pd.Timestamp(raw_str)
    if pd.isna(ts):
        raise ValueError(f"Unparseable timestamp: '{val}'")
    if ts.tzinfo is None:
        ts = ts.tz_localize(default_tz)
    return ts.tz_convert("UTC")


def canonical_utc_str(val: Any, default_tz: str = DEFAULT_LOCAL_TZ) -> str:
    """Normalize any timestamp to canonical UTC ISO-8601 `YYYY-MM-DDTHH:MM:SSZ`."""
    return parse_timestamp_to_utc(val, default_tz=default_tz).strftime("%Y-%m-%dT%H:%M:%SZ")


def _validate_bank_channel(bank_id: Any, channel: Any) -> Tuple[str, str]:
    b = str(bank_id).strip() if bank_id is not None else ""
    c = str(channel).strip() if channel is not None else ""
    if b not in VALID_BANKS:
        raise ValueError(f"Invalid bank_id '{bank_id}'. Expected one of {sorted(VALID_BANKS)}.")
    if c not in VALID_CHANNELS:
        raise ValueError(f"Invalid channel '{channel}'. Expected one of {sorted(VALID_CHANNELS)}.")
    return b, c


def _validate_nonneg_optional(val: Any, field_name: str, allow_none: bool = True) -> Optional[float]:
    if val is None:
        if allow_none:
            return None
        raise ValueError(f"Missing required numeric field '{field_name}'.")
    if isinstance(val, str):
        s = val.strip()
        if not s or s.lower() in ("nan", "nat", "none", "null"):
            if allow_none:
                return None
            raise ValueError(f"Missing required numeric field '{field_name}'.")
        val = float(s)
    fval = float(val)
    if not np.isfinite(fval):
        if allow_none and np.isnan(fval):
            return None
        raise ValueError(f"Non-finite value for '{field_name}': {val}")
    if fval < 0.0:
        raise ValueError(f"Negative value disallowed for '{field_name}': {fval}")
    return fval


class ActualsFeedAdapter(ABC):
    """Plug-in adapter interface for ingesting actual observed transactions (CSV now, DB/API later)."""

    @abstractmethod
    def load_actuals(self) -> pd.DataFrame:
        """Return clean valid DataFrame with canonical UTC `target_timestamp`."""
        raise NotImplementedError


class CsvActualsAdapter(ActualsFeedAdapter):
    """Mixed-timezone-safe CSV ingestion adapter reporting rejected rows explicitly."""

    def __init__(
        self,
        csv_path: Path | str,
        source_label: str = "csv_adapter",
        default_tz: str = DEFAULT_LOCAL_TZ,
        strict_timestamps: bool = False,
    ) -> None:
        self.csv_path = Path(csv_path)
        self.source_label = source_label
        self.default_tz = default_tz
        self.strict_timestamps = strict_timestamps
        self.last_load_report: Dict[str, Any] = {}

    def load_actuals_with_report(self) -> Tuple[pd.DataFrame, Dict[str, Any]]:
        if not self.csv_path.is_file():
            raise FileNotFoundError(f"Actuals CSV not found: {self.csv_path}")
        raw = pd.read_csv(self.csv_path)
        if "timestamp_hour" in raw.columns and "target_timestamp" not in raw.columns:
            raw = raw.rename(columns={"timestamp_hour": "target_timestamp"})

        required_cols = {"target_timestamp", "bank_id", "channel", "tx_count"}
        missing_cols = sorted(required_cols - set(raw.columns))
        if missing_cols:
            raise ValueError(f"CSV missing required column(s): {missing_cols}")

        valid_rows: List[Dict[str, Any]] = []
        rejected_rows: List[Dict[str, Any]] = []

        for idx, rec in enumerate(raw.to_dict(orient="records")):
            raw_ts_orig = rec.get("target_timestamp")
            try:
                utc_ts = parse_timestamp_to_utc(raw_ts_orig, default_tz=self.default_tz)
                b_id, ch = _validate_bank_channel(rec.get("bank_id"), rec.get("channel"))
                # tx_count can legitimately be NaN (missing telemetry), but NOT negative or +/-Inf
                tx_raw = rec.get("tx_count")
                if tx_raw is not None and isinstance(tx_raw, (int, float)) and np.isinf(float(tx_raw)):
                    raise ValueError(f"Non-finite tx_count: {tx_raw}")
                if isinstance(tx_raw, str) and tx_raw.strip().lower() in ("inf", "+inf", "-inf", "infinity", "-infinity"):
                    raise ValueError(f"Non-finite tx_count: {tx_raw}")
                tx_val = _validate_nonneg_optional(tx_raw, "tx_count", allow_none=True)
                app_val = _validate_nonneg_optional(rec.get("approved_count"), "approved_count", allow_none=True)
                dec_val = _validate_nonneg_optional(rec.get("declined_count"), "declined_count", allow_none=True)
                amt_val = _validate_nonneg_optional(rec.get("amount_dzd"), "amount_dzd", allow_none=True)

                av_utc = None
                if "available_at" in rec and rec.get("available_at") is not None and str(rec.get("available_at")).strip() not in ("", "nan", "NaT", "None"):
                    av_utc = parse_timestamp_to_utc(rec.get("available_at"), default_tz=self.default_tz)
                    if av_utc < utc_ts:
                        raise ValueError(f"available_at ({av_utc}) cannot precede target_timestamp ({utc_ts})")
            except ValueError as exc:
                rejected_rows.append({"row_index": idx, "raw_timestamp": str(raw_ts_orig), "reason": str(exc)})
                continue

            item: Dict[str, Any] = {
                "target_timestamp": utc_ts,
                "original_timestamp": str(raw_ts_orig).strip(),
                "bank_id": b_id,
                "channel": ch,
                "tx_count": tx_val if tx_val is not None else np.nan,
                "approved_count": app_val if app_val is not None else np.nan,
                "declined_count": dec_val if dec_val is not None else np.nan,
                "amount_dzd": amt_val if amt_val is not None else np.nan,
                "available_at": av_utc if av_utc is not None else pd.NaT,
                "source": self.source_label,
            }
            if "tx_type" in rec and rec.get("tx_type") is not None:
                item["tx_type"] = str(rec.get("tx_type")).strip()
            valid_rows.append(item)

        if self.strict_timestamps and rejected_rows:
            raise ValueError(
                f"Rejected {len(rejected_rows)} invalid CSV row(s): first={rejected_rows[0]['reason']}"
            )

        if not valid_rows:
            empty_df = pd.DataFrame(
                columns=[
                    "target_timestamp",
                    "original_timestamp",
                    "bank_id",
                    "channel",
                    "tx_count",
                    "approved_count",
                    "declined_count",
                    "amount_dzd",
                    "available_at",
                    "source",
                ]
            )
            rep = {
                "total_rows": len(raw),
                "accepted_rows": 0,
                "rejected_rows": len(rejected_rows),
                "duplicate_rows_collapsed": 0,
                "rejection_samples": rejected_rows[:25],
            }
            self.last_load_report = rep
            return empty_df, rep

        clean_df = pd.DataFrame(valid_rows)
        n_valid_pre_dedup = len(clean_df)
        if "tx_type" in clean_df.columns:
            clean_df = clean_df.drop_duplicates(
                subset=["target_timestamp", "bank_id", "channel", "tx_type"], keep="first"
            )
            agg_dict: Dict[str, Any] = {
                "original_timestamp": "first",
                "source": "first",
                "tx_count": lambda s: s.sum(min_count=1),
                "approved_count": lambda s: s.sum(min_count=1),
                "declined_count": lambda s: s.sum(min_count=1),
                "amount_dzd": lambda s: s.sum(min_count=1),
                "available_at": "max",
            }
            clean_df = clean_df.groupby(["target_timestamp", "bank_id", "channel"], as_index=False).agg(agg_dict)
        else:
            clean_df = clean_df.drop_duplicates(
                subset=["target_timestamp", "bank_id", "channel"], keep="first"
            ).copy()

        clean_df = clean_df.sort_values(["target_timestamp", "bank_id", "channel"]).reset_index(drop=True)
        rep = {
            "total_rows": len(raw),
            "accepted_rows": len(clean_df),
            "rejected_rows": len(rejected_rows),
            "duplicate_rows_collapsed": max(0, n_valid_pre_dedup - len(clean_df)),
            "rejection_samples": rejected_rows[:25],
        }
        self.last_load_report = rep
        return clean_df, rep

    def load_actuals(self) -> pd.DataFrame:
        df, _ = self.load_actuals_with_report()
        return df


def ingest_forecasts_dataframe(
    store: MonitoringStore,
    df: pd.DataFrame,
    model_version: str,
    created_at: Optional[Any] = None,
    origin_timestamp: Optional[Any] = None,
    source_type: str = "real",
    actor: str = "system",
    validate_entities: bool = True,
) -> Dict[str, Any]:
    """Store forecasts in canonical UTC prior to target_timestamp, guarding against duplicates & leakage."""
    if source_type not in ("real", "synthetic_demo"):
        raise ValueError("source_type must be 'real' or 'synthetic_demo'.")
    if df.empty:
        return {"inserted": 0, "skipped_duplicate": 0, "rejected_invalid_time": 0, "rejected_invalid_data": 0}

    now = utc_now_iso()
    inserted = 0
    skipped_dup = 0
    rejected_time = 0
    rejected_data = 0
    ts_col = "target_timestamp" if "target_timestamp" in df.columns else "timestamp_hour"

    with store.connect() as conn:
        for row in df.itertuples(index=False):
            try:
                target_utc = parse_timestamp_to_utc(getattr(row, ts_col))
                raw_c = getattr(row, "created_at", None)
                c_val = raw_c if (raw_c is not None and pd.notna(raw_c)) else created_at
                if c_val is None or pd.isna(c_val):
                    raise ValueError("Forecast ingestion requires `created_at` before `target_timestamp`.")
                c_utc = parse_timestamp_to_utc(c_val)

                raw_o = getattr(row, "origin_timestamp", None)
                o_val = raw_o if (raw_o is not None and pd.notna(raw_o)) else (origin_timestamp if origin_timestamp is not None else c_val)
                o_utc = parse_timestamp_to_utc(o_val)

                if validate_entities:
                    b_id, ch = _validate_bank_channel(row.bank_id, row.channel)
                else:
                    b_id, ch = str(row.bank_id), str(row.channel)
            except ValueError:
                rejected_data += 1
                continue

            if c_utc >= target_utc:
                rejected_time += 1
                continue

            raw_h = getattr(row, "horizon_hours", None)
            if raw_h is not None and pd.notna(raw_h):
                horizon_h = int(raw_h)
            else:
                horizon_h = max(1, int((target_utc - o_utc).total_seconds() // 3600))
            if horizon_h < 1:
                rejected_time += 1
                continue

            raw_pt = getattr(row, "tx_count_pred", None)
            raw_p50 = getattr(row, "tx_count_p50", None)
            try:
                if raw_p50 is not None and pd.notna(raw_p50):
                    p50 = _validate_nonneg_optional(raw_p50, "tx_count_p50", allow_none=False)
                elif raw_pt is not None and pd.notna(raw_pt):
                    p50 = _validate_nonneg_optional(raw_pt, "tx_count_pred", allow_none=False)
                else:
                    raise ValueError("Missing tx_count_pred/tx_count_p50")
                pred_pt = _validate_nonneg_optional(raw_pt, "tx_count_pred", allow_none=True)
                if pred_pt is None:
                    pred_pt = p50
                p10 = _validate_nonneg_optional(getattr(row, "tx_count_p10", None), "tx_count_p10", allow_none=True)
                p90 = _validate_nonneg_optional(getattr(row, "tx_count_p90", None), "tx_count_p90", allow_none=True)
                p10 = min(p10 if p10 is not None else p50, p50)
                p90 = max(p90 if p90 is not None else p50, p50)
                app_val = _validate_nonneg_optional(getattr(row, "approved_count_pred", None), "approved_count_pred", allow_none=True)
                dec_val = _validate_nonneg_optional(getattr(row, "declined_count_pred", None), "declined_count_pred", allow_none=True)
                amt_val = _validate_nonneg_optional(getattr(row, "amount_dzd_pred", None), "amount_dzd_pred", allow_none=True)
            except ValueError:
                rejected_data += 1
                continue

            cur = conn.execute(
                """
                INSERT OR IGNORE INTO forecast_records (
                    created_at, target_timestamp, origin_timestamp, bank_id, channel,
                    horizon_hours, model_version, tx_count_pred, tx_count_p10, tx_count_p50,
                    tx_count_p90, approved_count_pred, declined_count_pred, amount_dzd_pred,
                    source_type, ingested_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    c_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
                    target_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
                    o_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
                    b_id,
                    ch,
                    horizon_h,
                    model_version,
                    pred_pt,
                    p10,
                    p50,
                    p90,
                    app_val,
                    dec_val,
                    amt_val,
                    source_type,
                    now,
                ),
            )
            if cur.rowcount > 0:
                inserted += 1
            else:
                skipped_dup += 1

        store.log_audit(
            "forecast_ingestion",
            actor=actor,
            entity_id=model_version,
            details={
                "source_type": source_type,
                "inserted": inserted,
                "skipped_duplicate": skipped_dup,
                "rejected_invalid_time": rejected_time,
                "rejected_invalid_data": rejected_data,
            },
            conn=conn,
        )

    return {
        "inserted": inserted,
        "skipped_duplicate": skipped_dup,
        "rejected_invalid_time": rejected_time,
        "rejected_invalid_data": rejected_data,
    }


def ingest_submission_forecasts(
    store: MonitoringStore,
    submission_csv_path: Path | str,
    model_version: str = "v1.0.0-champion",
    created_at: str = "2026-10-31T23:00:00+01:00",
    origin_timestamp: str = "2026-10-31T23:00:00+01:00",
    max_horizon_hours: Optional[int] = None,
    source_type: str = "real",
) -> Dict[str, Any]:
    """Ingest precomputed submission forecasts read-only into monitoring store."""
    df = pd.read_csv(submission_csv_path)
    df["target_timestamp"] = pd.to_datetime(df["timestamp_hour"], format="ISO8601")
    o_ts = parse_timestamp_to_utc(origin_timestamp)
    df["horizon_hours"] = ((df["target_timestamp"].dt.tz_convert("UTC") - o_ts).dt.total_seconds() // 3600).astype(int)
    if max_horizon_hours is not None:
        df = df.loc[df["horizon_hours"] <= int(max_horizon_hours)].copy()
    return ingest_forecasts_dataframe(
        store,
        df,
        model_version=model_version,
        created_at=created_at,
        origin_timestamp=origin_timestamp,
        source_type=source_type,
        actor="submission_loader",
    )


def ingest_actuals_dataframe(
    store: MonitoringStore,
    df: pd.DataFrame,
    is_synthetic: bool = False,
    default_source: str = "csv_adapter",
    actor: str = "system",
    strict: bool = False,
) -> Dict[str, Any]:
    """Ingest observed actuals in canonical UTC while preserving `original_timestamp` and missingness."""
    if df.empty:
        return {"inserted": 0, "skipped_duplicate": 0, "missing_telemetry": 0, "rejected_invalid": 0, "rejection_reasons": []}

    now = utc_now_iso()
    inserted = 0
    skipped_dup = 0
    missing_cnt = 0
    rejected_cnt = 0
    rejection_reasons: List[str] = []
    ts_col = "target_timestamp" if "target_timestamp" in df.columns else "timestamp_hour"
    syn_flag = 1 if is_synthetic else 0

    with store.connect() as conn:
        for idx, row in enumerate(df.itertuples(index=False)):
            try:
                raw_ts_val = getattr(row, ts_col)
                orig_ts_str = str(getattr(row, "original_timestamp", raw_ts_val)).strip()
                target_utc = parse_timestamp_to_utc(raw_ts_val)
                b_id, ch = _validate_bank_channel(row.bank_id, row.channel)

                avail_val = getattr(row, "available_at", None)
                if avail_val is None or pd.isna(avail_val) or str(avail_val).strip() in ("", "nan", "NaT", "None"):
                    avail_utc = target_utc + pd.Timedelta(hours=1)
                else:
                    avail_utc = parse_timestamp_to_utc(avail_val)
                    if avail_utc < target_utc:
                        raise ValueError(f"available_at ({avail_utc}) cannot precede target_timestamp ({target_utc}).")

                tx_val = _validate_nonneg_optional(getattr(row, "tx_count", None), "tx_count", allow_none=True)
                app_val = _validate_nonneg_optional(getattr(row, "approved_count", None), "approved_count", allow_none=True)
                dec_val = _validate_nonneg_optional(getattr(row, "declined_count", None), "declined_count", allow_none=True)
                amt_val = _validate_nonneg_optional(getattr(row, "amount_dzd", None), "amount_dzd", allow_none=True)
            except ValueError as exc:
                rejected_cnt += 1
                msg = f"row[{idx}]: {exc}"
                if len(rejection_reasons) < 25:
                    rejection_reasons.append(msg)
                if strict:
                    raise ValueError(msg) from exc
                continue

            is_miss = 1 if tx_val is None else 0
            if is_miss:
                missing_cnt += 1

            src = str(getattr(row, "source", "synthetic_demo" if is_synthetic else default_source))
            cur = conn.execute(
                """
                INSERT OR IGNORE INTO actual_records (
                    target_timestamp, original_timestamp, bank_id, channel, tx_count, approved_count,
                    declined_count, amount_dzd, available_at, is_missing, is_synthetic,
                    source, ingested_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    target_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
                    orig_ts_str,
                    b_id,
                    ch,
                    tx_val,
                    app_val,
                    dec_val,
                    amt_val,
                    avail_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
                    is_miss,
                    syn_flag,
                    src,
                    now,
                ),
            )
            if cur.rowcount > 0:
                inserted += 1
            else:
                skipped_dup += 1

        store.log_audit(
            "actual_ingestion",
            actor=actor,
            entity_id="synthetic_demo" if is_synthetic else default_source,
            details={
                "is_synthetic": bool(is_synthetic),
                "inserted": inserted,
                "skipped_duplicate": skipped_dup,
                "missing_telemetry": missing_cnt,
                "rejected_invalid": rejected_cnt,
            },
            conn=conn,
        )

    return {
        "inserted": inserted,
        "skipped_duplicate": skipped_dup,
        "missing_telemetry": missing_cnt,
        "rejected_invalid": rejected_cnt,
        "rejection_reasons": rejection_reasons,
    }
