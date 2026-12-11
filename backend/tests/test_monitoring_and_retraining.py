"""Comprehensive tests for monitoring, drift detection, retraining gates, registry, rollback & API."""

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

from app.main import ServicePaths, create_app
from app.security import AuthenticatedPrincipal, SecurityConfig
from src.drift import DriftConfig, assess_data_quality, compute_psi, run_drift_detection
from src.model_registry import (
    ensure_champion_seeded,
    get_active_champion_pointer,
    get_champion,
    list_model_versions,
    register_model_version,
    rollback_to_version,
    sha256_file,
)
from src.monitoring import (
    CsvActualsAdapter,
    MonitoringStore,
    evaluate_forecasts_vs_actuals,
    generate_synthetic_demo_dataset,
    ingest_actuals_dataframe,
    ingest_forecasts_dataframe,
    resolve_monitoring_paths,
)
from src.retraining import (
    RetrainingPolicy,
    approve_challenger,
    create_retraining_request,
    evaluate_retraining_recommendation,
    reject_challenger,
    run_isolated_challenger_pipeline,
)


def _isolated_store(tmp_path: Path) -> MonitoringStore:
    paths = resolve_monitoring_paths(backend_dir=BACKEND_DIR, monitoring_dir=tmp_path / "monitoring")
    return MonitoringStore(paths)


def test_forecast_actual_matching_duplicates_missing_delayed_and_zeros(tmp_path: Path) -> None:
    store = _isolated_store(tmp_path)

    # 1. Valid forecasts (created_at < target_timestamp) + invalid hindsight forecast (created_at >= target)
    fcst = pd.DataFrame(
        [
            {
                "created_at": "2026-12-01T00:00:00+01:00",
                "origin_timestamp": "2026-12-01T00:00:00+01:00",
                "target_timestamp": "2026-12-01T01:00:00+01:00",
                "bank_id": "BNK_01",
                "channel": "MOBILE",
                "horizon_hours": 1,
                "tx_count_pred": 500.0,
                "tx_count_p10": 420.0,
                "tx_count_p50": 500.0,
                "tx_count_p90": 580.0,
            },
            {
                "created_at": "2026-12-01T00:00:00+01:00",
                "origin_timestamp": "2026-12-01T00:00:00+01:00",
                "target_timestamp": "2026-12-01T02:00:00+01:00",
                "bank_id": "BNK_01",
                "channel": "GUICHET",
                "horizon_hours": 2,
                "tx_count_pred": 0.0,
                "tx_count_p10": 0.0,
                "tx_count_p50": 0.0,
                "tx_count_p90": 0.0,
            },
            {
                "created_at": "2026-12-01T00:00:00+01:00",
                "origin_timestamp": "2026-12-01T00:00:00+01:00",
                "target_timestamp": "2026-12-01T03:00:00+01:00",
                "bank_id": "BNK_01",
                "channel": "MOBILE",
                "horizon_hours": 3,
                "tx_count_pred": 400.0,
                "tx_count_p10": 320.0,
                "tx_count_p50": 400.0,
                "tx_count_p90": 480.0,
            },
            # Invalid retrospective forecast (leakage guard must reject!)
            {
                "created_at": "2026-12-01T05:00:00+01:00",
                "origin_timestamp": "2026-12-01T05:00:00+01:00",
                "target_timestamp": "2026-12-01T04:00:00+01:00",
                "bank_id": "BNK_01",
                "channel": "MOBILE",
                "horizon_hours": 1,
                "tx_count_pred": 300.0,
            },
        ]
    )
    f_res1 = ingest_forecasts_dataframe(store, fcst, model_version="v1.0.0-champion", source_type="real")
    assert f_res1 == {"inserted": 3, "skipped_duplicate": 0, "rejected_invalid_time": 1, "rejected_invalid_data": 0}

    # Re-ingesting exact same forecasts skips duplicates
    f_res2 = ingest_forecasts_dataframe(store, fcst, model_version="v1.0.0-champion", source_type="real")
    assert f_res2["inserted"] == 0 and f_res2["skipped_duplicate"] == 3

    # 2. Ingest actuals: normal (horizon 1), zero GUICHET (horizon 2), and delayed missing (horizon 3, available later)
    act = pd.DataFrame(
        [
            {
                "target_timestamp": "2026-12-01T01:00:00+01:00",
                "bank_id": "BNK_01",
                "channel": "MOBILE",
                "tx_count": 550.0,
                "available_at": "2026-12-01T02:00:00+01:00",
            },
            {
                "target_timestamp": "2026-12-01T02:00:00+01:00",
                "bank_id": "BNK_01",
                "channel": "GUICHET",
                "tx_count": 0.0,
                "available_at": "2026-12-01T03:00:00+01:00",
            },
            {
                "target_timestamp": "2026-12-01T03:00:00+01:00",
                "bank_id": "BNK_01",
                "channel": "MOBILE",
                "tx_count": np.nan,  # missing telemetry
                "available_at": "2026-12-01T10:00:00+01:00",
            },
        ]
    )
    a_res1 = ingest_actuals_dataframe(store, act, is_synthetic=False)
    assert a_res1 == {"inserted": 3, "skipped_duplicate": 0, "missing_telemetry": 1, "rejected_invalid": 0, "rejection_reasons": []}

    # Duplicate actual ingestion prevented
    a_res2 = ingest_actuals_dataframe(store, act, is_synthetic=False)
    assert a_res2["inserted"] == 0 and a_res2["skipped_duplicate"] == 3

    # Delayed actual cutoff: at 02:30 only horizon 1 actual is available
    ev_early = evaluate_forecasts_vs_actuals(
        store,
        model_version="v1.0.0-champion",
        data_scope="real",
        as_of_time="2026-12-01T02:30:00+01:00",
        persist=False,
    )
    assert ev_early["n_matched_rows"] == 1
    assert list(ev_early["metrics_by_horizon"].keys()) == ["1"]

    # After all actuals arrive: missing telemetry excluded from metrics, zero GUICHET gives 0.0 sMAPE
    ev_full = evaluate_forecasts_vs_actuals(
        store,
        model_version="v1.0.0-champion",
        data_scope="real",
        persist=True,
    )
    assert ev_full["n_matched_rows"] == 2
    assert ev_full["n_missing_actuals"] == 1
    assert ev_full["n_zero_actuals"] == 1
    assert set(ev_full["metrics_by_horizon"].keys()) == {"1", "2"}
    assert ev_full["metrics_by_channel"]["GUICHET"]["smape_pct"] == 0.0
    assert ev_full["metrics_by_bank"]["BNK_01"]["n_rows"] == 2


def test_real_vs_synthetic_strict_isolation_and_csv_adapter(tmp_path: Path) -> None:
    store = _isolated_store(tmp_path)
    fcst_df, act_df = generate_synthetic_demo_dataset(output_dir=tmp_path / "demo", n_hours=48, inject_drift=True)

    # Test CSV adapter loading
    csv_adapter = CsvActualsAdapter(tmp_path / "demo" / "synthetic_demo_actuals.csv")
    loaded_act = csv_adapter.load_actuals()
    assert len(loaded_act) == 48 * 25

    ingest_forecasts_dataframe(store, fcst_df, model_version="v1.0.0-champion", source_type="synthetic_demo")
    ingest_actuals_dataframe(store, loaded_act, is_synthetic=True)

    # Real evaluation must NOT mix synthetic demo data
    ev_real = evaluate_forecasts_vs_actuals(store, model_version="v1.0.0-champion", data_scope="real", persist=False)
    assert ev_real["n_matched_rows"] == 0

    # Synthetic evaluation must work separately and include secondary targets
    ev_syn = evaluate_forecasts_vs_actuals(store, model_version="v1.0.0-champion", data_scope="synthetic_demo", persist=True)
    assert ev_syn["n_matched_rows"] > 1000
    assert {"approved_count", "declined_count", "amount_dzd"}.issubset(ev_syn["secondary_targets"].keys())


def test_drift_min_sample_guard_data_quality_separation_and_psi(tmp_path: Path) -> None:
    store = _isolated_store(tmp_path)
    ensure_champion_seeded(store)

    # PSI basic check
    rng = np.random.default_rng(1)
    ref = rng.normal(100.0, 10.0, size=1000)
    same = rng.normal(100.0, 10.0, size=1000)
    shifted = rng.normal(145.0, 10.0, size=1000)
    assert (compute_psi(ref, same)["psi"] or 0.0) < 0.10
    assert (compute_psi(ref, shifted)["psi"] or 0.0) > 0.25

    # Small sample size (< min_volume_samples & < min_perf_samples) must NOT fire drift alerts
    tiny_act = pd.DataFrame(
        [
            {"target_timestamp": f"2026-12-01T{h:02d}:00:00+01:00", "bank_id": "BNK_01", "channel": "MOBILE", "tx_count": 9999.0}
            for h in range(1, 11)
        ]
    )
    ingest_actuals_dataframe(store, tiny_act, is_synthetic=False)
    ref_df = pd.DataFrame(
        [{"target_timestamp": f"2026-10-01T{h:02d}:00:00+01:00", "bank_id": "BNK_01", "channel": "MOBILE", "tx_count": 500.0 + h} for h in range(24)] * 10
    )
    dr_tiny = run_drift_detection(
        store,
        data_scope="real",
        reference_actuals_df=ref_df,
        cfg=DriftConfig(min_volume_samples=168, min_perf_samples=48),
    )
    assert dr_tiny["overall_severity"] == "insufficient_data"
    assert len(dr_tiny["alerts_created"]) == 0

    # High missingness (>20%) triggers data_quality alert rather than blaming model drift
    corrupt_df = pd.DataFrame(
        [{"target_timestamp": f"2026-12-02T{h:02d}:00:00+01:00", "bank_id": "BNK_01", "channel": "MOBILE", "tx_count": np.nan if h < 10 else 500.0} for h in range(24)]
    )
    dq = assess_data_quality(corrupt_df)
    assert dq["severity"] == "critical"


def test_retraining_data_gate_isolated_challenger_approval_and_rollback(tmp_path: Path) -> None:
    store = _isolated_store(tmp_path)
    ensure_champion_seeded(store)
    init_champ = get_champion(store)
    assert init_champ is not None and init_champ["version_id"] == "v1.0.0-champion"

    # With 0 newly ingested real actuals after cutoff, strict policy blocks retraining
    req_blocked = create_retraining_request(
        store,
        triggered_by="test_suite",
        reason="Scheduled check",
        policy=RetrainingPolicy(min_new_valid_rows=168),
    )
    assert req_blocked["status"] == "blocked_insufficient_data"
    assert req_blocked["data_sufficient"] is False
    with pytest.raises(RuntimeError):
        run_isolated_challenger_pipeline(store, request_id=req_blocked["request_id"])

    # Incomplete tx_count-only post-cutoff actuals MUST stay blocked (retraining contract requires all 4 targets)
    incomplete_post = pd.DataFrame(
        [
            {"target_timestamp": f"2026-11-01T{h:02d}:00:00+01:00", "bank_id": f"BNK_0{b}", "channel": "MOBILE", "tx_count": 500.0}
            for h in range(24)
            for b in range(1, 6)
        ]
    )
    ingest_actuals_dataframe(store, incomplete_post, is_synthetic=False)
    rec_inc = evaluate_retraining_recommendation(store, policy=RetrainingPolicy(min_new_valid_rows=100))
    assert rec_inc["data_sufficient"] is False

    # Now ingest compatible post-cutoff actuals with all 4 training targets (tx_count, approved_count, declined_count, amount_dzd)
    real_post = pd.DataFrame(
        [
            {
                "target_timestamp": f"2026-11-02T{h:02d}:00:00+01:00",
                "bank_id": f"BNK_0{b}",
                "channel": "MOBILE",
                "tx_count": 500.0,
                "approved_count": 460.0,
                "declined_count": 40.0,
                "amount_dzd": 460000.0,
            }
            for h in range(24)
            for b in range(1, 6)
        ]
    )  # 120 compatible rows
    ingest_actuals_dataframe(store, real_post, is_synthetic=False)
    rec = evaluate_retraining_recommendation(store, policy=RetrainingPolicy(min_new_valid_rows=100))
    assert rec["data_sufficient"] is True

    # Train isolated fast challenger (`ridge` + `seasonal_naive`) — note it has HIGHER WAPE (~14.8%) than LightGBM champion (11.2%) -> Gate MUST block promotion!
    req_ok = create_retraining_request(
        store,
        triggered_by="test_suite",
        reason="Fast isolated gate test",
        policy=RetrainingPolicy(min_new_valid_rows=100),
    )
    assert req_ok["data_sufficient"] is True
    report = run_isolated_challenger_pipeline(
        store,
        request_id=req_ok["request_id"],
        challenger_version_id="v_test_worse_challenger",
        models_override=["seasonal_naive", "ridge"],
        n_folds_override=2,
        policy=RetrainingPolicy(min_new_valid_rows=100, max_wape_tradeoff_delta_pp=0.0),
    )
    assert report["gates"]["no_data_leakage"] is True
    assert report["gates"]["api_compatibility"] is True
    assert report["gates"]["primary_metric_improved_or_within_policy"] is False
    assert report["promotion_eligible"] is False

    # Champion MUST NOT have changed
    assert get_champion(store)["version_id"] == "v1.0.0-champion"

    # Attempting to approve an ineligible challenger MUST fail
    with pytest.raises(PermissionError):
        approve_challenger(store, "v_test_worse_challenger", approved_by="lead_ml", reason="Attempt override")

    # Rejecting ineligible challenger explicitly updates registry cleanly
    rej = reject_challenger(store, "v_test_worse_challenger", actor="lead_ml", reason="Higher WAPE than champion")
    assert rej["status"] == "rejected"

    # Now test full Promotion + Rollback lifecycle on an eligible registered challenger
    good_art = store.paths.challengers_dir / "v_test_good" / "model_bundle.joblib"
    good_art.parent.mkdir(parents=True, exist_ok=True)
    # Reuse existing bundle path content read-only into isolated challenger folder just to test artifact checksum + promotion/rollback mechanics
    orig_bundle = BACKEND_DIR / "artifacts" / "models" / "final_forecaster_bundle.joblib"
    good_art.write_bytes(orig_bundle.read_bytes())

    register_model_version(
        store,
        version_id="v_test_good",
        data_cutoff="2026-11-05T00:00:00+01:00",
        config={"test": True},
        model_family="EnsembleForecaster(test)",
        validation_metrics={
            "tx_wape_pct": 10.90,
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
    promo = approve_challenger(store, "v_test_good", approved_by="lead_ml", reason="Verified metrics & gates passed")
    assert promo["promoted_version_id"] == "v_test_good"
    assert get_champion(store)["version_id"] == "v_test_good"
    assert get_active_champion_pointer(store)["champion_version_id"] == "v_test_good"

    # Rollback back to original protected champion
    rb = rollback_to_version(store, "v1.0.0-champion", actor="sre_oncall", reason="Restore baseline champion")
    assert rb["restored_version_id"] == "v1.0.0-champion"
    assert get_champion(store)["version_id"] == "v1.0.0-champion"
    assert sha256_file(orig_bundle) == get_champion(store)["artifact_checksum_sha256"]
    assert len(list_model_versions(store)) >= 3
    assert len(store.list_audit_trail(limit=50)) >= 5


def test_monitoring_api_endpoints_and_predict_backward_compatibility(tmp_path: Path) -> None:
    store = _isolated_store(tmp_path)
    svc_paths = ServicePaths(
        base_dir=BACKEND_DIR,
        bundle_path=BACKEND_DIR / "artifacts" / "models" / "final_forecaster_bundle.joblib",
        submission_path=BACKEND_DIR / "artifacts" / "outputs" / "submission_nov_2026.csv",
        data_raw_dir=BACKEND_DIR / "data" / "raw",
        config_path=BACKEND_DIR / "configs" / "default_config.yaml",
    )
    from app.main import ForecastService

    sec_cfg = SecurityConfig(
        tokens={
            "tok_viewer": AuthenticatedPrincipal(subject="ci_viewer", role="viewer"),
            "tok_operator": AuthenticatedPrincipal(subject="ci_operator", role="operator"),
            "tok_admin": AuthenticatedPrincipal(subject="ci_admin", role="admin"),
        },
        allowlisted_ingestion_dir=store.paths.ingestion_dir,
    )
    h_view = {"Authorization": "Bearer tok_viewer"}
    h_op = {"Authorization": "Bearer tok_operator"}

    svc = ForecastService(paths=svc_paths)
    application = create_app(service=svc, monitoring_store=store, security_config=sec_cfg, auto_capture_forecasts=False)

    with TestClient(application) as client:
        # 1. Existing /predict endpoint & schema completely intact (remains open for frontend compatibility)
        pr = client.get("/predict?bank_id=BNK_01&channel=MOBILE")
        assert pr.status_code == 200
        assert pr.headers.get("x-forecast-mode") == "real"
        assert set(pr.json().keys()) == {"historical", "forecast"}
        assert len(pr.json()["historical"]) == 100
        assert len(pr.json()["forecast"]) == 24

        # 2. Monitoring summary & registry seeded (authenticated viewer)
        sm = client.get("/monitoring/summary", headers=h_view)
        assert sm.status_code == 200
        assert sm.json()["live_production_feed_connected"] is False
        assert sm.json()["active_champion"]["version_id"] == "v1.0.0-champion"

        # 3. Ingest forecasts & actuals via API -> evaluate -> drift -> alerts -> performance -> retraining recommendation
        fi = client.post(
            "/monitoring/forecasts/ingest",
            headers=h_op,
            json={
                "model_version": "v1.0.0-champion",
                "source_type": "real",
                "rows": [
                    {
                        "created_at": "2026-12-01T00:00:00+01:00",
                        "target_timestamp": f"2026-12-01T{h:02d}:00:00+01:00",
                        "bank_id": "BNK_01",
                        "channel": "MOBILE",
                        "horizon_hours": h,
                        "tx_count_pred": 500.0,
                    }
                    for h in range(1, 5)
                ],
            },
        )
        assert fi.status_code == 200 and fi.json()["inserted"] == 4

        ai = client.post(
            "/monitoring/actuals/ingest",
            headers=h_op,
            json={
                "is_synthetic": False,
                "rows": [
                    {
                        "target_timestamp": f"2026-12-01T{h:02d}:00:00+01:00",
                        "bank_id": "BNK_01",
                        "channel": "MOBILE",
                        "tx_count": 520.0,
                    }
                    for h in range(1, 5)
                ],
            },
        )
        assert ai.status_code == 200 and ai.json()["inserted"] == 4

        ev = client.post(
            "/monitoring/evaluate",
            headers=h_op,
            json={"model_version": "v1.0.0-champion", "data_scope": "real", "run_drift": True},
        )
        assert ev.status_code == 200
        assert ev.json()["evaluation"]["n_matched_rows"] == 4

        perf = client.get("/monitoring/performance?data_scope=real", headers=h_view)
        assert perf.status_code == 200 and perf.json()["count"] >= 1

        dr = client.get("/monitoring/drift?data_scope=real", headers=h_view)
        assert dr.status_code == 200 and dr.json()["count"] >= 1

        al = client.get("/monitoring/alerts", headers=h_view)
        assert al.status_code == 200

        rec = client.get("/monitoring/retraining/recommendation", headers=h_view)
        assert rec.status_code == 200 and "recommended" in rec.json()

        rr = client.post(
            "/monitoring/retraining/request",
            headers=h_op,
            json={"reason": "check gate", "min_new_valid_rows": 168},
        )
        assert rr.status_code == 200 and rr.json()["status"] == "blocked_insufficient_data"

        st = client.get(f"/monitoring/retraining/status/{rr.json()['request_id']}", headers=h_view)
        assert st.status_code == 200

        reg = client.get("/monitoring/registry", headers=h_view)
        assert reg.status_code == 200 and len(reg.json()["versions"]) >= 1
