"""FastAPI service for transaction volume forecasting (DevFest Alger 2026)."""

from __future__ import annotations

import ctypes
import logging
import math
import os
import sys
from contextlib import asynccontextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import joblib
import numpy as np
import pandas as pd
import xgboost as xgb
from fastapi import FastAPI, HTTPException, Query, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, ConfigDict
from xgboost.core import _LIB, _check_call, c_array, c_bst_ulong

from app.security import SecurityConfig
from src.config import ProjectPaths, REQUIRED_RAW_FILES, load_config
from src.event_intelligence import apply_residual_event_uplift
from src.feature_engineering import build_feature_table
from src.model_registry import (
    ensure_champion_seeded,
    get_champion,
    load_bundle_compat,
    reconcile_registry_and_pointer,
    verify_artifact_checksum,
)
from src.monitoring import MonitoringStore, ingest_forecasts_dataframe, resolve_monitoring_paths
from src.postprocessing import apply_ordered_raw_conformal_bounds, apply_submission_postprocessing
from src.preprocessing import (
    attach_outage_and_peak_flags,
    build_future_grid,
    load_raw_datasets,
    preprocess_transactions,
)

logger = logging.getLogger("transaction_forecast_api")
if not logger.handlers:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
    )

VALID_BANKS = ("BNK_01", "BNK_02", "BNK_03", "BNK_04", "BNK_05")
VALID_CHANNELS = ("ECOMMERCE", "GAB", "GUICHET", "MOBILE", "TPE")
VALID_COMBINATIONS = {(b, c) for b in VALID_BANKS for c in VALID_CHANNELS}

HISTORICAL_WINDOW_HOURS = 100
FORECAST_WINDOW_HOURS = 24
FORECAST_START_ISO = "2026-11-01T00:00:00+01:00"
TIMESTAMP_FMT = "%Y-%m-%dT%H:%M:%S"


class HistoricalPoint(BaseModel):
    """Single historical hourly observation."""

    model_config = ConfigDict(extra="forbid")

    time: str
    volume: int


class ForecastPoint(BaseModel):
    """Single hourly forecast observation with P10/P50/P90 bounds."""

    model_config = ConfigDict(extra="forbid")

    time: str
    volume: int
    lower_bound: int
    upper_bound: int


class PredictResponse(BaseModel):
    """Exact `/predict` response schema."""

    model_config = ConfigDict(extra="forbid")

    historical: List[HistoricalPoint]
    forecast: List[ForecastPoint]


@dataclass(frozen=True)
class ServicePaths:
    """Resolved file locations supporting both root-level and `ML/` layouts."""

    base_dir: Path
    bundle_path: Path
    submission_path: Path
    data_raw_dir: Path
    config_path: Optional[Path]


def _first_existing(candidates: List[Path], default: Path) -> Path:
    for cand in candidates:
        if cand.exists():
            return cand
    return default


def resolve_service_paths(
    base_dir: Optional[Path | str] = None,
    bundle_path: Optional[Path | str] = None,
    submission_path: Optional[Path | str] = None,
    data_raw_dir: Optional[Path | str] = None,
    config_path: Optional[Path | str] = None,
) -> ServicePaths:
    """Resolve artifact, submission, raw data, and config paths relative to the backend root."""
    root = Path(base_dir).resolve() if base_dir else BACKEND_DIR

    resolved_bundle = (
        Path(bundle_path).resolve()
        if bundle_path is not None
        else _first_existing(
            [
                root / "artifacts" / "models" / "final_forecaster_bundle.joblib",
                root / "ML" / "artifacts" / "models" / "final_forecaster_bundle.joblib",
            ],
            root / "artifacts" / "models" / "final_forecaster_bundle.joblib",
        )
    )
    resolved_submission = (
        Path(submission_path).resolve()
        if submission_path is not None
        else _first_existing(
            [
                root / "artifacts" / "outputs" / "submission_nov_2026.csv",
                root / "ML" / "artifacts" / "outputs" / "submission_nov_2026.csv",
                root / "submission_nov_2026.csv",
            ],
            root / "artifacts" / "outputs" / "submission_nov_2026.csv",
        )
    )
    resolved_raw = (
        Path(data_raw_dir).resolve()
        if data_raw_dir is not None
        else _first_existing(
            [
                root / "data" / "raw",
                root / "ML" / "data" / "raw",
            ],
            root / "data" / "raw",
        )
    )
    if config_path is not None:
        resolved_cfg: Optional[Path] = Path(config_path).resolve()
    else:
        cfg_cand = _first_existing(
            [
                root / "configs" / "default_config.yaml",
                root / "ML" / "configs" / "default_config.yaml",
            ],
            root / "configs" / "default_config.yaml",
        )
        resolved_cfg = cfg_cand if cfg_cand.is_file() else None

    return ServicePaths(
        base_dir=root,
        bundle_path=resolved_bundle,
        submission_path=resolved_submission,
        data_raw_dir=resolved_raw,
        config_path=resolved_cfg,
    )


def _safe_round_int(value: Any, field_name: str) -> int:
    """Convert a finite numeric value safely via rounding followed by `int()`."""
    if value is None:
        raise ValueError(f"Null value encountered for {field_name}.")
    num = float(value)
    if not math.isfinite(num):
        raise ValueError(f"Non-finite value ({value}) encountered for {field_name}.")
    return max(0, int(round(num)))


def _format_timestamp(ts: pd.Timestamp) -> str:
    """Format timestamp strictly as `YYYY-MM-DDTHH:MM:SS`."""
    return pd.Timestamp(ts).strftime(TIMESTAMP_FMT)


def load_model_bundle(bundle_path: Path, expected_sha256: Optional[str] = None) -> Dict[str, Any]:
    """Load forecaster bundle safely (verifying SHA-256 if provided) with cross-OS XGBoost support."""
    return load_bundle_compat(bundle_path, expected_sha256=expected_sha256)


def run_bundle_inference(
    bundle: Dict[str, Any],
    paths: ServicePaths,
    bank_id: Optional[str] = None,
    channel: Optional[str] = None,
    residual_uplift_table: Optional[Dict[Tuple[str, str], float]] = None,
    include_pending: bool = False,
) -> pd.DataFrame:
    """Run independent end-to-end inference using the loaded bundle and raw CSV datasets."""
    cfg = bundle.get("config") or load_config(config_path=paths.config_path, project_root=paths.base_dir)
    data_cfg = cfg.get("data", {})
    grain = str(data_cfg.get("grain", "bank_channel"))
    f_start = str(data_cfg.get("forecast_start", FORECAST_START_ISO))
    f_end = str(data_cfg.get("forecast_end", "2026-11-30T23:00:00+01:00"))
    origin_ts = pd.Timestamp(f_start)

    project_paths = ProjectPaths(
        project_root=paths.base_dir,
        data_raw_dir=paths.data_raw_dir,
        artifacts_dir=paths.bundle_path.parent.parent,
        models_dir=paths.bundle_path.parent,
        reports_dir=paths.bundle_path.parent.parent / "reports",
        outputs_dir=paths.submission_path.parent,
    )
    raw = load_raw_datasets(project_paths)
    clean_train, _ = preprocess_transactions(raw, cfg)
    clean_hist = attach_outage_and_peak_flags(clean_train, raw.peak_labels, max_label_end_time=origin_ts)
    future_grid = build_future_grid(clean_hist, forecast_start=f_start, forecast_end=f_end, grain=grain)
    combined = pd.concat([clean_hist, future_grid], ignore_index=True)

    enforce_as_of = bool(data_cfg.get("submission_enforce_as_of_time", False))
    full_feat, _ = build_feature_table(
        combined,
        banks=raw.banks,
        calendar_events=raw.calendar_events,
        declared_events=raw.declared_events,
        cfg=cfg,
        forecast_origin=origin_ts,
        audit_log_df=raw.event_audit_log,
        enforce_as_of_time=enforce_as_of,
        include_pending=include_pending,
    )
    future_feat = full_feat.loc[full_feat["is_future"] == 1].copy()
    if bank_id is not None:
        future_feat = future_feat.loc[future_feat["bank_id"].astype(str) == bank_id]
    if channel is not None:
        future_feat = future_feat.loc[future_feat["channel"].astype(str) == channel]
    future_feat = future_feat.sort_values(["timestamp_hour", "bank_id", "channel"]).reset_index(drop=True)

    raw_preds = bundle["ensemble"].predict(future_feat)
    if residual_uplift_table:
        raw_preds = apply_residual_event_uplift(
            future_feat,
            raw_preds,
            declared_events=raw.declared_events,
            uplift_table=residual_uplift_table,
            isolation_mode=str(data_cfg.get("isolation_mode", "central_public_only")),
            as_of_time=origin_ts if enforce_as_of else None,
            include_pending=include_pending,
            audit_log_df=raw.event_audit_log,
        )
    cal_preds = apply_ordered_raw_conformal_bounds(
        bundle["calibrator"],
        future_feat,
        raw_preds,
        calendar_events=raw.calendar_events,
        as_of_time=origin_ts if enforce_as_of else None,
        audit_log_df=raw.event_audit_log,
    )

    return pd.DataFrame(
        {
            "timestamp_hour": future_feat["timestamp_hour"],
            "bank_id": future_feat["bank_id"].astype(str),
            "channel": future_feat["channel"].astype(str),
            "tx_count_p10": cal_preds["tx_count_p10"].to_numpy(),
            "tx_count_p50": cal_preds["tx_count_p50"].to_numpy(),
            "tx_count_p90": cal_preds["tx_count_p90"].to_numpy(),
        }
    )


def _has_all_raw_datasets(data_raw_dir: Path) -> bool:
    return data_raw_dir.is_dir() and all((data_raw_dir / fname).is_file() for fname in REQUIRED_RAW_FILES)


def _load_historical_frame(tx_csv_path: Path) -> pd.DataFrame:
    """Load, deduplicate, and aggregate historical observations preserving missingness."""
    tx = pd.read_csv(
        tx_csv_path,
        usecols=["timestamp_hour", "bank_id", "channel", "tx_type", "tx_count"],
        dtype={
            "bank_id": "string",
            "channel": "string",
            "tx_type": "string",
            "tx_count": "float64",
        },
    )
    tx["timestamp_hour"] = pd.to_datetime(tx["timestamp_hour"], errors="coerce")
    tx = tx.dropna(subset=["timestamp_hour", "bank_id", "channel", "tx_type"])
    tx = tx.drop_duplicates(subset=["timestamp_hour", "bank_id", "channel", "tx_type"], keep="first")

    # Preserve NaN when constituent observations are missing (`min_count=1` never converts NaN to 0)
    agg = (
        tx.groupby(["timestamp_hour", "bank_id", "channel"], as_index=False, observed=True)["tx_count"]
        .sum(min_count=1)
        .sort_values(["bank_id", "channel", "timestamp_hour"])
        .reset_index(drop=True)
    )
    return agg


def _load_submission_frame(submission_path: Path) -> pd.DataFrame:
    """Load precomputed November 2026 forecast submission CSV."""
    sub = pd.read_csv(
        submission_path,
        usecols=[
            "timestamp_hour",
            "bank_id",
            "channel",
            "tx_count_p10",
            "tx_count_p50",
            "tx_count_p90",
        ],
        dtype={
            "bank_id": "string",
            "channel": "string",
            "tx_count_p10": "float64",
            "tx_count_p50": "float64",
            "tx_count_p90": "float64",
        },
    )
    sub["timestamp_hour"] = pd.to_datetime(sub["timestamp_hour"], errors="coerce")
    sub = sub.dropna(subset=["timestamp_hour", "bank_id", "channel"])
    sub = sub.sort_values(["bank_id", "channel", "timestamp_hour"]).reset_index(drop=True)
    return sub


def _build_mock_prediction(bank_id: str, channel: str) -> PredictResponse:
    """Generate deterministic mock historical & forecast series when real artifacts are unavailable."""
    channel_baselines = {
        "GAB": 1800,
        "MOBILE": 950,
        "ECOMMERCE": 550,
        "TPE": 220,
        "GUICHET": 80,
    }
    bank_factors = {
        "BNK_01": 1.0,
        "BNK_02": 0.85,
        "BNK_03": 1.35,
        "BNK_04": 0.75,
        "BNK_05": 0.65,
    }
    base = channel_baselines[channel] * bank_factors[bank_id]
    origin = pd.Timestamp("2026-11-01T00:00:00+01:00")

    historical: List[HistoricalPoint] = []
    for offset in range(-HISTORICAL_WINDOW_HOURS, 0):
        ts = origin + pd.Timedelta(hours=offset)
        hour_factor = 0.45 + 0.75 * max(0.0, math.sin((ts.hour - 6) * math.pi / 16.0))
        if channel == "GUICHET" and (ts.dayofweek in (4, 5) or ts.hour < 8 or ts.hour >= 16):
            vol = 0
        else:
            vol = max(0, int(round(base * hour_factor)))
        historical.append(HistoricalPoint(time=_format_timestamp(ts), volume=vol))

    forecast: List[ForecastPoint] = []
    for offset in range(FORECAST_WINDOW_HOURS):
        ts = origin + pd.Timedelta(hours=offset)
        hour_factor = 0.45 + 0.75 * max(0.0, math.sin((ts.hour - 6) * math.pi / 16.0))
        if channel == "GUICHET" and (ts.dayofweek in (4, 5) or ts.hour < 8 or ts.hour >= 16):
            vol, lo, hi = 0, 0, 0
        else:
            vol = max(0, int(round(base * hour_factor * 1.03)))
            lo = max(0, int(round(vol * 0.8)))
            hi = max(vol, int(round(vol * 1.2)))
        forecast.append(
            ForecastPoint(
                time=_format_timestamp(ts),
                volume=vol,
                lower_bound=lo,
                upper_bound=hi,
            )
        )

    return PredictResponse(historical=historical, forecast=forecast)


class ForecastService:
    """Manages loaded artifacts, validation, real/live/mock serving, and inference."""

    def __init__(
        self,
        paths: Optional[ServicePaths] = None,
        allow_mock_fallback: bool = True,
    ) -> None:
        self.paths = paths or resolve_service_paths()
        self.allow_mock_fallback = allow_mock_fallback
        self.historical_df: Optional[pd.DataFrame] = None
        self.submission_df: Optional[pd.DataFrame] = None
        self._hist_by_key: Dict[Tuple[str, str], pd.DataFrame] = {}
        self._sub_by_key: Dict[Tuple[str, str], pd.DataFrame] = {}
        self.bundle: Optional[Dict[str, Any]] = None
        self.active_champion_version_id: str = "v1.0.0-champion"
        self.forecast_source: str = "uninitialized"
        self.mode: str = "mock"
        self.load_errors: List[str] = []
        self.valid_combinations: set[Tuple[str, str]] = set(VALID_COMBINATIONS)

    def _resolve_verified_bundle_path(self, monitoring_store: Optional[MonitoringStore]) -> Tuple[Path, Optional[str]]:
        """Resolve active champion bundle & expected SHA-256 safely without modifying static default path."""
        default_path = self.paths.bundle_path
        if monitoring_store is None:
            return default_path, None
        reconcile_registry_and_pointer(monitoring_store)
        champ = ensure_champion_seeded(
            monitoring_store,
            bundle_path=default_path if default_path.is_file() else None,
        )
        if champ is None:
            return default_path, None
        self.active_champion_version_id = str(champ["version_id"])
        cand_path = Path(champ["artifact_path"]).resolve()
        expected_sha = str(champ["artifact_checksum_sha256"])
        verify_artifact_checksum(cand_path, expected_sha)
        return cand_path, expected_sha

    def initialize(self, monitoring_store: Optional[MonitoringStore] = None) -> None:
        """Load historical observations, submission forecasts, and the checksum-verified champion bundle."""
        self.load_errors = []
        self.historical_df = None
        self.submission_df = None
        self._hist_by_key = {}
        self._sub_by_key = {}
        self.bundle = None
        self.active_champion_version_id = "v1.0.0-champion"

        tx_path = self.paths.data_raw_dir / "transactions_hourly_train.csv"
        if tx_path.is_file():
            try:
                self.historical_df = _load_historical_frame(tx_path)
                self._hist_by_key = {
                    (str(b), str(c)): grp.sort_values("timestamp_hour").reset_index(drop=True)
                    for (b, c), grp in self.historical_df.groupby(["bank_id", "channel"], observed=True)
                }
                logger.info(
                    "Loaded historical dataset from %s (%d aggregated bank-channel hours).",
                    tx_path,
                    len(self.historical_df),
                )
            except Exception as exc:
                self.load_errors.append(f"Failed loading historical CSV ({tx_path}): {exc}")
                logger.exception("Failed loading historical CSV from %s", tx_path)
        else:
            self.load_errors.append(f"Historical dataset missing: {tx_path}")
            logger.warning("Historical dataset not found at %s", tx_path)

        cal_path = self.paths.data_raw_dir / "calendar_events.csv"
        cal_df = pd.DataFrame()
        if cal_path.is_file():
            try:
                cal_df = pd.read_csv(cal_path)
                cal_df["start_datetime"] = pd.to_datetime(cal_df["start_datetime"])
                cal_df["end_datetime"] = pd.to_datetime(cal_df["end_datetime"])
            except Exception as exc:
                logger.warning("Could not parse calendar_events.csv from %s: %s", cal_path, exc)
                cal_df = pd.DataFrame()

        if self.paths.submission_path.is_file():
            try:
                sub = _load_submission_frame(self.paths.submission_path)
                # Apply verified GUICHET closed/holiday zero mask and P10<=P50<=P90 ordering in memory
                self.submission_df = apply_submission_postprocessing(sub, calendar_events=cal_df)
                self._sub_by_key = {
                    (str(b), str(c)): grp.sort_values("timestamp_hour").reset_index(drop=True)
                    for (b, c), grp in self.submission_df.groupby(["bank_id", "channel"], observed=True)
                }
                logger.info(
                    "Loaded precomputed November 2026 forecast submission from %s (%d rows).",
                    self.paths.submission_path,
                    len(self.submission_df),
                )
            except Exception as exc:
                self.load_errors.append(f"Failed loading submission CSV ({self.paths.submission_path}): {exc}")
                logger.exception("Failed loading submission CSV from %s", self.paths.submission_path)
        else:
            self.load_errors.append(f"Submission forecast CSV missing: {self.paths.submission_path}")
            logger.warning("Submission forecast CSV not found at %s", self.paths.submission_path)

        try:
            bundle_to_load, expected_sha = self._resolve_verified_bundle_path(monitoring_store)
        except Exception as exc:
            bundle_to_load, expected_sha = self.paths.bundle_path, None
            self.load_errors.append(f"Registry/checksum verification failed: {exc}")
            logger.warning("Champion checksum verification failed: %s", exc)
            bundle_to_load = Path("__checksum_failed__")

        if bundle_to_load.is_file():
            try:
                self.bundle = load_model_bundle(bundle_to_load, expected_sha256=expected_sha)
                logger.info(
                    "Loaded trained forecaster bundle (%s) from %s (models=%s).",
                    self.active_champion_version_id,
                    bundle_to_load,
                    list(self.bundle["ensemble"].models.keys()),
                )
            except Exception as exc:
                self.load_errors.append(f"Failed loading model bundle ({bundle_to_load}): {exc}")
                logger.warning("Could not load model bundle from %s: %s", bundle_to_load, exc)
        elif str(bundle_to_load) != "__checksum_failed__":
            self.load_errors.append(f"Model bundle missing: {bundle_to_load}")
            logger.warning("Model bundle not found at %s", bundle_to_load)

        if self.historical_df is not None and self.submission_df is not None:
            hist_combos = set(
                zip(
                    self.historical_df["bank_id"].astype(str),
                    self.historical_df["channel"].astype(str),
                )
            )
            sub_combos = set(
                zip(
                    self.submission_df["bank_id"].astype(str),
                    self.submission_df["channel"].astype(str),
                )
            )
            if hist_combos & sub_combos:
                self.valid_combinations = hist_combos & sub_combos
            self.mode = "real"
            self.forecast_source = "submission_nov_2026.csv"
            logger.info("ForecastService ready in REAL mode (primary forecast source: submission_nov_2026.csv).")
        elif (
            self.historical_df is not None
            and self.bundle is not None
            and _has_all_raw_datasets(self.paths.data_raw_dir)
        ):
            # Fallback to live bundle inference if submission CSV is absent but raw data + bundle are available
            self.mode = "real"
            self.forecast_source = "live_bundle_inference"
            logger.info("ForecastService ready in REAL mode (live inference from final_forecaster_bundle.joblib).")
        else:
            self.mode = "mock"
            self.forecast_source = "mock"
            if self.allow_mock_fallback:
                logger.warning(
                    "Required artifacts unavailable (%s). ForecastService falling back to MOCK mode.",
                    "; ".join(self.load_errors) or "missing artifacts",
                )
            else:
                logger.error(
                    "Required artifacts unavailable (%s) and mock fallback is disabled.",
                    "; ".join(self.load_errors) or "missing artifacts",
                )

    def validate_params(self, bank_id: str, channel: str) -> Tuple[str, str]:
        """Validate requested bank_id and channel against known valid combinations."""
        b = bank_id.strip()
        c = channel.strip()
        if b not in VALID_BANKS:
            raise HTTPException(
                status_code=400,
                detail=f"Invalid bank_id '{bank_id}'. Expected one of: {', '.join(VALID_BANKS)}.",
            )
        if c not in VALID_CHANNELS:
            raise HTTPException(
                status_code=400,
                detail=f"Invalid channel '{channel}'. Expected one of: {', '.join(VALID_CHANNELS)}.",
            )
        if (b, c) not in self.valid_combinations:
            raise HTTPException(
                status_code=400,
                detail=f"Unsupported bank/channel combination: bank_id='{b}', channel='{c}'.",
            )
        return b, c

    def _extract_historical(self, bank_id: str, channel: str, forecast_start: pd.Timestamp) -> List[HistoricalPoint]:
        df = self._hist_by_key.get((bank_id, channel))
        if df is None or df.empty:
            return []
        mask = (df["timestamp_hour"] < forecast_start) & (df["tx_count"].notna())
        slice_df = df.loc[mask].sort_values("timestamp_hour")
        points: List[HistoricalPoint] = []
        for row in slice_df.itertuples(index=False):
            val = float(row.tx_count)
            if not math.isfinite(val) or val < 0:
                continue
            points.append(
                HistoricalPoint(
                    time=_format_timestamp(row.timestamp_hour),
                    volume=_safe_round_int(val, "historical.volume"),
                )
            )
        return points[-HISTORICAL_WINDOW_HOURS:]

    def _extract_forecast(self, bank_id: str, channel: str) -> Tuple[List[ForecastPoint], pd.Timestamp]:
        if self.submission_df is not None:
            slice_df = self._sub_by_key.get((bank_id, channel), pd.DataFrame())
        elif self.bundle is not None:
            logger.info("Running live bundle inference for (%s, %s).", bank_id, channel)
            all_fcst = run_bundle_inference(self.bundle, self.paths)
            self.submission_df = all_fcst
            self._sub_by_key = {
                (str(b), str(c)): grp.sort_values("timestamp_hour").reset_index(drop=True)
                for (b, c), grp in all_fcst.groupby(["bank_id", "channel"], observed=True)
            }
            slice_df = self._sub_by_key.get((bank_id, channel), pd.DataFrame())
        else:
            raise RuntimeError("No forecast source available.")

        if slice_df.empty:
            return [], pd.Timestamp(FORECAST_START_ISO)

        first_ts = pd.Timestamp(slice_df["timestamp_hour"].iloc[0])
        points: List[ForecastPoint] = []
        for row in slice_df.itertuples(index=False):
            p10_raw = float(row.tx_count_p10)
            p50_raw = float(row.tx_count_p50)
            p90_raw = float(row.tx_count_p90)
            if not (math.isfinite(p10_raw) and math.isfinite(p50_raw) and math.isfinite(p90_raw)):
                continue
            volume = _safe_round_int(p50_raw, "forecast.volume")
            lower = _safe_round_int(p10_raw, "forecast.lower_bound")
            upper = _safe_round_int(p90_raw, "forecast.upper_bound")
            lower = min(lower, volume)
            upper = max(upper, volume)
            points.append(
                ForecastPoint(
                    time=_format_timestamp(row.timestamp_hour),
                    volume=volume,
                    lower_bound=lower,
                    upper_bound=upper,
                )
            )
            if len(points) >= FORECAST_WINDOW_HOURS:
                break
        return points, first_ts

    def predict(self, bank_id: str, channel: str) -> Tuple[PredictResponse, str]:
        """Return `(PredictResponse, mode_header)` for the requested bank and channel."""
        b, c = self.validate_params(bank_id, channel)

        if self.mode == "real":
            try:
                forecast_points, first_fcst_ts = self._extract_forecast(b, c)
                if not forecast_points:
                    raise ValueError(f"No valid forecast rows found for ({b}, {c}).")
                historical_points = self._extract_historical(b, c, forecast_start=first_fcst_ts)
                if not historical_points:
                    raise ValueError(f"No valid historical rows found for ({b}, {c}).")
                return PredictResponse(historical=historical_points, forecast=forecast_points), "real"
            except Exception as exc:
                logger.exception("Error serving real artifacts for (%s, %s): %s", b, c, exc)
                if not self.allow_mock_fallback:
                    raise HTTPException(
                        status_code=503,
                        detail=f"Forecast artifacts failed to produce valid output: {exc}",
                    ) from exc
                logger.warning("Falling back to MOCK data for (%s, %s) due to error: %s", b, c, exc)
                return _build_mock_prediction(b, c), "mock"

        if not self.allow_mock_fallback:
            raise HTTPException(
                status_code=503,
                detail=(
                    "Required forecasting artifacts are unavailable and mock fallback is disabled. "
                    f"Details: {'; '.join(self.load_errors)}"
                ),
            )

        logger.warning(
            "Serving MOCK forecast and historical data for bank_id=%s channel=%s (reason: %s)",
            b,
            c,
            "; ".join(self.load_errors) or "artifacts unavailable",
        )
        return _build_mock_prediction(b, c), "mock"


def _capture_real_forecast_nonblocking(
    store: Optional[MonitoringStore],
    svc: ForecastService,
    bank_id: str,
    channel: str,
    payload: PredictResponse,
) -> None:
    """Safely and idempotently persist served real forecasts without delaying or failing `/predict`."""
    if store is None or not payload.forecast:
        return
    try:
        first_t = pd.Timestamp(payload.forecast[0].time).tz_localize("Africa/Algiers")
        # For precomputed static submission artifacts, record creation at batch origin (2026-10-31T23:00:00+01:00);
        # otherwise use wall-clock UTC creation time strictly if earlier than target window.
        if svc.forecast_source == "submission_nov_2026.csv":
            created_ts = first_t - pd.Timedelta(hours=1)
        else:
            now_utc = pd.Timestamp.now(tz="UTC")
            created_ts = now_utc.tz_convert("Africa/Algiers")
            if created_ts >= first_t:
                return
        origin_ts = first_t - pd.Timedelta(hours=1)
        rows = []
        for pt in payload.forecast:
            t_loc = pd.Timestamp(pt.time).tz_localize("Africa/Algiers")
            horizon_h = max(1, int((t_loc - origin_ts).total_seconds() // 3600))
            rows.append(
                {
                    "created_at": created_ts.isoformat(),
                    "origin_timestamp": origin_ts.isoformat(),
                    "target_timestamp": t_loc.isoformat(),
                    "bank_id": bank_id,
                    "channel": channel,
                    "horizon_hours": horizon_h,
                    "tx_count_pred": float(pt.volume),
                    "tx_count_p10": float(pt.lower_bound),
                    "tx_count_p50": float(pt.volume),
                    "tx_count_p90": float(pt.upper_bound),
                }
            )
        ingest_forecasts_dataframe(
            store,
            pd.DataFrame(rows),
            model_version=svc.active_champion_version_id,
            source_type="real",
            actor="predict_auto_capture",
        )
    except Exception as exc:
        logger.warning("Non-fatal forecast auto-capture failed for (%s, %s): %s", bank_id, channel, exc)


def create_app(
    service: Optional[ForecastService] = None,
    allow_mock_fallback: Optional[bool] = None,
    monitoring_store: Optional[MonitoringStore] = None,
    security_config: Optional[SecurityConfig] = None,
    auto_capture_forecasts: Optional[bool] = None,
) -> FastAPI:
    """Create and configure the FastAPI application."""
    if allow_mock_fallback is None:
        env_flag = os.environ.get("FORECAST_ALLOW_MOCK_FALLBACK", "true").strip().lower()
        allow_mock_fallback = env_flag not in ("0", "false", "no")
    if auto_capture_forecasts is None:
        cap_flag = os.environ.get("FORECAST_AUTO_CAPTURE", "true").strip().lower()
        auto_capture_forecasts = cap_flag not in ("0", "false", "no")

    svc = service or ForecastService(allow_mock_fallback=allow_mock_fallback)
    mon_store = monitoring_store or MonitoringStore(resolve_monitoring_paths(backend_dir=svc.paths.base_dir))
    sec_cfg = security_config or SecurityConfig.from_env(allowlisted_ingestion_dir=mon_store.paths.ingestion_dir)

    @asynccontextmanager
    async def lifespan(application: FastAPI):
        if svc.forecast_source == "uninitialized":
            svc.initialize(monitoring_store=mon_store)
        application.state.forecast_service = svc
        application.state.monitoring_store = mon_store
        application.state.monitoring_security = sec_cfg
        application.state.auto_capture_forecasts = bool(auto_capture_forecasts)
        yield

    application = FastAPI(
        title="Transaction Forecast API — DevFest Alger 2026",
        version="1.0.0",
        lifespan=lifespan,
    )

    application.add_middleware(
        CORSMiddleware,
        allow_origins=["http://localhost:3000"],
        allow_credentials=False,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["*"],
        expose_headers=["X-Forecast-Mode"],
    )

    from app.monitoring_routes import create_monitoring_router

    application.include_router(create_monitoring_router(mon_store, security_config=sec_cfg))

    @application.get("/predict", response_model=PredictResponse)
    def predict(
        response: Response,
        bank_id: str = Query(..., description="Bank identifier, e.g. BNK_01"),
        channel: str = Query(..., description="Transaction channel, e.g. MOBILE"),
    ) -> PredictResponse:
        active_svc: ForecastService = application.state.forecast_service
        payload, mode = active_svc.predict(bank_id=bank_id, channel=channel)
        response.headers["X-Forecast-Mode"] = mode
        if mode == "real" and getattr(application.state, "auto_capture_forecasts", False):
            _capture_real_forecast_nonblocking(
                getattr(application.state, "monitoring_store", None),
                active_svc,
                bank_id.strip(),
                channel.strip(),
                payload,
            )
        return payload

    return application


app = create_app()
