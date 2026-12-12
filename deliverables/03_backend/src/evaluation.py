"""Walk-forward backtesting, causal nested ensemble, conformal eval, and leakage checks."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import pandas as pd

from .config import ProjectPaths
from .feature_engineering import build_feature_table
from .models import (
    BaseForecaster,
    EnsembleForecaster,
    HistGBMForecaster,
    LightGBMForecaster,
    NeuralMLPForecaster,
    RidgeForecaster,
    SeasonalNaiveForecaster,
    XGBoostForecaster,
)
from .peak_detection import attach_clean_robust_baselines, evaluate_peak_and_anomaly_detection
from .postprocessing import apply_guichet_zero_mask, apply_ordered_raw_conformal_bounds
from .preprocessing import RawDatasets, attach_outage_and_peak_flags, get_series_key
from .uncertainty import ConformalIntervalCalibrator, interval_metrics, pinball_loss


def compute_regression_metrics(y_true: np.ndarray, y_pred: np.ndarray, prefix: str = "") -> Dict[str, float]:
    """Compute MAE, RMSE, WAPE (%), sMAPE (%), and R2 on valid non-NaN targets."""
    yt_raw = np.asarray(y_true, dtype=np.float64)
    yp_raw = np.asarray(y_pred, dtype=np.float64)
    valid = (~np.isnan(yt_raw)) & (~np.isnan(yp_raw))
    p = f"{prefix}_" if prefix else ""
    if not np.any(valid):
        return {
            f"{p}mae": 0.0,
            f"{p}rmse": 0.0,
            f"{p}wape_pct": 0.0,
            f"{p}smape_pct": 0.0,
            f"{p}r2": 0.0,
        }

    yt = yt_raw[valid]
    yp = yp_raw[valid]
    err = yt - yp
    mae = float(np.mean(np.abs(err)))
    rmse = float(np.sqrt(np.mean(err ** 2)))
    denom = float(np.sum(np.abs(yt)))
    wape = float(100.0 * np.sum(np.abs(err)) / denom) if denom > 0 else 0.0
    smape_denom = np.abs(yt) + np.abs(yp)
    smape = float(
        100.0 * np.mean(np.where(smape_denom > 0, 2.0 * np.abs(err) / np.maximum(smape_denom, 1e-9), 0.0))
    )
    ss_res = float(np.sum(err ** 2))
    ss_tot = float(np.sum((yt - np.mean(yt)) ** 2))
    r2 = 1.0 - (ss_res / ss_tot) if ss_tot > 0 else 0.0

    return {
        f"{p}mae": round(mae, 3),
        f"{p}rmse": round(rmse, 3),
        f"{p}wape_pct": round(wape, 3),
        f"{p}smape_pct": round(smape, 3),
        f"{p}r2": round(r2, 4),
    }


def compute_all_target_metrics(eval_df: pd.DataFrame, preds_df: pd.DataFrame) -> Dict[str, Any]:
    """Evaluate strictly on observed non-missing rows (`is_missing_raw == 0 & tx_count.notna()`)."""
    valid = eval_df["tx_count"].notna().to_numpy(dtype=bool, copy=True)
    if "is_missing_raw" in eval_df.columns:
        valid = valid & (eval_df["is_missing_raw"].to_numpy() == 0)

    ev = eval_df.loc[valid]
    pr = preds_df.loc[valid]
    metrics: Dict[str, Any] = {
        "evaluated_rows": int(len(ev)),
        "missing_rows_excluded": int(len(eval_df) - len(ev)),
    }
    metrics.update(
        compute_regression_metrics(ev["tx_count"].to_numpy(), pr["tx_count_pred"].to_numpy(), "tx")
    )
    metrics.update(
        compute_regression_metrics(
            ev["approved_count"].to_numpy(), pr["approved_count_pred"].to_numpy(), "approved"
        )
    )
    metrics.update(
        compute_regression_metrics(
            ev["declined_count"].to_numpy(), pr["declined_count_pred"].to_numpy(), "declined"
        )
    )
    metrics.update(
        compute_regression_metrics(
            ev["amount_dzd"].to_numpy(), pr["amount_dzd_pred"].to_numpy(), "amount"
        )
    )
    return metrics


def build_model_factory(model_name: str, cfg: Dict[str, Any]) -> BaseForecaster:
    """Instantiate a forecaster by name from centralized config."""
    seed = int(cfg.get("project", {}).get("random_seed", 42))
    m_cfg = cfg.get("models", {})
    if model_name == "seasonal_naive":
        return SeasonalNaiveForecaster(random_seed=seed)
    if model_name == "ridge":
        return RidgeForecaster(params=m_cfg.get("ridge", {}), random_seed=seed)
    if model_name == "hist_gbm":
        return HistGBMForecaster(params=m_cfg.get("hist_gbm", {}), random_seed=seed)
    if model_name == "lightgbm":
        return LightGBMForecaster(params=m_cfg.get("lightgbm", {}), random_seed=seed)
    if model_name == "xgboost":
        return XGBoostForecaster(params=m_cfg.get("xgboost", {}), random_seed=seed)
    if model_name == "neural_mlp":
        return NeuralMLPForecaster(params=m_cfg.get("neural_mlp", {}), random_seed=seed)
    raise ValueError(f"Unknown model name: {model_name}")


def generate_walk_forward_folds(
    clean_df: pd.DataFrame,
    n_folds: int = 4,
    horizon_hours: int = 720,
    step_hours: int = 720,
) -> List[Tuple[int, pd.Timestamp, pd.Timestamp]]:
    """Generate chronological `(fold_id, val_start, val_end)` tuples ending at max train timestamp."""
    max_ts = clean_df["timestamp_hour"].max()
    folds: List[Tuple[int, pd.Timestamp, pd.Timestamp]] = []
    for i in range(n_folds, 0, -1):
        val_end = max_ts - pd.Timedelta(hours=(i - 1) * step_hours)
        val_start = val_end - pd.Timedelta(hours=horizon_hours - 1)
        folds.append((n_folds - i + 1, val_start, val_end))
    return folds


def run_leakage_checks(
    clean_df: pd.DataFrame,
    raw: RawDatasets,
    cfg: Dict[str, Any],
    origin_ts: Optional[pd.Timestamp] = None,
) -> Dict[str, Any]:
    """Verify zero target, event as_of, audit-log, peak-label, and multi-bank leakage."""
    if origin_ts is None:
        origin_ts = clean_df["timestamp_hour"].max() - pd.Timedelta(hours=719)

    sub_df = clean_df.loc[
        (clean_df["timestamp_hour"] >= origin_ts - pd.Timedelta(days=90))
        & (clean_df["timestamp_hour"] <= origin_ts + pd.Timedelta(hours=719))
    ].copy()
    sub_df = attach_outage_and_peak_flags(sub_df, raw.peak_labels, max_label_end_time=origin_ts)

    # 1. Target perturbation >= origin_ts must NOT alter any feature >= origin_ts
    feat_base, feature_cols = build_feature_table(
        sub_df,
        banks=raw.banks,
        calendar_events=raw.calendar_events,
        declared_events=raw.declared_events,
        cfg=cfg,
        forecast_origin=origin_ts,
        audit_log_df=raw.event_audit_log,
        enforce_as_of_time=True,
    )
    perturbed = sub_df.copy()
    future_mask = perturbed["timestamp_hour"] >= origin_ts
    perturbed.loc[future_mask, "tx_count"] = 999999.0
    perturbed.loc[future_mask, "approved_count"] = 999999.0
    perturbed.loc[future_mask, "amount_dzd"] = 999999999.0
    perturbed.loc[future_mask, "approval_rate"] = 0.01

    feat_pert, _ = build_feature_table(
        perturbed,
        banks=raw.banks,
        calendar_events=raw.calendar_events,
        declared_events=raw.declared_events,
        cfg=cfg,
        forecast_origin=origin_ts,
        audit_log_df=raw.event_audit_log,
        enforce_as_of_time=True,
    )

    eval_base = feat_base.loc[feat_base["timestamp_hour"] >= origin_ts, feature_cols]
    eval_pert = feat_pert.loc[feat_pert["timestamp_hour"] >= origin_ts, feature_cols]
    num_cols = [c for c in feature_cols if pd.api.types.is_numeric_dtype(eval_base[c])]
    max_target_leak = float(
        np.max(
            np.abs(
                eval_base[num_cols].fillna(0).to_numpy() - eval_pert[num_cols].fillna(0).to_numpy()
            )
        )
    )

    # 2. Future declared event (declared_at > origin_ts) must be hidden
    dec_plus = pd.concat(
        [
            raw.declared_events,
            pd.DataFrame(
                [
                    {
                        "declared_event_id": "DEC_LEAK_TEST",
                        "bank_id": "BNK_01",
                        "title": "Future Leak Test",
                        "event_type": "promotion commerçant",
                        "start_datetime": origin_ts + pd.Timedelta(hours=10),
                        "end_datetime": origin_ts + pd.Timedelta(hours=30),
                        "channels_concerned": "GAB",
                        "declared_impact": "élevé",
                        "declared_at": origin_ts + pd.Timedelta(hours=1),
                        "visibility": "publié_immédiatement",
                        "validation_status": "approuvé",
                        "validated_at": origin_ts + pd.Timedelta(hours=2),
                    }
                ]
            ),
        ],
        ignore_index=True,
    )

    feat_asof, _ = build_feature_table(
        sub_df,
        banks=raw.banks,
        calendar_events=raw.calendar_events,
        declared_events=dec_plus,
        cfg=cfg,
        forecast_origin=origin_ts,
        audit_log_df=raw.event_audit_log,
        enforce_as_of_time=True,
    )
    max_asof_leak = float(
        np.max(
            np.abs(
                feat_base.loc[feat_base["timestamp_hour"] >= origin_ts, "dec_event_count"].to_numpy()
                - feat_asof.loc[feat_asof["timestamp_hour"] >= origin_ts, "dec_event_count"].to_numpy()
            )
        )
    )

    # 3. Multi-bank isolation: organisation_uniquement event for BNK_01 must not leak in central mode
    dec_priv = pd.concat(
        [
            raw.declared_events,
            pd.DataFrame(
                [
                    {
                        "declared_event_id": "DEC_PRIV_TEST",
                        "bank_id": "BNK_01",
                        "title": "Private Isolation Test",
                        "event_type": "promotion commerçant",
                        "start_datetime": origin_ts + pd.Timedelta(hours=5),
                        "end_datetime": origin_ts + pd.Timedelta(hours=20),
                        "channels_concerned": "GAB",
                        "declared_impact": "élevé",
                        "declared_at": origin_ts - pd.Timedelta(days=5),
                        "visibility": "organisation_uniquement",
                        "validation_status": "approuvé",
                        "validated_at": origin_ts - pd.Timedelta(days=4),
                    }
                ]
            ),
        ],
        ignore_index=True,
    )

    feat_central, _ = build_feature_table(
        sub_df,
        banks=raw.banks,
        calendar_events=raw.calendar_events,
        declared_events=dec_priv,
        cfg={**cfg, "data": {**cfg.get("data", {}), "isolation_mode": "central_public_only"}},
        forecast_origin=origin_ts,
        audit_log_df=raw.event_audit_log,
        enforce_as_of_time=True,
    )
    central_leak = float(
        np.max(
            np.abs(
                feat_base.loc[feat_base["timestamp_hour"] >= origin_ts, "dec_event_count"].to_numpy()
                - feat_central.loc[feat_central["timestamp_hour"] >= origin_ts, "dec_event_count"].to_numpy()
            )
        )
    )

    # 4. peak_labels_train >= origin_ts must NOT alter features or training flags
    pk_plus = pd.concat(
        [
            raw.peak_labels,
            pd.DataFrame(
                [
                    {
                        "label_id": "LBL_LEAK_TEST",
                        "start_datetime": origin_ts + pd.Timedelta(hours=3),
                        "end_datetime": origin_ts + pd.Timedelta(hours=8),
                        "bank_id": "BNK_01",
                        "channel": "GAB",
                        "label_type": "maintenance",
                        "linked_event_id": "",
                    }
                ]
            ),
        ],
        ignore_index=True,
    )

    sub_pk = attach_outage_and_peak_flags(sub_df, pk_plus, max_label_end_time=origin_ts)
    feat_pk, _ = build_feature_table(
        sub_pk,
        banks=raw.banks,
        calendar_events=raw.calendar_events,
        declared_events=raw.declared_events,
        cfg=cfg,
        forecast_origin=origin_ts,
        audit_log_df=raw.event_audit_log,
        enforce_as_of_time=True,
    )
    pk_leak = float(
        np.max(
            np.abs(
                feat_base[num_cols].fillna(0).to_numpy() - feat_pk[num_cols].fillna(0).to_numpy()
            )
        )
    )

    # 5. Proposed calendar and pending declared events must not enter default forecasts
    cal_prop = pd.concat(
        [
            raw.calendar_events,
            pd.DataFrame(
                [
                    {
                        "event_id": "CAL_PROP_TEST",
                        "title": "Proposed Leak Test",
                        "category": "sport",
                        "start_datetime": origin_ts + pd.Timedelta(hours=4),
                        "end_datetime": origin_ts + pd.Timedelta(hours=10),
                        "scope": "national",
                        "channels_concerned": "GAB,MOBILE",
                        "expected_impact": "élevé",
                        "validation_status": "proposé",
                        "confidence_level": 0.5,
                    }
                ]
            ),
        ],
        ignore_index=True,
    )
    dec_pend = pd.concat(
        [
            raw.declared_events,
            pd.DataFrame(
                [
                    {
                        "declared_event_id": "DEC_PEND_TEST",
                        "bank_id": "BNK_01",
                        "title": "Pending Leak Test",
                        "event_type": "promotion commerçant",
                        "start_datetime": origin_ts + pd.Timedelta(hours=6),
                        "end_datetime": origin_ts + pd.Timedelta(hours=18),
                        "channels_concerned": "GAB",
                        "declared_impact": "élevé",
                        "declared_at": origin_ts - pd.Timedelta(days=2),
                        "visibility": "publié_immédiatement",
                        "validation_status": "en_attente",
                        "validated_at": pd.NaT,
                    }
                ]
            ),
        ],
        ignore_index=True,
    )
    feat_gov, _ = build_feature_table(
        sub_df,
        banks=raw.banks,
        calendar_events=cal_prop,
        declared_events=dec_pend,
        cfg=cfg,
        forecast_origin=origin_ts,
        audit_log_df=raw.event_audit_log,
        enforce_as_of_time=True,
        include_pending=False,
    )
    gov_leak = float(
        np.max(
            np.abs(
                feat_base.loc[feat_base["timestamp_hour"] >= origin_ts, ["cal_event_count", "dec_event_count"]].to_numpy()
                - feat_gov.loc[feat_gov["timestamp_hour"] >= origin_ts, ["cal_event_count", "dec_event_count"]].to_numpy()
            )
        )
    )

    target_cols_in_feats = [
        c
        for c in (
            "tx_count",
            "approved_count",
            "declined_count",
            "amount_dzd",
            "is_known_maintenance",
            "is_known_incident_drop",
            "is_labeled_peak_event",
        )
        if c in feature_cols
    ]

    passed = (
        (max_target_leak == 0.0)
        and (max_asof_leak == 0.0)
        and (central_leak == 0.0)
        and (pk_leak == 0.0)
        and (gov_leak == 0.0)
        and (len(target_cols_in_feats) == 0)
    )
    return {
        "passed": passed,
        "target_leak_max_diff": max_target_leak,
        "as_of_time_leak_max_diff": max_asof_leak,
        "central_isolation_leak_max_diff": central_leak,
        "peak_labels_future_leak_max_diff": pk_leak,
        "unapproved_event_governance_leak_max_diff": gov_leak,
        "target_or_label_cols_in_features": target_cols_in_feats,
    }


def run_walk_forward_backtest(
    clean_df: pd.DataFrame,
    raw: RawDatasets,
    cfg: Dict[str, Any],
    paths: Optional[ProjectPaths] = None,
    save_reports: bool = True,
) -> Dict[str, Any]:
    """Run expanding-window walk-forward CV with strictly causal nested ensemble & CQR eval."""
    val_cfg = cfg.get("validation", {})
    data_cfg = cfg.get("data", {})
    grain = str(data_cfg.get("grain", "bank_channel"))
    series_key = get_series_key(grain)
    enforce_as_of = bool(data_cfg.get("backtest_enforce_as_of_time", True))

    n_folds = int(val_cfg.get("n_folds", 4))
    horizon = int(val_cfg.get("fold_horizon_hours", 720))
    step = int(val_cfg.get("fold_step_hours", 720))

    folds = generate_walk_forward_folds(clean_df, n_folds=n_folds, horizon_hours=horizon, step_hours=step)
    enabled_models = list(cfg.get("models", {}).get("enabled", ["seasonal_naive", "ridge", "lightgbm"]))

    available_models: List[str] = []
    for m_name in enabled_models:
        try:
            _ = build_model_factory(m_name, cfg)
            available_models.append(m_name)
        except ImportError:
            pass

    if not available_models:
        raise RuntimeError("No enabled forecasting models could be instantiated.")

    fold_records: List[Dict[str, Any]] = []
    fold_actuals: Dict[int, pd.DataFrame] = {}
    fold_preds: Dict[int, Dict[str, pd.DataFrame]] = {f[0]: {} for f in folds}

    for fold_id, val_start, val_end in folds:
        fold_raw = clean_df.loc[clean_df["timestamp_hour"] <= val_end].copy()
        # Prevent peak_labels >= val_start from ever touching fold_raw
        fold_raw = attach_outage_and_peak_flags(fold_raw, raw.peak_labels, max_label_end_time=val_start)

        feat_df, feature_cols = build_feature_table(
            fold_raw,
            banks=raw.banks,
            calendar_events=raw.calendar_events,
            declared_events=raw.declared_events,
            cfg=cfg,
            forecast_origin=val_start,
            audit_log_df=raw.event_audit_log,
            enforce_as_of_time=enforce_as_of,
        )

        train_df = feat_df.loc[feat_df["timestamp_hour"] < val_start].reset_index(drop=True)
        val_df = feat_df.loc[
            (feat_df["timestamp_hour"] >= val_start) & (feat_df["timestamp_hour"] <= val_end)
        ].reset_index(drop=True)

        keep_cols = [
            "timestamp_hour",
            *series_key,
            "tx_count",
            "approved_count",
            "declined_count",
            "amount_dzd",
            "is_missing_raw",
            "hist_how_tx_mean",
            "hist_how_tx_std",
            "cal_event_count",
            "dec_event_count",
            "evt_is_sport_rebound_2h",
        ]
        fold_actuals[fold_id] = val_df[keep_cols].copy()
        fold_actuals[fold_id]["origin"] = val_start

        for m_name in list(available_models):
            try:
                model = build_model_factory(m_name, cfg)
                model.fit(train_df, feature_cols)
                preds = model.predict(val_df)
                preds = apply_guichet_zero_mask(
                    val_df,
                    preds,
                    calendar_events=raw.calendar_events,
                    as_of_time=val_start if enforce_as_of else None,
                    audit_log_df=raw.event_audit_log,
                )
                fold_preds[fold_id][m_name] = preds
                m_metrics = compute_all_target_metrics(val_df, preds)
                fold_records.append(
                    {
                        "fold": fold_id,
                        "val_start": str(val_start),
                        "val_end": str(val_end),
                        "model": m_name,
                        **m_metrics,
                    }
                )
            except ImportError as exc:
                print(f"[WARN] Skipping model '{m_name}': {exc}")
                available_models.remove(m_name)
                for f_map in fold_preds.values():
                    f_map.pop(m_name, None)

    if not available_models:
        raise RuntimeError("All enabled models failed with missing dependencies during backtest.")

    # Strictly causal nested ensemble: for each fold k >= 2, fit weights ONLY on prior folds 1..k-1
    nested_weights_history: Dict[int, Dict[str, float]] = {}
    causal_fold_ids = [f[0] for f in folds if f[0] >= 2] if len(folds) >= 2 else [folds[0][0]]

    for fold_id, val_start, val_end in folds:
        if fold_id == 1 and len(folds) >= 2:
            continue
        prior_ids = [f[0] for f in folds if f[0] < fold_id]
        if prior_ids:
            prior_y = pd.concat([fold_actuals[pid] for pid in prior_ids], ignore_index=True)
            valid_prior = prior_y["tx_count"].notna().to_numpy() & (prior_y["is_missing_raw"].to_numpy() == 0)
            y_prior_tx = prior_y.loc[valid_prior, "tx_count"].to_numpy(dtype=np.float64)
            prior_arrays = {
                m_name: pd.concat([fold_preds[pid][m_name] for pid in prior_ids], ignore_index=True)
                .loc[valid_prior, "tx_count_pred"]
                .to_numpy(dtype=np.float64)
                for m_name in available_models
            }
            w_k = EnsembleForecaster.fit_optimal_weights(prior_arrays, y_prior_tx)
        else:
            w_k = {m: round(1.0 / len(available_models), 4) for m in available_models}

        nested_weights_history[fold_id] = w_k
        val_y = fold_actuals[fold_id]
        ens_tx = np.zeros(len(val_y), dtype=np.float64)
        ens_app = np.zeros(len(val_y), dtype=np.float64)
        ens_amt = np.zeros(len(val_y), dtype=np.float64)
        for m_name, w in w_k.items():
            p = fold_preds[fold_id][m_name]
            ens_tx += w * p["tx_count_pred"].to_numpy(dtype=np.float64)
            ens_app += w * p["approved_count_pred"].to_numpy(dtype=np.float64)
            ens_amt += w * p["amount_dzd_pred"].to_numpy(dtype=np.float64)
        ens_dec = np.maximum(0.0, ens_tx - ens_app)
        ens_df = pd.DataFrame(
            {
                "tx_count_pred": ens_tx,
                "approved_count_pred": ens_app,
                "declined_count_pred": ens_dec,
                "amount_dzd_pred": np.round(ens_amt, 2),
            }
        )
        if "lightgbm" in fold_preds[fold_id] and "tx_count_p10" in fold_preds[fold_id]["lightgbm"].columns:
            lgb_p = fold_preds[fold_id]["lightgbm"]
            d_lo = np.maximum(0.0, lgb_p["tx_count_pred"].to_numpy() - lgb_p["tx_count_p10"].to_numpy())
            d_hi = np.maximum(0.0, lgb_p["tx_count_p90"].to_numpy() - lgb_p["tx_count_pred"].to_numpy())
            ens_df["tx_count_p10"] = np.maximum(0.0, ens_tx - d_lo)
            ens_df["tx_count_p50"] = ens_tx
            ens_df["tx_count_p90"] = ens_tx + d_hi

        fold_preds[fold_id]["ensemble"] = ens_df
        m_ens = compute_all_target_metrics(val_y, ens_df)
        fold_records.append(
            {
                "fold": fold_id,
                "val_start": str(val_start),
                "val_end": str(val_end),
                "model": "ensemble",
                **m_ens,
            }
        )

    # Common strictly causal OOF evaluation window (Folds 2..N so ensemble has ZERO weight leakage)
    causal_y_df = pd.concat([fold_actuals[fid] for fid in causal_fold_ids], ignore_index=True)
    causal_preds: Dict[str, pd.DataFrame] = {}
    for m_name in available_models + ["ensemble"]:
        if all(m_name in fold_preds[fid] for fid in causal_fold_ids):
            causal_preds[m_name] = pd.concat(
                [fold_preds[fid][m_name] for fid in causal_fold_ids], ignore_index=True
            )

    comp_rows = []
    for m_name, p_df in causal_preds.items():
        m_metrics = compute_all_target_metrics(causal_y_df, p_df)
        comp_rows.append({"model": m_name, **m_metrics})
    comparison_df = pd.DataFrame(comp_rows).sort_values("tx_wape_pct").reset_index(drop=True)
    fold_df = pd.DataFrame(fold_records)

    best_model_name = comparison_df.iloc[0]["model"]

    # Strictly causal conformal calibration eval: calibrate on earlier causal OOF folds, evaluate on later folds
    alpha = float(cfg.get("uncertainty", {}).get("conformal_alpha", 0.20))
    unc_metrics: Dict[str, Any] = {}
    if len(causal_fold_ids) >= 2:
        cal_eval_y_parts: List[pd.DataFrame] = []
        cal_eval_p_parts: List[pd.DataFrame] = []
        for idx in range(1, len(causal_fold_ids)):
            prev_fids = causal_fold_ids[:idx]
            curr_fid = causal_fold_ids[idx]
            cal_y_prior = pd.concat([fold_actuals[pid] for pid in prev_fids], ignore_index=True)
            cal_p_prior = pd.concat([fold_preds[pid][best_model_name] for pid in prev_fids], ignore_index=True)
            calibrator = ConformalIntervalCalibrator(alpha=alpha)
            calibrator.fit(cal_y_prior, cal_p_prior)
            fold_origin = pd.Timestamp(fold_actuals[curr_fid]["origin"].iloc[0])
            cal_curr = apply_ordered_raw_conformal_bounds(
                calibrator,
                fold_actuals[curr_fid],
                fold_preds[curr_fid][best_model_name],
                calendar_events=raw.calendar_events,
                as_of_time=fold_origin if enforce_as_of else None,
                audit_log_df=raw.event_audit_log,
            )
            cal_eval_y_parts.append(fold_actuals[curr_fid])
            cal_eval_p_parts.append(cal_curr)

        ce_y = pd.concat(cal_eval_y_parts, ignore_index=True)
        ce_p = pd.concat(cal_eval_p_parts, ignore_index=True)
        valid_ce = ce_y["tx_count"].notna().to_numpy() & (ce_y["is_missing_raw"].to_numpy() == 0)
        y_ce = ce_y.loc[valid_ce, "tx_count"].to_numpy()
        p10_ce = ce_p.loc[valid_ce, "tx_count_p10"].to_numpy()
        p50_ce = ce_p.loc[valid_ce, "tx_count_p50"].to_numpy()
        p90_ce = ce_p.loc[valid_ce, "tx_count_p90"].to_numpy()
        unc_metrics = interval_metrics(y_ce, p10_ce, p90_ce, alpha=alpha)
        unc_metrics["pinball_p10"] = round(pinball_loss(y_ce, p10_ce, 0.1), 3)
        unc_metrics["pinball_p50"] = round(pinball_loss(y_ce, p50_ce, 0.5), 3)
        unc_metrics["pinball_p90"] = round(pinball_loss(y_ce, p90_ce, 0.9), 3)
        unc_metrics["evaluated_folds"] = causal_fold_ids[1:]

    # Final ensemble weights fit across ALL historical OOF folds (used ONLY for future Nov 2026 inference)
    all_fids = [f[0] for f in folds]
    all_y = pd.concat([fold_actuals[fid] for fid in all_fids], ignore_index=True)
    valid_all = all_y["tx_count"].notna().to_numpy() & (all_y["is_missing_raw"].to_numpy() == 0)
    all_oof_arrays = {
        m_name: pd.concat([fold_preds[fid][m_name] for fid in all_fids], ignore_index=True)
        .loc[valid_all, "tx_count_pred"]
        .to_numpy(dtype=np.float64)
        for m_name in available_models
    }
    final_ensemble_weights = EnsembleForecaster.fit_optimal_weights(
        all_oof_arrays, all_y.loc[valid_all, "tx_count"].to_numpy(dtype=np.float64)
    )

    # Channel breakdown on causal OOF for best model
    best_oof = causal_preds[best_model_name]
    ch_rows = []
    for ch, grp_idx in causal_y_df.groupby("channel", observed=True).groups.items():
        idx = list(grp_idx)
        m_ch = compute_all_target_metrics(causal_y_df.iloc[idx], best_oof.iloc[idx])
        ch_rows.append({"channel": ch, "rows": len(idx), **m_ch})
    channel_df = pd.DataFrame(ch_rows).sort_values("channel").reset_index(drop=True)

    # Peak detection evaluation strictly on predicted tx_count_pred using clean median/MAD baselines
    pk_eval_df = causal_y_df.copy()
    pk_eval_df["tx_count_pred"] = best_oof["tx_count_pred"].to_numpy(dtype=np.float64)
    pk_eval_df = attach_clean_robust_baselines(clean_df, raw.peak_labels, pk_eval_df, origin_col="origin")
    peak_eval = evaluate_peak_and_anomaly_detection(
        pk_eval_df,
        raw.peak_labels,
        value_col="tx_count_pred",
    )

    summary = {
        "grain": grain,
        "folds": [{"fold": f[0], "val_start": str(f[1]), "val_end": str(f[2])} for f in folds],
        "causal_eval_folds": causal_fold_ids,
        "available_models": available_models,
        "nested_weights_by_fold": nested_weights_history,
        "ensemble_weights": final_ensemble_weights,
        "best_model": best_model_name,
        "uncertainty_metrics_oof": unc_metrics,
        "peak_detection_eval": peak_eval,
        "model_comparison": comparison_df.to_dict(orient="records"),
    }

    if save_reports and paths is not None:
        paths.ensure_output_dirs()
        comparison_df.to_csv(paths.reports_dir / "model_comparison.csv", index=False)
        fold_df.to_csv(paths.reports_dir / "fold_metrics.csv", index=False)
        channel_df.to_csv(paths.reports_dir / "channel_breakdown_metrics.csv", index=False)
        (paths.reports_dir / "backtest_summary.json").write_text(
            json.dumps(summary, indent=2, ensure_ascii=False), encoding="utf-8"
        )
        _write_comparison_markdown(comparison_df, channel_df, summary, paths.reports_dir / "model_comparison.md")

    return {
        "summary": summary,
        "comparison_df": comparison_df,
        "fold_df": fold_df,
        "channel_df": channel_df,
        "oof_y_df": causal_y_df,
        "oof_preds": causal_preds,
    }


def _write_comparison_markdown(
    comparison_df: pd.DataFrame,
    channel_df: pd.DataFrame,
    summary: Dict[str, Any],
    path: Path,
) -> None:
    lines = [
        "# Walk-Forward Backtest & Model Comparison Report",
        "",
        f"- **Forecasting Grain**: `{summary['grain']}`",
        f"- **Causal Evaluation Folds**: `{summary['causal_eval_folds']}`",
        f"- **Best Model**: `{summary['best_model']}`",
        f"- **Final Ensemble Weights (for Nov 2026)**: `{summary['ensemble_weights']}`",
        f"- **Causal Conformal Uncertainty (OOF)**: `{summary['uncertainty_metrics_oof']}`",
        f"- **Peak Detection Evaluation (OOF)**: `{summary['peak_detection_eval']}`",
        "",
        "## Model Comparison (Strictly Out-of-Sample Causal Folds)",
        "",
        "| Model | Evaluated Rows | Tx MAE | Tx RMSE | Tx WAPE (%) | Approved MAE | Declined MAE | Amount WAPE (%) |",
        "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for r in comparison_df.itertuples(index=False):
        lines.append(
            f"| `{r.model}` | {r.evaluated_rows:,} | {r.tx_mae:,.2f} | {r.tx_rmse:,.2f} | "
            f"{r.tx_wape_pct:.2f}% | {r.approved_mae:,.2f} | {r.declined_mae:,.2f} | {r.amount_wape_pct:.2f}% |"
        )

    lines.extend(
        [
            "",
            f"## Channel Breakdown (`{summary['best_model']}`)",
            "",
            "| Channel | Evaluated Rows | Tx MAE | Tx WAPE (%) | Amount WAPE (%) |",
            "| --- | ---: | ---: | ---: | ---: |",
        ]
    )
    for r in channel_df.itertuples(index=False):
        lines.append(
            f"| {r.channel} | {r.evaluated_rows:,} | {r.tx_mae:,.2f} | {r.tx_wape_pct:.2f}% | {r.amount_wape_pct:.2f}% |"
        )

    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
