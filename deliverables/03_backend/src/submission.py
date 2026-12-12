"""Final model training, conformal interval calibration, and Nov 2026 forecast submission generator."""

from __future__ import annotations

from typing import Any, Dict, Optional

try:
    import joblib
except ImportError:  # pragma: no cover
    joblib = None
import numpy as np
import pandas as pd

from .config import ProjectPaths
from .evaluation import build_model_factory
from .event_intelligence import apply_residual_event_uplift
from .explainability import save_explainability_report, summarize_feature_importance
from .feature_engineering import build_feature_table
from .models import BaseForecaster, EnsembleForecaster
from .peak_detection import generate_volume_peak_alerts
from .postprocessing import apply_ordered_raw_conformal_bounds
from .preprocessing import RawDatasets, attach_outage_and_peak_flags, build_future_grid, get_row_key
from .uncertainty import ConformalIntervalCalibrator


def validate_submission_frame(sub_df: pd.DataFrame, expected_rows: int = 18000) -> Dict[str, Any]:
    """Verify structural, mathematical, and documented accounting invariants on submission."""
    key_cols = ["timestamp_hour", "bank_id", "channel"]
    if "tx_type" in sub_df.columns:
        key_cols.append("tx_type")

    required_cols = key_cols + [
        "tx_count_pred",
        "tx_count_p10",
        "tx_count_p50",
        "tx_count_p90",
        "approved_count_pred",
        "declined_count_pred",
        "amount_dzd_pred",
    ]
    missing_cols = [c for c in required_cols if c not in sub_df.columns]
    if missing_cols:
        raise ValueError(f"Submission missing required columns: {missing_cols}")

    n_rows = len(sub_df)
    n_nans = int(sub_df[required_cols].isna().sum().sum())
    max_balance_err = float(
        np.max(
            np.abs(
                sub_df["approved_count_pred"].to_numpy()
                + sub_df["declined_count_pred"].to_numpy()
                - sub_df["tx_count_pred"].to_numpy()
            )
        )
    )
    min_tx = float(sub_df["tx_count_pred"].min())
    min_amt = float(sub_df["amount_dzd_pred"].min())
    quantile_order_ok = bool(
        np.all(sub_df["tx_count_p10"].to_numpy() <= sub_df["tx_count_p50"].to_numpy() + 1e-6)
        and np.all(sub_df["tx_count_p50"].to_numpy() <= sub_df["tx_count_p90"].to_numpy() + 1e-6)
    )

    return {
        "row_count": n_rows,
        "expected_rows": expected_rows,
        "expected_rows_match": n_rows == expected_rows,
        "nan_count": n_nans,
        "max_approved_declined_balance_err": round(max_balance_err, 6),
        "min_tx_count_pred": min_tx,
        "min_amount_dzd_pred": min_amt,
        "quantile_order_ok": quantile_order_ok,
        "passed": (n_rows == expected_rows)
        and (n_nans == 0)
        and (max_balance_err < 1e-4)
        and (min_tx >= 0.0)
        and (min_amt >= 0.0)
        and quantile_order_ok,
    }


def generate_november_2026_submission(
    clean_train: pd.DataFrame,
    raw: RawDatasets,
    cfg: Dict[str, Any],
    paths: ProjectPaths,
    ensemble_weights: Optional[Dict[str, float]] = None,
    oof_y_df: Optional[pd.DataFrame] = None,
    oof_best_preds: Optional[pd.DataFrame] = None,
    residual_uplift_table: Optional[Dict[tuple[str, str], float]] = None,
    include_pending: bool = False,
) -> Dict[str, Any]:
    """Train final models on full 22-month history and produce Nov 2026 forecasts & alerts."""
    paths.ensure_output_dirs()
    data_cfg = cfg.get("data", {})
    grain = str(data_cfg.get("grain", "bank_channel"))
    row_key = get_row_key(grain)
    f_start = data_cfg.get("forecast_start", "2026-11-01T00:00:00+01:00")
    f_end = data_cfg.get("forecast_end", "2026-11-30T23:00:00+01:00")
    origin_ts = pd.Timestamp(f_start)
    sub_enforce_as_of = bool(data_cfg.get("submission_enforce_as_of_time", False))

    if oof_y_df is None or oof_best_preds is None or oof_y_df.empty:
        raise ValueError(
            "Out-of-sample backtest residuals (`oof_y_df`, `oof_best_preds`) are required "
            "for leak-free ConformalIntervalCalibrator fitting."
        )

    clean_hist = attach_outage_and_peak_flags(clean_train, raw.peak_labels, max_label_end_time=origin_ts)
    future_grid = build_future_grid(clean_hist, forecast_start=f_start, forecast_end=f_end, grain=grain)
    combined = pd.concat([clean_hist, future_grid], ignore_index=True)

    full_feat, feature_cols = build_feature_table(
        combined,
        banks=raw.banks,
        calendar_events=raw.calendar_events,
        declared_events=raw.declared_events,
        cfg=cfg,
        forecast_origin=origin_ts,
        audit_log_df=raw.event_audit_log,
        enforce_as_of_time=sub_enforce_as_of,
        include_pending=include_pending,
    )

    train_feat = full_feat.loc[full_feat["is_future"] == 0].reset_index(drop=True)
    future_feat = full_feat.loc[full_feat["is_future"] == 1].sort_values(row_key).reset_index(drop=True)

    if ensemble_weights:
        active_names = [m for m, w in ensemble_weights.items() if w > 0.01]
        if not active_names:
            active_names = list(ensemble_weights.keys())
    else:
        active_names = list(cfg.get("models", {}).get("enabled", ["lightgbm", "ridge", "seasonal_naive"]))

    fitted_models: Dict[str, BaseForecaster] = {}
    for m_name in active_names:
        try:
            model = build_model_factory(m_name, cfg)
            model.fit(train_feat, feature_cols)
            fitted_models[m_name] = model
        except ImportError:
            pass

    if not fitted_models:
        raise RuntimeError("No models could be fitted for November 2026 submission.")

    final_ensemble = EnsembleForecaster(
        models=fitted_models,
        weights=ensemble_weights,
        random_seed=int(cfg.get("project", {}).get("random_seed", 42)),
    )
    raw_preds = final_ensemble.predict(future_feat)
    if residual_uplift_table:
        raw_preds = apply_residual_event_uplift(
            future_feat,
            raw_preds,
            declared_events=raw.declared_events,
            uplift_table=residual_uplift_table,
            isolation_mode=data_cfg.get("isolation_mode", "central_public_only"),
            as_of_time=origin_ts if sub_enforce_as_of else None,
            include_pending=include_pending,
            audit_log_df=raw.event_audit_log,
        )

    # Calibrate strictly on historical OOF residuals and enforce GUICHET mask + P10<=P50<=P90
    alpha = float(cfg.get("uncertainty", {}).get("conformal_alpha", 0.20))
    calibrator = ConformalIntervalCalibrator(alpha=alpha)
    calibrator.fit(oof_y_df, oof_best_preds)
    cal_preds = apply_ordered_raw_conformal_bounds(
        calibrator,
        future_feat,
        raw_preds,
        calendar_events=raw.calendar_events,
        as_of_time=origin_ts if sub_enforce_as_of else None,
        audit_log_df=raw.event_audit_log,
    )

    sub_data: Dict[str, Any] = {
        "timestamp_hour": future_feat["timestamp_hour"].dt.strftime("%Y-%m-%dT%H:%M:%S+01:00"),
        "bank_id": future_feat["bank_id"].astype(str),
        "channel": future_feat["channel"].astype(str),
    }
    if "tx_type" in future_feat.columns:
        sub_data["tx_type"] = future_feat["tx_type"].astype(str)

    sub_data.update(
        {
            "tx_count_pred": np.round(cal_preds["tx_count_pred"].to_numpy(), 2),
            "tx_count_p10": cal_preds["tx_count_p10"].to_numpy(),
            "tx_count_p50": cal_preds["tx_count_p50"].to_numpy(),
            "tx_count_p90": cal_preds["tx_count_p90"].to_numpy(),
            "approved_count_pred": np.round(cal_preds["approved_count_pred"].to_numpy(), 2),
            "declined_count_pred": np.round(cal_preds["declined_count_pred"].to_numpy(), 2),
            "amount_dzd_pred": cal_preds["amount_dzd_pred"].to_numpy(),
        }
    )
    submission_df = pd.DataFrame(sub_data)

    validation = validate_submission_frame(submission_df, expected_rows=len(future_feat))
    validation["conformal_calibration_rows"] = calibrator.calibration_rows_
    validation["conformal_mode"] = calibrator.mode_
    validation["grain"] = grain

    sub_export = submission_df.copy()
    sub_export["amount_dzd_pred"] = sub_export["amount_dzd_pred"].map(lambda x: f"{float(x):.2f}")
    sub_path = paths.outputs_dir / "submission_nov_2026.csv"
    sub_export.to_csv(sub_path, index=False)

    alert_input = future_feat.copy()
    alert_input["tx_count_pred"] = submission_df["tx_count_pred"].to_numpy()
    alert_input["amount_dzd_pred"] = submission_df["amount_dzd_pred"].to_numpy()
    alerts_df = generate_volume_peak_alerts(
        alert_input,
        banks=raw.banks,
        calendar_events=raw.calendar_events,
        declared_events=raw.declared_events,
        cfg=cfg,
        isolation_mode=data_cfg.get("isolation_mode", "central_public_only"),
        as_of_time=origin_ts if sub_enforce_as_of else None,
        audit_log_df=raw.event_audit_log,
    )
    alerts_path = paths.outputs_dir / "nov2026_volume_peak_alerts.csv"
    alerts_df.to_csv(alerts_path, index=False)

    explain_model = (
        fitted_models.get("lightgbm")
        or fitted_models.get("xgboost")
        or next(iter(fitted_models.values()))
    )
    exp_summary = summarize_feature_importance(
        explain_model,
        sample_df=future_feat,
        feature_cols=feature_cols,
        random_seed=int(cfg.get("project", {}).get("random_seed", 42)),
    )
    exp_path = save_explainability_report(
        exp_summary, alerts_df, paths.reports_dir / "explainability_report.md"
    )

    bundle_path = paths.models_dir / "final_forecaster_bundle.joblib"
    if joblib is not None:
        joblib.dump(
            {
                "ensemble": final_ensemble,
                "calibrator": calibrator,
                "feature_cols": feature_cols,
                "config": cfg,
            },
            bundle_path,
            compress=3,
        )

    return {
        "submission_path": str(sub_path),
        "alerts_path": str(alerts_path),
        "explainability_path": str(exp_path),
        "bundle_path": str(bundle_path),
        "validation": validation,
        "alerts_count": len(alerts_df),
        "submission_df": submission_df,
        "alerts_df": alerts_df,
        "explainability_summary": exp_summary,
    }
