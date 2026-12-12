"""Tests verifying promoted Option 1 improvements and parity with isolated integration candidate."""

from __future__ import annotations

import sys
import types
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parent.parent
PROJECT_ROOT = BACKEND_DIR.parent
INTEGRATION_DIR = PROJECT_ROOT / "diagnostics" / "improvement_experiments" / "integration"

if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.main import VALID_BANKS, VALID_CHANNELS, create_app, load_model_bundle, run_bundle_inference
from app.main import ServicePaths
from src.config import ProjectPaths, load_config
from src.evaluation import run_leakage_checks
from src.event_intelligence import (
    apply_residual_event_uplift,
    build_event_feature_grid,
    filter_calendar_events_as_of,
    filter_declared_events_for_scope,
    fit_residual_event_uplift,
)
from src.feature_engineering import build_feature_table
from src.peak_detection import (
    attach_clean_robust_baselines,
    detect_anomalies_robust,
    evaluate_peak_detection_against_labels,
)
from src.postprocessing import apply_guichet_zero_mask, apply_ordered_raw_conformal_bounds
from src.preprocessing import load_raw_datasets, preprocess_transactions
from src.uncertainty import ConformalIntervalCalibrator


def _load_candidate_pkg() -> types.ModuleType:
    pkg_name = "_cand_integration"
    if pkg_name not in sys.modules:
        pkg = types.ModuleType(pkg_name)
        pkg.__path__ = [str(INTEGRATION_DIR)]
        pkg.__package__ = pkg_name
        sys.modules[pkg_name] = pkg
    return sys.modules[pkg_name]


def test_promoted_event_governance_propose_pending_future_and_isolation() -> None:
    origin = pd.Timestamp("2026-09-01T00:00:00+01:00")
    cal = pd.DataFrame(
        [
            {
                "event_id": "CAL_CONF",
                "title": "Confirmed Event",
                "category": "sport",
                "start_datetime": "2026-09-02T10:00:00+01:00",
                "end_datetime": "2026-09-02T12:00:00+01:00",
                "scope": "national",
                "channels_concerned": "MOBILE",
                "expected_impact": "moyen",
                "validation_status": "confirmé",
                "confidence_level": 0.9,
            },
            {
                "event_id": "CAL_PROP",
                "title": "Proposed Event",
                "category": "sport",
                "start_datetime": "2026-09-02T10:00:00+01:00",
                "end_datetime": "2026-09-02T12:00:00+01:00",
                "scope": "national",
                "channels_concerned": "MOBILE",
                "expected_impact": "élevé",
                "validation_status": "proposé",
                "confidence_level": 0.5,
            },
        ]
    )
    cal["start_datetime"] = pd.to_datetime(cal["start_datetime"])
    cal["end_datetime"] = pd.to_datetime(cal["end_datetime"])

    cal_filtered = filter_calendar_events_as_of(cal, as_of_time=origin)
    assert cal_filtered["event_id"].tolist() == ["CAL_CONF"]

    dec = pd.DataFrame(
        [
            {
                "declared_event_id": "DEC_APP",
                "bank_id": "BNK_01",
                "title": "Approved Past",
                "event_type": "campagne de souscription",
                "start_datetime": "2026-09-02T10:00:00+01:00",
                "end_datetime": "2026-09-02T14:00:00+01:00",
                "channels_concerned": "MOBILE",
                "declared_impact": "moyen",
                "declared_at": "2026-08-30T10:00:00+01:00",
                "visibility": "publié_immédiatement",
                "validation_status": "approuvé",
                "validated_at": "2026-08-31T10:00:00+01:00",
            },
            {
                "declared_event_id": "DEC_PEND",
                "bank_id": "BNK_01",
                "title": "Pending",
                "event_type": "campagne de souscription",
                "start_datetime": "2026-09-02T10:00:00+01:00",
                "end_datetime": "2026-09-02T14:00:00+01:00",
                "channels_concerned": "MOBILE",
                "declared_impact": "élevé",
                "declared_at": "2026-08-30T10:00:00+01:00",
                "visibility": "soumis_validation",
                "validation_status": "en_attente",
                "validated_at": pd.NaT,
            },
            {
                "declared_event_id": "DEC_PRIV",
                "bank_id": "BNK_02",
                "title": "Private BNK_02",
                "event_type": "campagne de souscription",
                "start_datetime": "2026-09-02T10:00:00+01:00",
                "end_datetime": "2026-09-02T14:00:00+01:00",
                "channels_concerned": "MOBILE",
                "declared_impact": "élevé",
                "declared_at": "2026-08-30T10:00:00+01:00",
                "visibility": "organisation_uniquement",
                "validation_status": "approuvé",
                "validated_at": "2026-08-31T10:00:00+01:00",
            },
            {
                "declared_event_id": "DEC_FUT",
                "bank_id": "BNK_01",
                "title": "Future Declared",
                "event_type": "campagne de souscription",
                "start_datetime": "2026-09-02T10:00:00+01:00",
                "end_datetime": "2026-09-02T14:00:00+01:00",
                "channels_concerned": "MOBILE",
                "declared_impact": "élevé",
                "declared_at": "2026-09-01T06:00:00+01:00",
                "visibility": "publié_immédiatement",
                "validation_status": "approuvé",
                "validated_at": "2026-09-01T07:00:00+01:00",
            },
        ]
    )
    for col in ("start_datetime", "end_datetime", "declared_at", "validated_at"):
        dec[col] = pd.to_datetime(dec[col])

    # Default excludes pending, future, and private in central mode
    d_default = filter_declared_events_for_scope(dec, isolation_mode="central_public_only", as_of_time=origin)
    assert d_default["declared_event_id"].tolist() == ["DEC_APP"]

    # Bank-private only sees owner private event
    d_b1 = filter_declared_events_for_scope(dec, isolation_mode="bank_private", viewer_bank_id="BNK_01", as_of_time=origin)
    assert d_b1["declared_event_id"].tolist() == ["DEC_APP"]
    d_b2 = filter_declared_events_for_scope(dec, isolation_mode="bank_private", viewer_bank_id="BNK_02", as_of_time=origin)
    assert set(d_b2["declared_event_id"].tolist()) == {"DEC_APP", "DEC_PRIV"}

    banks = pd.DataFrame(
        [
            {"bank_id": "BNK_01", "bank_type": "publique", "primary_regions": "Alger", "card_network": "CIB", "capacity_tx_per_hour": 10000, "launch_TPE": "2020-01-01", "launch_GAB": "2020-01-01", "launch_ECOMMERCE": "2020-01-01", "launch_MOBILE": "2020-01-01", "launch_GUICHET": "2020-01-01"},
            {"bank_id": "BNK_02", "bank_type": "privée", "primary_regions": "Oran", "card_network": "CIB", "capacity_tx_per_hour": 8000, "launch_TPE": "2020-01-01", "launch_GAB": "2020-01-01", "launch_ECOMMERCE": "2020-01-01", "launch_MOBILE": "2020-01-01", "launch_GUICHET": "2020-01-01"},
        ]
    )
    grid = build_event_feature_grid(
        timestamps=[pd.Timestamp("2026-09-02T11:00:00+01:00")],
        banks=banks,
        calendar_events=cal,
        declared_events=dec,
        isolation_mode="central_public_only",
        as_of_time=origin,
    )
    row_b1 = grid[(grid["bank_id"] == "BNK_01") & (grid["channel"] == "MOBILE")].iloc[0]
    row_b2 = grid[(grid["bank_id"] == "BNK_02") & (grid["channel"] == "MOBILE")].iloc[0]
    assert row_b1["cal_event_count"] == 1.0  # only confirmed, not propose
    assert row_b1["dec_event_count"] == 1.0  # only approved <= origin
    assert row_b1["dec_is_pending"] == 0.0
    assert row_b2["dec_event_count"] == 0.0  # BNK_02 private excluded in central mode


def test_promoted_leakage_checks_and_feature_table_pass() -> None:
    cfg = load_config(BACKEND_DIR / "configs" / "default_config.yaml", project_root=BACKEND_DIR)
    paths = ProjectPaths(
        project_root=BACKEND_DIR,
        data_raw_dir=BACKEND_DIR / "data" / "raw",
        artifacts_dir=BACKEND_DIR / "artifacts",
        models_dir=BACKEND_DIR / "artifacts" / "models",
        reports_dir=BACKEND_DIR / "artifacts" / "reports",
        outputs_dir=BACKEND_DIR / "artifacts" / "outputs",
    )
    raw = load_raw_datasets(paths)
    clean, _ = preprocess_transactions(raw, cfg)
    res = run_leakage_checks(clean, raw, cfg)
    assert res["passed"] is True
    assert res["unapproved_event_governance_leak_max_diff"] == 0.0


def test_promoted_residual_uplift_noop_and_uncertainty_ordering() -> None:
    oof_hist = pd.DataFrame(
        [
            {
                "timestamp_hour": pd.Timestamp("2026-08-01T10:00:00+01:00"),
                "bank_id": "BNK_01",
                "channel": "MOBILE",
                "is_missing_raw": 0,
                "tx_count": 120.0,
                "pred_lightgbm": 100.0,
            }
        ]
    )
    dec = pd.DataFrame(
        [
            {
                "declared_event_id": "D1",
                "bank_id": "BNK_01",
                "event_type": "campagne de souscription",
                "start_datetime": pd.Timestamp("2026-08-01T09:00:00+01:00"),
                "end_datetime": pd.Timestamp("2026-08-01T12:00:00+01:00"),
                "channels_concerned": "MOBILE",
                "declared_at": pd.Timestamp("2026-07-25T10:00:00+01:00"),
                "visibility": "publié_immédiatement",
                "validation_status": "approuvé",
                "validated_at": pd.Timestamp("2026-07-26T10:00:00+01:00"),
            }
        ]
    )
    tbl = fit_residual_event_uplift(
        oof_hist, dec, origin_ts=pd.Timestamp("2026-09-01T00:00:00+01:00"), min_occurrences=2
    )
    assert tbl == {}

    ctx = pd.DataFrame(
        [
            {"timestamp_hour": pd.Timestamp("2026-11-01T00:00:00+01:00"), "bank_id": "BNK_01", "channel": "GUICHET"},
            {"timestamp_hour": pd.Timestamp("2026-11-02T10:00:00+01:00"), "bank_id": "BNK_01", "channel": "GUICHET"},
            {"timestamp_hour": pd.Timestamp("2026-11-01T00:00:00+01:00"), "bank_id": "BNK_01", "channel": "MOBILE"},
        ]
    )
    preds = pd.DataFrame(
        {
            "tx_count_pred": [5.0, 25.0, 400.0],
            "tx_count_p10": [-2.0, 30.0, 350.0],  # crossing quantile + negative
            "tx_count_p50": [5.0, 25.0, 400.0],
            "tx_count_p90": [10.0, 20.0, 450.0],  # crossing upper quantile
        }
    )
    noop = apply_residual_event_uplift(ctx, preds, dec, uplift_table=tbl)
    pd.testing.assert_frame_equal(noop, preds)

    cal = ConformalIntervalCalibrator(alpha=0.20)
    cal.mode_ = "cqr"
    cal.global_q_adj_ = 0.0
    cal.channel_q_adj_ = {"GUICHET": 0.0, "MOBILE": 0.0}
    cal.is_fitted_ = True
    cal.calibration_rows_ = 10

    cal_df = pd.DataFrame(
        [
            {
                "event_id": "HOL_NOV1",
                "title": "1er Novembre",
                "category": "jour férié national",
                "start_datetime": pd.Timestamp("2026-11-01T00:00:00+01:00"),
                "end_datetime": pd.Timestamp("2026-11-01T23:00:00+01:00"),
                "scope": "national",
                "validation_status": "confirmé",
            }
        ]
    )
    ordered = apply_ordered_raw_conformal_bounds(cal, ctx, preds, calendar_events=cal_df)
    assert (ordered["tx_count_p10"] >= 0.0).all()
    assert (ordered["tx_count_p10"] <= ordered["tx_count_p50"]).all()
    assert (ordered["tx_count_p50"] <= ordered["tx_count_p90"]).all()
    assert ordered.loc[0, "tx_count_p50"] == 0.0
    assert ordered.loc[1, "tx_count_p50"] == 25.0
    assert ordered.loc[2, "tx_count_p50"] == 400.0


def test_promoted_peak_detection_predicted_eval_and_parity_with_candidate() -> None:
    assert evaluate_peak_detection_against_labels.__defaults__[0] == "tx_count_pred"

    cfg = load_config(BACKEND_DIR / "configs" / "default_config.yaml", project_root=BACKEND_DIR)
    paths = ProjectPaths(
        project_root=BACKEND_DIR,
        data_raw_dir=BACKEND_DIR / "data" / "raw",
        artifacts_dir=BACKEND_DIR / "artifacts",
        models_dir=BACKEND_DIR / "artifacts" / "models",
        reports_dir=BACKEND_DIR / "artifacts" / "reports",
        outputs_dir=BACKEND_DIR / "artifacts" / "outputs",
    )
    raw = load_raw_datasets(paths)
    clean_train, _ = preprocess_transactions(raw, cfg)

    origin = pd.Timestamp("2026-10-01T00:00:00+01:00")
    sub = clean_train.loc[
        (clean_train["timestamp_hour"] >= origin)
        & (clean_train["timestamp_hour"] < pd.Timestamp("2026-10-08T00:00:00+01:00"))
    ].copy()
    sub["origin"] = origin
    sub["tx_count_pred"] = sub["tx_count"].fillna(0.0)

    pk_df = attach_clean_robust_baselines(clean_train, raw.peak_labels, sub, origin_col="origin")
    det = detect_anomalies_robust(pk_df, value_col="tx_count_pred")
    closed_guichet = (
        (det["channel"] == "GUICHET")
        & (det["timestamp_hour"].dt.day_of_week.isin([4, 5]) | (det["timestamp_hour"].dt.hour < 8) | (det["timestamp_hour"].dt.hour > 15))
    )
    assert (det.loc[closed_guichet, "detected_label"].isin(["normal", "missing"])).all()

    res = evaluate_peak_detection_against_labels(pk_df, raw.peak_labels, value_col="tx_count_pred")
    assert {"window_precision", "window_recall", "window_f1", "hourly_precision", "hourly_recall", "hourly_f1", "false_alarm_rate"}.issubset(res.keys())


def test_production_vs_isolated_candidate_api_and_inference_parity() -> None:
    if not INTEGRATION_DIR.is_dir():
        pytest.skip(f"isolated candidate code not in the repository: {INTEGRATION_DIR} "
                    "(diagnostics/improvement_experiments/integration was never committed)")
    _load_candidate_pkg()
    from _cand_integration.app.main import create_candidate_app
    from _cand_integration.src.candidate_pipeline import run_candidate_bundle_inference

    prod_app = create_app()
    cand_app = create_candidate_app()

    with TestClient(prod_app) as prod_client, TestClient(cand_app) as cand_client:
        for bank_id in VALID_BANKS:
            for channel in VALID_CHANNELS:
                rp = prod_client.get("/predict", params={"bank_id": bank_id, "channel": channel})
                rc = cand_client.get("/predict", params={"bank_id": bank_id, "channel": channel})
                assert rp.status_code == 200 and rc.status_code == 200
                assert rp.headers.get("x-forecast-mode") == rc.headers.get("x-forecast-mode") == "real"
                assert rp.json() == rc.json()

        # Explicit GUICHET closed/holiday check (Nov 1 is national holiday & hour 00 is closed)
        rg = prod_client.get("/predict?bank_id=BNK_02&channel=GUICHET").json()
        assert all(pt["volume"] == 0 and pt["lower_bound"] == 0 and pt["upper_bound"] == 0 for pt in rg["forecast"])

    # Live bundle inference parity check on GUICHET
    bundle_path = BACKEND_DIR / "artifacts" / "models" / "final_forecaster_bundle.joblib"
    bundle = load_model_bundle(bundle_path)
    svc_paths = ServicePaths(
        base_dir=BACKEND_DIR,
        bundle_path=bundle_path,
        submission_path=BACKEND_DIR / "artifacts" / "outputs" / "submission_nov_2026.csv",
        data_raw_dir=BACKEND_DIR / "data" / "raw",
        config_path=BACKEND_DIR / "configs" / "default_config.yaml",
    )
    prod_inf = run_bundle_inference(bundle, svc_paths, bank_id="BNK_02", channel="GUICHET")
    cand_inf = run_candidate_bundle_inference(
        bundle,
        data_raw_dir=BACKEND_DIR / "data" / "raw",
        config_path=BACKEND_DIR / "configs" / "default_config.yaml",
        residual_uplift_table={},
        bank_id="BNK_02",
        channel="GUICHET",
    )
    assert len(prod_inf) == len(cand_inf) == 720
    assert float((prod_inf["tx_count_p10"] - cand_inf["tx_count_p10"]).abs().max()) == 0.0
    assert float((prod_inf["tx_count_p50"] - cand_inf["tx_count_p50"]).abs().max()) == 0.0
    assert float((prod_inf["tx_count_p90"] - cand_inf["tx_count_p90"]).abs().max()) == 0.0
