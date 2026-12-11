"""Phase 2.1 independent end-to-end acceptance & security audit verification tests (isolated tmp_path)."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.main import ForecastService, ServicePaths, create_app
from src.drift import DriftConfig, run_drift_detection
from src.model_registry import (
    ensure_champion_seeded,
    get_active_champion_pointer,
    get_champion,
    get_model_version,
    register_model_version,
    rollback_to_version,
    sha256_file,
)
from src.monitoring import (
    CsvActualsAdapter,
    MonitoringStore,
    evaluate_forecasts_vs_actuals,
    ingest_actuals_dataframe,
    ingest_forecasts_dataframe,
    resolve_monitoring_paths,
)
from src.retraining import (
    RetrainingPolicy,
    approve_challenger,
    create_retraining_request,
    evaluate_retraining_recommendation,
    run_isolated_challenger_pipeline,
)


def _tmp_store(tmp_path: Path) -> MonitoringStore:
    paths = resolve_monitoring_paths(
        backend_dir=BACKEND_DIR,
        monitoring_dir=tmp_path / "monitoring",
        challengers_dir=tmp_path / "challengers",
    )
    return MonitoringStore(paths)


def test_audit_1_predict_autocaptures_real_forecasts_idempotently(tmp_path: Path) -> None:
    """Confirm `/predict` persists generated real forecasts idempotently when auto_capture is enabled."""
    store = _tmp_store(tmp_path)
    ensure_champion_seeded(store)
    svc = ForecastService(
        paths=ServicePaths(
            base_dir=BACKEND_DIR,
            bundle_path=BACKEND_DIR / "artifacts" / "models" / "final_forecaster_bundle.joblib",
            submission_path=BACKEND_DIR / "artifacts" / "outputs" / "submission_nov_2026.csv",
            data_raw_dir=BACKEND_DIR / "data" / "raw",
            config_path=BACKEND_DIR / "configs" / "default_config.yaml",
        )
    )
    app = create_app(service=svc, monitoring_store=store, auto_capture_forecasts=True)
    with TestClient(app) as client:
        r1 = client.get("/predict?bank_id=BNK_01&channel=MOBILE")
        r2 = client.get("/predict?bank_id=BNK_01&channel=MOBILE")
        assert r1.status_code == 200 and r2.status_code == 200
        assert r1.headers.get("x-forecast-mode") == "real"

    with store.connect() as conn:
        cnt = conn.execute("SELECT COUNT(*) AS c FROM forecast_records WHERE bank_id='BNK_01' AND channel='MOBILE'").fetchone()["c"]
    assert cnt == 24


def test_audit_2_actual_ingestion_csv_inline_delays_dups_missing_tz_and_isolation(tmp_path: Path) -> None:
    """Test CSV + inline ingestion, delayed actuals, duplicates, missing values, naive vs +01:00 ts & isolation."""
    store = _tmp_store(tmp_path)

    # Known forecast created 2026-12-05T00:00:00+01:00 for hours 01..06
    fcst = pd.DataFrame(
        [
            {
                "created_at": "2026-12-05T00:00:00+01:00",
                "origin_timestamp": "2026-12-05T00:00:00+01:00",
                "target_timestamp": f"2026-12-05T{h:02d}:00:00+01:00",
                "bank_id": "BNK_01",
                "channel": "MOBILE",
                "horizon_hours": h,
                "tx_count_pred": 500.0,
                "tx_count_p10": 400.0,
                "tx_count_p50": 500.0,
                "tx_count_p90": 600.0,
            }
            for h in range(1, 7)
        ]
    )
    assert ingest_forecasts_dataframe(store, fcst, model_version="v1.0.0-champion")["inserted"] == 6

    # Phase 2.2 fix check: mixed naive + offset timestamps in single CSV are BOTH parsed into canonical UTC without silent drop
    mixed_csv_path = tmp_path / "temp_actuals_mixed_tz.csv"
    pd.DataFrame(
        [
            {"timestamp_hour": "2026-12-05T01:00:00", "bank_id": "BNK_01", "channel": "MOBILE", "tx_count": 520.0},
            {"timestamp_hour": "2026-12-05T03:00:00+01:00", "bank_id": "BNK_01", "channel": "MOBILE", "tx_count": 480.0},
        ]
    ).to_csv(mixed_csv_path, index=False)
    mixed_loaded, mixed_report = CsvActualsAdapter(mixed_csv_path, source_label="audit_csv_mixed").load_actuals_with_report()
    assert len(mixed_loaded) == 2
    assert mixed_report["rejected_rows"] == 0

    # Uniform +01:00 CSV with duplicate key and missing NaN value
    csv_path = tmp_path / "temp_actuals.csv"
    pd.DataFrame(
        [
            {"timestamp_hour": "2026-12-05T01:00:00+01:00", "bank_id": "BNK_01", "channel": "MOBILE", "tx_count": 520.0},
            {"timestamp_hour": "2026-12-05T01:00:00+01:00", "bank_id": "BNK_01", "channel": "MOBILE", "tx_count": 999.0},  # dup
            {"timestamp_hour": "2026-12-05T02:00:00+01:00", "bank_id": "BNK_01", "channel": "MOBILE", "tx_count": np.nan},  # missing
            {"timestamp_hour": "2026-12-05T03:00:00+01:00", "bank_id": "BNK_01", "channel": "MOBILE", "tx_count": 480.0},
        ]
    ).to_csv(csv_path, index=False)

    csv_df = CsvActualsAdapter(csv_path, source_label="audit_csv").load_actuals()
    assert len(csv_df) == 3  # deduplicated
    res_csv = ingest_actuals_dataframe(store, csv_df, is_synthetic=False)
    assert res_csv == {"inserted": 3, "skipped_duplicate": 0, "missing_telemetry": 1, "rejected_invalid": 0, "rejection_reasons": []}

    # Inline ingestion: delayed actual (available_at 12:00) + duplicate of hour 01
    inline_df = pd.DataFrame(
        [
            {"target_timestamp": "2026-12-05T01:00:00+01:00", "bank_id": "BNK_01", "channel": "MOBILE", "tx_count": 520.0},
            {"target_timestamp": "2026-12-05T04:00:00", "bank_id": "BNK_01", "channel": "MOBILE", "tx_count": 510.0, "available_at": "2026-12-05T12:00:00+01:00"},
        ]
    )
    res_inl = ingest_actuals_dataframe(store, inline_df, is_synthetic=False, default_source="manual_api")
    assert res_inl == {"inserted": 1, "skipped_duplicate": 1, "missing_telemetry": 0, "rejected_invalid": 0, "rejection_reasons": []}

    # Ingest synthetic rows on SAME timestamps -> must NEVER contaminate real eval
    syn_df = pd.DataFrame(
        [
            {"target_timestamp": "2026-12-05T05:00:00+01:00", "bank_id": "BNK_01", "channel": "MOBILE", "tx_count": 99999.0},
            {"target_timestamp": "2026-12-05T01:00:00+01:00", "bank_id": "BNK_01", "channel": "MOBILE", "tx_count": 99999.0},
        ]
    )
    ingest_actuals_dataframe(store, syn_df, is_synthetic=True)

    # At 06:00 as_of_time: hour 01 (520) and hour 03 (480) are valid, hour 02 is missing, hour 04 delayed (12:00)
    ev_early = evaluate_forecasts_vs_actuals(
        store,
        model_version="v1.0.0-champion",
        data_scope="real",
        as_of_time="2026-12-05T06:00:00+01:00",
        persist=False,
    )
    assert ev_early["n_matched_rows"] == 2
    assert ev_early["n_missing_actuals"] == 1
    # Exact MAE: (|500-520| + |500-480|)/2 = 20.0
    assert ev_early["metrics_overall"]["mae"] == 20.0

    # At 13:00 as_of_time: hour 04 (510) is now visible; MAE = (20 + 20 + 10)/3 = 16.6667
    ev_late = evaluate_forecasts_vs_actuals(
        store,
        model_version="v1.0.0-champion",
        data_scope="real",
        as_of_time="2026-12-05T13:00:00+01:00",
        persist=False,
    )
    assert ev_late["n_matched_rows"] == 3
    assert ev_late["metrics_overall"]["mae"] == 16.6667


def test_audit_3_4_and_5_full_isolated_e2e_lifecycle_and_findings(tmp_path: Path) -> None:
    """Execute full E2E Steps 1-8 in isolated tmp_path store without touching production artifacts."""
    store = _tmp_store(tmp_path)
    orig_bundle_path = BACKEND_DIR / "artifacts" / "models" / "final_forecaster_bundle.joblib"
    orig_sha_before = sha256_file(orig_bundle_path)

    champ = ensure_champion_seeded(store)
    assert champ is not None and champ["version_id"] == "v1.0.0-champion"

    # Step 1 & 2: Generate a genuine live forecast using production bundle API and persist to isolated store
    from app.main import load_model_bundle, run_bundle_inference

    bundle = load_model_bundle(orig_bundle_path)
    svc_paths = ServicePaths(
        base_dir=BACKEND_DIR,
        bundle_path=orig_bundle_path,
        submission_path=BACKEND_DIR / "artifacts" / "outputs" / "submission_nov_2026.csv",
        data_raw_dir=BACKEND_DIR / "data" / "raw",
        config_path=BACKEND_DIR / "configs" / "default_config.yaml",
    )
    gen_fcst = run_bundle_inference(bundle, svc_paths, bank_id="BNK_01", channel="MOBILE").head(60).copy()
    origin_iso = "2026-10-31T23:00:00+01:00"
    gen_fcst["created_at"] = origin_iso
    gen_fcst["origin_timestamp"] = origin_iso
    gen_fcst["tx_count_pred"] = gen_fcst["tx_count_p50"]

    p_res = ingest_forecasts_dataframe(store, gen_fcst, model_version="v1.0.0-champion", source_type="real")
    assert p_res["inserted"] == 60

    # Step 3: Ingest corresponding post-cutoff actuals WITH all 4 compatible targets & degraded volume (+45% surge) in REAL test table (isolated in tmp_path only!)
    act_rows = []
    for _, r in gen_fcst.iterrows():
        t_val = pd.Timestamp(r["timestamp_hour"])
        surged = float(r["tx_count_p50"]) * 1.45  # triggers genuine WAPE degradation
        act_rows.append(
            {
                "target_timestamp": t_val.strftime("%Y-%m-%dT%H:%M:%S+01:00"),
                "bank_id": r["bank_id"],
                "channel": r["channel"],
                "tx_count": surged,
                "approved_count": surged * 0.92,
                "declined_count": surged * 0.08,
                "amount_dzd": surged * 950.0,
                "available_at": (t_val + pd.Timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M:%S+01:00"),
            }
        )
    a_res = ingest_actuals_dataframe(store, pd.DataFrame(act_rows), is_synthetic=False)
    assert a_res["inserted"] == 60

    # Step 4 & 5: Evaluate performance & generate drift report
    ev = evaluate_forecasts_vs_actuals(store, model_version="v1.0.0-champion", data_scope="real", persist=True)
    assert ev["n_matched_rows"] == 60
    assert len(ev["metrics_by_horizon"]) == 60
    assert ev["metrics_overall"]["wape_pct"] > 20.0

    ref_act = pd.read_csv(BACKEND_DIR / "data" / "raw" / "transactions_hourly_train.csv", nrows=5000)
    dr = run_drift_detection(
        store,
        model_version="v1.0.0-champion",
        data_scope="real",
        reference_actuals_df=ref_act,
        cfg=DriftConfig(min_volume_samples=48, min_perf_samples=48),
    )
    assert dr["performance_drift"]["status"] == "critical"
    assert any(a["category"] == "performance_degradation" for a in dr["alerts_created"])

    # Step 6: Retraining recommendation + request + isolated challenger
    rec = evaluate_retraining_recommendation(store, policy=RetrainingPolicy(min_new_valid_rows=50))
    assert rec["recommended"] is True
    assert rec["data_sufficient"] is True

    req = create_retraining_request(
        store,
        triggered_by="audit_runner",
        reason="Phase 2.1 E2E audit verification",
        policy=RetrainingPolicy(min_new_valid_rows=50),
    )
    assert req["data_sufficient"] is True

    # Run isolated challenger (`seasonal_naive`, `ridge`) -> gate MUST reject due to higher WAPE than champion
    chal_rep = run_isolated_challenger_pipeline(
        store,
        request_id=req["request_id"],
        challenger_version_id="v_audit_challenger",
        models_override=["seasonal_naive", "ridge"],
        n_folds_override=2,
        policy=RetrainingPolicy(min_new_valid_rows=50, max_wape_tradeoff_delta_pp=0.0),
    )
    assert chal_rep["promotion_eligible"] is False
    assert get_champion(store)["version_id"] == "v1.0.0-champion"

    # Phase 2.2 fix check: compatible ingested DB actuals WERE merged into training & advanced data_cutoff past 2026-10-31!
    assert chal_rep["data_provenance"]["merged_new_compatible_rows"] == 60
    assert chal_rep["data_cutoff"] > "2026-10-31T23:00:00+01:00"

    # Attempting unauthorized promotion of failed challenger raises PermissionError
    with pytest.raises(PermissionError):
        approve_challenger(store, "v_audit_challenger", approved_by="audit", reason="Try forcing")

    # Step 7 & 8: Register eligible candidate in tmp_path, approve -> promote -> rollback -> verify protected bundle unchanged
    good_art = tmp_path / "challengers" / "v_audit_eligible" / "model_bundle.joblib"
    good_art.parent.mkdir(parents=True, exist_ok=True)
    good_art.write_bytes(orig_bundle_path.read_bytes())

    register_model_version(
        store,
        version_id="v_audit_eligible",
        data_cutoff="2026-11-03T11:00:00+01:00",
        config={"audit_e2e": True},
        model_family="EnsembleForecaster(audit)",
        validation_metrics={
            "tx_wape_pct": 10.8,
            "promotion_gates": {
                "no_data_leakage": True,
                "no_critical_test_failures": True,
                "primary_metric_improved_or_within_policy": True,
                "no_unacceptable_segment_regression": True,
                "uncertainty_valid": True,
                "api_compatibility": True,
            },
            "promotion_eligible": True,
        },
        segment_metrics={},
        artifact_path=good_art,
        status="pending_approval",
    )
    promo = approve_challenger(store, "v_audit_eligible", approved_by="audit_lead", reason="All gates passed")
    assert promo["promoted_version_id"] == "v_audit_eligible"
    assert get_champion(store)["version_id"] == "v_audit_eligible"

    rb = rollback_to_version(store, "v1.0.0-champion", actor="audit_sre", reason="E2E rollback verification")
    assert rb["restored_version_id"] == "v1.0.0-champion"
    assert get_champion(store)["version_id"] == "v1.0.0-champion"
    assert get_active_champion_pointer(store)["champion_version_id"] == "v1.0.0-champion"

    # Protected original bundle MUST be 100% untouched byte-for-byte
    assert sha256_file(orig_bundle_path) == orig_sha_before
