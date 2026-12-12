"""Phase 2.2 Security, Integrity, Atomicity & Remediation Verification Suite.

Covers all 16 required security and regression scenarios from Phase 2.2 Section 9:
1. Unauthorized monitoring mutation (401 fail-closed & tokens never logged)
2. Insufficient role permissions (403 viewer/operator/admin RBAC + body identity spoofing ignored)
3. CSV path traversal & arbitrary host path rejection
4. Symbolic-link escape rejection
5. Mixed-timezone CSV parsing (+01:00, Z, naive, invalid rows explicit, duplicates collapsed)
6. Invalid bank_id / channel DTO validation (422)
7. Negative and infinite / NaN transaction values rejected (422)
8. Duplicate actual ingestion skipped idempotently
9. New real compatible actuals included in retraining dataset & advance data_cutoff
10. Retraining blocked cleanly when post-cutoff actuals are insufficient OR schema-incompatible
11. Identical champion/challenger validation & post-cutoff holdout windows
12. Concurrent promotion requests (WAL + BEGIN IMMEDIATE + single-champion DB invariant)
13. Interrupted promotion recovery (reconcile_registry_and_pointer)
14. Invalid artifact checksum rejection BEFORE joblib.load
15. Forecast auto-capture (idempotent, non-blocking, skips mock mode) & active champion resolution
16. Existing /predict backward compatibility & CORS preserved
"""

from __future__ import annotations

import json
import logging
import os
import sqlite3
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.main import ForecastService, ServicePaths, create_app
from app.security import AuthenticatedPrincipal, SecurityConfig, resolve_confined_csv_path
from src.config import ProjectPaths, load_config
from src.model_registry import (
    ensure_champion_seeded,
    get_active_champion_pointer,
    get_champion,
    promote_to_champion,
    register_model_version,
    verify_and_load_registered_bundle,
)
from src.model_registry.registry import _atomic_write_pointer, reconcile_registry_and_pointer
from src.monitoring import (
    CsvActualsAdapter,
    MonitoringStore,
    ingest_actuals_dataframe,
    resolve_monitoring_paths,
)
from src.preprocessing import load_raw_datasets
from src.retraining import (
    RetrainingPolicy,
    build_merged_retraining_frame,
    count_new_real_valid_rows,
    create_retraining_request,
    inspect_compatible_retraining_actuals,
    run_isolated_challenger_pipeline,
)


def _svc_paths() -> ServicePaths:
    return ServicePaths(
        base_dir=BACKEND_DIR,
        bundle_path=BACKEND_DIR / "artifacts" / "models" / "final_forecaster_bundle.joblib",
        submission_path=BACKEND_DIR / "artifacts" / "outputs" / "submission_nov_2026.csv",
        data_raw_dir=BACKEND_DIR / "data" / "raw",
        config_path=BACKEND_DIR / "configs" / "default_config.yaml",
    )


def _sec_cfg(tmp_path: Path) -> SecurityConfig:
    allow_dir = tmp_path / "ingestion"
    allow_dir.mkdir(parents=True, exist_ok=True)
    return SecurityConfig(
        tokens={
            "secret_viewer_tok_123": AuthenticatedPrincipal(subject="alice_viewer", role="viewer"),
            "secret_operator_tok_456": AuthenticatedPrincipal(subject="bob_operator", role="operator"),
            "secret_admin_tok_789": AuthenticatedPrincipal(subject="carol_admin", role="admin"),
        },
        allowlisted_ingestion_dir=allow_dir,
    )


def _isolated_store(tmp_path: Path) -> MonitoringStore:
    paths = resolve_monitoring_paths(
        backend_dir=BACKEND_DIR,
        monitoring_dir=tmp_path / "monitoring",
        challengers_dir=tmp_path / "challengers",
        ingestion_dir=tmp_path / "ingestion",
    )
    return MonitoringStore(paths)


# ---------------------------------------------------------------------------
# 1 & 2. Authentication, RBAC, fail-closed, token log safety, body-spoof immunity
# ---------------------------------------------------------------------------


def test_1_2_authn_rbac_fail_closed_and_token_not_logged(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    store = _isolated_store(tmp_path)
    ensure_champion_seeded(store)
    sec_cfg = _sec_cfg(tmp_path)
    svc = ForecastService(paths=_svc_paths())

    # First verify fail-closed when NO tokens are configured
    empty_sec = SecurityConfig(tokens={}, allowlisted_ingestion_dir=tmp_path / "ingestion")
    app_unconfigured = create_app(
        service=svc, monitoring_store=store, security_config=empty_sec, auto_capture_forecasts=False
    )
    with TestClient(app_unconfigured) as client_unconf:
        assert client_unconf.get("/monitoring/summary").status_code == 401
        assert (
            client_unconf.post(
                "/monitoring/registry/rollback",
                json={"target_version_id": "v1.0.0-champion", "reason": "unauth"},
            ).status_code
            == 401
        )

    # Configured RBAC app
    app = create_app(
        service=svc, monitoring_store=store, security_config=sec_cfg, auto_capture_forecasts=False
    )
    h_viewer = {"Authorization": "Bearer secret_viewer_tok_123"}
    h_op = {"Authorization": "Bearer secret_operator_tok_456"}
    h_admin = {"Authorization": "Bearer secret_admin_tok_789"}

    with caplog.at_level(logging.DEBUG):
        with TestClient(app) as client:
            # 1. Missing or bad credentials -> 401 across read & write endpoints
            assert client.get("/monitoring/summary").status_code == 401
            assert (
                client.get("/monitoring/summary", headers={"Authorization": "Bearer wrong_tok"}).status_code
                == 401
            )
            assert (
                client.post(
                    "/monitoring/registry/rollback",
                    json={"target_version_id": "v1.0.0-champion", "reason": "no auth"},
                ).status_code
                == 401
            )
            assert (
                client.post(
                    "/monitoring/actuals/ingest",
                    json={"is_synthetic": False, "rows": []},
                ).status_code
                == 401
            )

            # 2. Insufficient role permissions -> 403
            # Viewer can GET summary, CANNOT POST actuals, retraining, or admin endpoints
            assert client.get("/monitoring/summary", headers=h_viewer).status_code == 200
            assert (
                client.post(
                    "/monitoring/actuals/ingest",
                    headers=h_viewer,
                    json={"is_synthetic": False, "rows": []},
                ).status_code
                == 403
            )
            assert (
                client.post(
                    "/monitoring/retraining/request",
                    headers=h_viewer,
                    json={"reason": "viewer attempt"},
                ).status_code
                == 403
            )
            assert (
                client.post(
                    "/monitoring/registry/rollback",
                    headers=h_viewer,
                    json={"target_version_id": "v1.0.0-champion", "reason": "viewer rollback"},
                ).status_code
                == 403
            )

            # Operator can ingest & request retraining, CANNOT approve/reject/rollback
            assert (
                client.post(
                    "/monitoring/retraining/request",
                    headers=h_op,
                    json={"reason": "op gate check"},
                ).status_code
                == 200
            )
            assert (
                client.post(
                    "/monitoring/registry/v1.0.0-champion/approve",
                    headers=h_op,
                    json={"reason": "op approve attempt"},
                ).status_code
                == 403
            )
            assert (
                client.post(
                    "/monitoring/registry/rollback",
                    headers=h_op,
                    json={"target_version_id": "v1.0.0-champion", "reason": "op rollback attempt"},
                ).status_code
                == 403
            )

            # Admin CAN rollback, and audit identity MUST come from verified token (ignoring any body actor/approved_by)
            rb = client.post(
                "/monitoring/registry/rollback",
                headers=h_admin,
                json={
                    "target_version_id": "v1.0.0-champion",
                    "reason": "verified admin rollback",
                    "actor": "spoofed_super_admin",
                },
            )
            assert rb.status_code == 200
            assert rb.json()["restored_version_id"] == "v1.0.0-champion"

    audit = store.list_audit_trail(limit=5)
    assert any(a["actor"] == "carol_admin:admin" for a in audit)
    assert not any("spoofed_super_admin" in a["actor"] for a in audit)

    # Confirm raw tokens NEVER appear in any captured logs or audit trail
    all_logs = caplog.text + json.dumps(audit)
    for tok in sec_cfg.tokens:
        assert tok not in all_logs


# ---------------------------------------------------------------------------
# 3 & 4. CSV Path Confinement & Symlink Escape Rejection
# ---------------------------------------------------------------------------


def test_3_4_csv_path_traversal_outside_path_and_symlink_escape(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    store = _isolated_store(tmp_path)
    sec_cfg = _sec_cfg(tmp_path)
    allow_dir = sec_cfg.allowlisted_ingestion_dir
    assert allow_dir is not None

    outside_csv = tmp_path / "secret_outside.csv"
    outside_csv.write_text("timestamp_hour,bank_id,channel,tx_count\n2026-12-01T00:00:00Z,BNK_01,MOBILE,100\n", encoding="utf-8")

    svc = ForecastService(paths=_svc_paths())
    app = create_app(
        service=svc, monitoring_store=store, security_config=sec_cfg, auto_capture_forecasts=False
    )
    h_op = {"Authorization": "Bearer secret_operator_tok_456"}

    with TestClient(app) as client:
        # Path traversal attempt (..) -> 403
        r_trav = client.post(
            "/monitoring/actuals/ingest",
            headers=h_op,
            json={"csv_path": "../secret_outside.csv", "is_synthetic": False},
        )
        assert r_trav.status_code == 403

        # Absolute host path outside ingestion_dir -> 403
        r_abs = client.post(
            "/monitoring/actuals/ingest",
            headers=h_op,
            json={"csv_path": str(outside_csv), "is_synthetic": False},
        )
        assert r_abs.status_code == 403

        # Non-.csv extension inside allowlisted dir -> 400
        bad_ext = allow_dir / "notes.txt"
        bad_ext.write_text("hello", encoding="utf-8")
        r_ext = client.post(
            "/monitoring/actuals/ingest",
            headers=h_op,
            json={"csv_path": "notes.txt", "is_synthetic": False},
        )
        assert r_ext.status_code == 400

        # Symbolic-link escape check: try native OS symlink first; if unprivileged Windows blocks os.symlink, test resolver guard directly
        link_path = allow_dir / "symlink_escape.csv"
        symlink_created = False
        try:
            os.symlink(outside_csv, link_path)
            symlink_created = True
        except OSError:
            symlink_created = False

        if symlink_created:
            r_sym = client.post(
                "/monitoring/actuals/ingest",
                headers=h_op,
                json={"csv_path": "symlink_escape.csv", "is_synthetic": False},
            )
            assert r_sym.status_code == 403
        else:
            # Verify resolver rejects any symlink inside allowlisted dir even on unprivileged Windows hosts
            real_csv = allow_dir / "alias.csv"
            real_csv.write_text("a,b\n1,2\n", encoding="utf-8")
            monkeypatch.setattr(Path, "is_symlink", lambda self: self.name == "alias.csv")
            with pytest.raises(Exception) as exc_info:
                resolve_confined_csv_path("alias.csv", allow_dir)
            assert getattr(exc_info.value, "status_code", None) == 403


# ---------------------------------------------------------------------------
# 5, 6, 7, 8. Mixed-TZ CSV Parsing, Strict DTO Validation, Duplicate Idempotency
# ---------------------------------------------------------------------------


def test_5_mixed_timezone_csv_parsing_explicit_rejections_and_dedup(tmp_path: Path) -> None:
    store = _isolated_store(tmp_path)
    sec_cfg = _sec_cfg(tmp_path)
    allow_dir = sec_cfg.allowlisted_ingestion_dir
    assert allow_dir is not None

    # CSV mixing naive, +01:00, Z, and duplicate row -> ALL 3 unique valid timestamps must survive normalized to UTC
    valid_mixed = allow_dir / "mixed_valid.csv"
    pd.DataFrame(
        [
            {"timestamp_hour": "2026-12-05T01:00:00", "bank_id": "BNK_01", "channel": "MOBILE", "tx_count": 500.0},
            {"timestamp_hour": "2026-12-05T03:00:00+01:00", "bank_id": "BNK_01", "channel": "MOBILE", "tx_count": 510.0},
            {"timestamp_hour": "2026-12-05T04:00:00Z", "bank_id": "BNK_01", "channel": "MOBILE", "tx_count": 520.0},
            # Duplicate of 01:00 naive vs 00:00Z! Same UTC instant -> deduplicated to last
            {"timestamp_hour": "2026-12-05T00:00:00Z", "bank_id": "BNK_01", "channel": "MOBILE", "tx_count": 505.0},
        ]
    ).to_csv(valid_mixed, index=False)

    df_loaded, rep = CsvActualsAdapter(valid_mixed, source_label="mixed_test").load_actuals_with_report()
    assert rep["rejected_rows"] == 0
    assert rep["duplicate_rows_collapsed"] == 1
    assert len(df_loaded) == 3
    assert [ts.strftime("%Y-%m-%dT%H:%M:%SZ") for ts in sorted(df_loaded["target_timestamp"].tolist())] == [
        "2026-12-05T00:00:00Z",
        "2026-12-05T02:00:00Z",
        "2026-12-05T04:00:00Z",
    ]
    assert set(df_loaded["original_timestamp"].tolist()) >= {"2026-12-05T03:00:00+01:00", "2026-12-05T04:00:00Z"}

    # CSV with genuinely malformed timestamp -> explicitly rejected via API (HTTP 400) rather than silently dropped
    invalid_csv = allow_dir / "mixed_invalid.csv"
    pd.DataFrame(
        [
            {"timestamp_hour": "2026-12-05T01:00:00Z", "bank_id": "BNK_01", "channel": "MOBILE", "tx_count": 500.0},
            {"timestamp_hour": "not-a-timestamp", "bank_id": "BNK_01", "channel": "MOBILE", "tx_count": 510.0},
        ]
    ).to_csv(invalid_csv, index=False)

    svc = ForecastService(paths=_svc_paths())
    app = create_app(
        service=svc, monitoring_store=store, security_config=sec_cfg, auto_capture_forecasts=False
    )
    h_op = {"Authorization": "Bearer secret_operator_tok_456"}
    with TestClient(app) as client:
        r_bad = client.post(
            "/monitoring/actuals/ingest",
            headers=h_op,
            json={"csv_path": "mixed_invalid.csv", "is_synthetic": False},
        )
        assert r_bad.status_code == 400
        assert r_bad.json()["detail"]["csv_load_report"]["rejected_rows"] == 1

        # Valid confined relative filename works cleanly
        r_ok = client.post(
            "/monitoring/actuals/ingest",
            headers=h_op,
            json={"csv_path": "mixed_valid.csv", "is_synthetic": False},
        )
        assert r_ok.status_code == 200
        assert r_ok.json()["inserted"] == 3

        # 8. Re-ingesting exact same rows skips all as idempotent duplicates
        r_dup = client.post(
            "/monitoring/actuals/ingest",
            headers=h_op,
            json={"csv_path": "mixed_valid.csv", "is_synthetic": False},
        )
        assert r_dup.status_code == 200
        assert r_dup.json()["inserted"] == 0
        assert r_dup.json()["skipped_duplicate"] == 3


def test_6_7_strict_dto_validation_rejects_bad_bank_channel_negative_nan_inf(tmp_path: Path) -> None:
    store = _isolated_store(tmp_path)
    sec_cfg = _sec_cfg(tmp_path)
    svc = ForecastService(paths=_svc_paths())
    app = create_app(
        service=svc, monitoring_store=store, security_config=sec_cfg, auto_capture_forecasts=False
    )
    h_op = {"Authorization": "Bearer secret_operator_tok_456"}

    with TestClient(app) as client:
        # Invalid bank_id -> 422
        assert (
            client.post(
                "/monitoring/actuals/ingest",
                headers=h_op,
                json={
                    "is_synthetic": False,
                    "rows": [{"target_timestamp": "2026-12-01T00:00:00Z", "bank_id": "FAKE_BNK", "channel": "MOBILE", "tx_count": 10}],
                },
            ).status_code
            == 422
        )
        # Invalid channel -> 422
        assert (
            client.post(
                "/monitoring/actuals/ingest",
                headers=h_op,
                json={
                    "is_synthetic": False,
                    "rows": [{"target_timestamp": "2026-12-01T00:00:00Z", "bank_id": "BNK_01", "channel": "CRYPTO", "tx_count": 10}],
                },
            ).status_code
            == 422
        )
        # Negative tx_count -> 422
        assert (
            client.post(
                "/monitoring/actuals/ingest",
                headers=h_op,
                json={
                    "is_synthetic": False,
                    "rows": [{"target_timestamp": "2026-12-01T00:00:00Z", "bank_id": "BNK_01", "channel": "MOBILE", "tx_count": -1.0}],
                },
            ).status_code
            == 422
        )
        # available_at earlier than target_timestamp -> 422
        assert (
            client.post(
                "/monitoring/actuals/ingest",
                headers=h_op,
                json={
                    "is_synthetic": False,
                    "rows": [
                        {
                            "target_timestamp": "2026-12-01T10:00:00Z",
                            "bank_id": "BNK_01",
                            "channel": "MOBILE",
                            "tx_count": 10.0,
                            "available_at": "2026-12-01T09:00:00Z",
                        }
                    ],
                },
            ).status_code
            == 422
        )
        # Missing observation (None) + zero observation (0.0) are BOTH valid and preserved distinctly
        r_valid = client.post(
            "/monitoring/actuals/ingest",
            headers=h_op,
            json={
                "is_synthetic": False,
                "rows": [
                    {"target_timestamp": "2026-12-01T10:00:00Z", "bank_id": "BNK_01", "channel": "MOBILE", "tx_count": 0.0},
                    {"target_timestamp": "2026-12-01T11:00:00Z", "bank_id": "BNK_01", "channel": "MOBILE", "tx_count": None, "is_missing": True},
                ],
            },
        )
        assert r_valid.status_code == 200 and r_valid.json()["inserted"] == 2 and r_valid.json()["missing_telemetry"] == 1

    # Also test NaN / Inf rejection via ingest_actuals_dataframe strict=True (Python floats bypassing JSON)
    with pytest.raises(ValueError):
        ingest_actuals_dataframe(
            store,
            pd.DataFrame([{"target_timestamp": "2026-12-01T12:00:00Z", "bank_id": "BNK_01", "channel": "MOBILE", "tx_count": float("inf")}]),
            is_synthetic=False,
            strict=True,
        )


# ---------------------------------------------------------------------------
# 9, 10, 11. Retraining Data Contract, Block on Insufficient/Incompatible, Fair Holdout Window
# ---------------------------------------------------------------------------


def test_9_10_11_retraining_data_contract_merge_and_fair_holdout_comparison(tmp_path: Path) -> None:
    store = _isolated_store(tmp_path)
    champ = ensure_champion_seeded(store)
    assert champ is not None
    cutoff = champ["data_cutoff"]

    # 10a. Insufficient / empty real post-cutoff data -> blocked
    req_empty = create_retraining_request(
        store, triggered_by="ci:operator", reason="empty check", policy=RetrainingPolicy(min_new_valid_rows=20)
    )
    assert req_empty["status"] == "blocked_insufficient_data"

    # 10b. Incompatible tx_count-only rows (missing approved_count, declined_count, amount_dzd) -> MUST stay blocked without fabrication!
    tx_only = pd.DataFrame(
        [
            {"target_timestamp": f"2026-11-01T{h:02d}:00:00+01:00", "bank_id": "BNK_01", "channel": "MOBILE", "tx_count": 400.0}
            for h in range(24)
        ]
    )
    ingest_actuals_dataframe(store, tx_only, is_synthetic=False)
    compat_incompat = inspect_compatible_retraining_actuals(store, after_cutoff=cutoff)
    assert count_new_real_valid_rows(store, after_cutoff=cutoff) == 0
    assert compat_incompat["n_incompatible_new_rows"] == 24
    req_incompat = create_retraining_request(
        store, triggered_by="ci:operator", reason="incompat check", policy=RetrainingPolicy(min_new_valid_rows=20)
    )
    assert req_incompat["status"] == "blocked_insufficient_data"

    # 9. Ingest 50 compatible post-cutoff rows (Nov 02..Nov 04, all 4 targets present) -> merged into training frame & advances cutoff!
    compat_rows = []
    for h in range(50):
        ts = (pd.Timestamp("2026-11-02T00:00:00Z") + pd.Timedelta(hours=h)).strftime("%Y-%m-%dT%H:%M:%SZ")
        compat_rows.append(
            {
                "target_timestamp": ts,
                "bank_id": "BNK_01",
                "channel": "MOBILE",
                "tx_count": 500.0 + (h % 10) * 5.0,
                "approved_count": 470.0 + (h % 10) * 5.0,
                "declined_count": 30.0,
                "amount_dzd": 480000.0,
            }
        )
    ingest_actuals_dataframe(store, pd.DataFrame(compat_rows), is_synthetic=False)
    compat_info = inspect_compatible_retraining_actuals(store, after_cutoff=cutoff)
    assert compat_info["n_compatible_new_rows"] == 50

    cfg = load_config(BACKEND_DIR / "configs" / "default_config.yaml", project_root=BACKEND_DIR)
    raw = load_raw_datasets(
        ProjectPaths(
            project_root=BACKEND_DIR,
            data_raw_dir=BACKEND_DIR / "data" / "raw",
            artifacts_dir=BACKEND_DIR / "artifacts",
            models_dir=BACKEND_DIR / "artifacts" / "models",
            reports_dir=BACKEND_DIR / "reports",
            outputs_dir=BACKEND_DIR / "artifacts" / "outputs",
        )
    )
    merged_clean, merge_meta = build_merged_retraining_frame(store, raw=raw, cfg=cfg, champion_cutoff=cutoff)
    assert merge_meta["merged_new_compatible_rows"] == 50
    assert merge_meta["actual_training_data_cutoff"] == "2026-11-04T02:00:00+01:00"
    assert len(merged_clean) == merge_meta["base_clean_rows"] + 50

    # 11. Run challenger pipeline (isolated in tmp_path, fast models_override) -> verifies BOTH identical walk-forward AND identical unseen post-cutoff holdout window
    req_ok = create_retraining_request(
        store, triggered_by="ci:operator", reason="compatible merge", policy=RetrainingPolicy(min_new_valid_rows=25)
    )
    assert req_ok["data_sufficient"] is True

    rep = run_isolated_challenger_pipeline(
        store,
        request_id=req_ok["request_id"],
        challenger_version_id="v_phase22_compat_test",
        models_override=["seasonal_naive", "ridge"],
        n_folds_override=2,
        policy=RetrainingPolicy(min_new_valid_rows=25, max_wape_tradeoff_delta_pp=0.0),
    )
    assert rep["data_provenance"]["merged_new_compatible_rows"] == 50
    assert rep["data_cutoff"] == "2026-11-04T02:00:00+01:00"
    holdout = rep.get("head_to_head_post_cutoff")
    assert holdout is not None
    assert holdout["comparison_mode"] == "identical_post_cutoff_holdout"
    assert holdout["evaluated_rows"] == 50
    assert holdout["champion_metrics"]["tx_wape_pct"] is not None
    assert holdout["challenger_metrics"]["tx_wape_pct"] is not None


# ---------------------------------------------------------------------------
# 12, 13, 14. SQLite Concurrency, Interrupted Promotion Recovery, Checksum Enforcement
# ---------------------------------------------------------------------------


def _register_test_challenger(store: MonitoringStore, version_id: str, art_path: Path) -> None:
    orig_bundle = BACKEND_DIR / "artifacts" / "models" / "final_forecaster_bundle.joblib"
    art_path.parent.mkdir(parents=True, exist_ok=True)
    art_path.write_bytes(orig_bundle.read_bytes())
    register_model_version(
        store,
        version_id=version_id,
        data_cutoff="2026-11-05T00:00:00Z",
        config={"test": True},
        model_family="LightGBM(test)",
        validation_metrics={
            "tx_wape_pct": 10.5,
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
        artifact_path=art_path,
        status="pending_approval",
    )


def test_12_concurrent_promotions_enforces_single_champion_db_invariant(tmp_path: Path) -> None:
    store = _isolated_store(tmp_path)
    ensure_champion_seeded(store)
    assert store.get_journal_mode() == "wal"

    _register_test_challenger(store, "v_conc_a", store.paths.challengers_dir / "v_conc_a" / "b.joblib")
    _register_test_challenger(store, "v_conc_b", store.paths.challengers_dir / "v_conc_b" / "b.joblib")

    def _try_promote(vid: str) -> str:
        promote_to_champion(store, vid, approved_by="ci:admin", reason="concurrent race")
        return vid

    with ThreadPoolExecutor(max_workers=2) as pool:
        futs = [pool.submit(_try_promote, "v_conc_a"), pool.submit(_try_promote, "v_conc_b")]
        results = [f.result() for f in futs]
    assert set(results) == {"v_conc_a", "v_conc_b"}

    # Database MUST contain strictly 1 champion row + pointer MUST match it
    with store.connect() as conn:
        champs = conn.execute("SELECT version_id FROM model_registry WHERE status = 'champion'").fetchall()
        assert len(champs) == 1
        # Even manual raw SQL insertion of a second champion MUST fail via partial unique index
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                """
                INSERT INTO model_registry (
                    version_id, created_at, data_cutoff, config_json, model_family,
                    validation_metrics_json, segment_metrics_json, artifact_path, artifact_checksum_sha256, status
                ) VALUES ('v_illegal_2nd', '2026-12-01T00:00:00Z', '2026-10-31T22:00:00Z', '{}', 'X', '{}', '{}', 'x', 'abc', 'champion')
                """
            )

    champ_row = get_champion(store)
    ptr = get_active_champion_pointer(store)
    assert champ_row is not None and ptr is not None
    assert ptr["champion_version_id"] == champ_row["version_id"]


def test_13_interrupted_promotion_recovery_reconciles_pointer(tmp_path: Path) -> None:
    store = _isolated_store(tmp_path)
    ensure_champion_seeded(store)
    _register_test_challenger(store, "v_rec_1", store.paths.challengers_dir / "v_rec_1" / "b.joblib")

    # Simulate an interrupted promotion crash where active_champion.json still points to a stale/nonexistent version
    _atomic_write_pointer(
        store,
        "v_rec_1",
        store.paths.challengers_dir / "v_rec_1" / "b.joblib",
        "stale_hash",
    )
    assert get_active_champion_pointer(store)["champion_version_id"] == "v_rec_1"
    assert get_champion(store)["version_id"] == "v1.0.0-champion"

    rec = reconcile_registry_and_pointer(store, actor="recovery_test")
    assert rec["reconciled"] is True
    assert rec["champion_version_id"] == "v1.0.0-champion"
    assert get_active_champion_pointer(store)["champion_version_id"] == "v1.0.0-champion"
    assert any(a["action_type"] == "pointer_reconciled" for a in store.list_audit_trail(limit=5))


def test_14_invalid_artifact_checksum_rejected_before_joblib_load(tmp_path: Path) -> None:
    store = _isolated_store(tmp_path)
    ensure_champion_seeded(store)

    tampered_art = store.paths.challengers_dir / "v_tampered" / "bad_bundle.joblib"
    _register_test_challenger(store, "v_tampered", tampered_art)

    # Tamper with artifact bytes AFTER registration
    tampered_art.write_bytes(b"corrupted-or-malicious-payload")

    with pytest.raises(RuntimeError, match="checksum mismatch"):
        verify_and_load_registered_bundle(store, "v_tampered")

    # Promotion of tampered artifact must ALSO refuse!
    with pytest.raises(RuntimeError, match="checksum mismatch"):
        promote_to_champion(store, "v_tampered", approved_by="ci:admin", reason="should fail")

    # Active champion MUST remain unaffected
    assert get_champion(store)["version_id"] == "v1.0.0-champion"

    # Verify ForecastService refuses tampered active champion pointer/registry checksum too
    with store.connect_immediate() as conn:
        conn.execute("UPDATE model_registry SET artifact_checksum_sha256 = 'deadbeef' WHERE version_id = 'v1.0.0-champion'")
    svc = ForecastService(paths=_svc_paths())
    with pytest.raises(RuntimeError, match="checksum mismatch"):
        svc._resolve_verified_bundle_path(store)


# ---------------------------------------------------------------------------
# 15 & 16. Auto-capture from /predict (real only, idempotent, non-blocking) & Backward Compatibility
# ---------------------------------------------------------------------------


def test_15_16_forecast_autocapture_nonblocking_skips_mock_and_predict_compat(tmp_path: Path) -> None:
    # 15a. Real mode captures 24 rows idempotently with model version
    store_real = _isolated_store(tmp_path / "real_case")
    ensure_champion_seeded(store_real)
    svc_real = ForecastService(paths=_svc_paths())

    app_real = create_app(service=svc_real, monitoring_store=store_real, auto_capture_forecasts=True)
    with TestClient(app_real) as client:
        assert svc_real.active_champion_version_id == "v1.0.0-champion"
        r1 = client.get("/predict?bank_id=BNK_02&channel=GAB", headers={"Origin": "http://localhost:3000"})
        r2 = client.get("/predict?bank_id=BNK_02&channel=GAB")
        assert r1.status_code == 200 and r2.status_code == 200
        assert r1.headers.get("x-forecast-mode") == "real"
        assert r1.headers.get("access-control-allow-origin") == "http://localhost:3000"
        body = r1.json()
        assert set(body.keys()) == {"historical", "forecast"}
        assert len(body["historical"]) == 100
        assert len(body["forecast"]) == 24
        assert r1.json() == r2.json()

    with store_real.connect() as conn:
        rows = conn.execute(
            "SELECT bank_id, channel, horizon_hours, model_version, source_type FROM forecast_records WHERE bank_id='BNK_02' AND channel='GAB' ORDER BY horizon_hours"
        ).fetchall()
        assert len(rows) == 24  # Idempotent: 2nd identical /predict did not duplicate rows!
        assert all(r["model_version"] == "v1.0.0-champion" and r["source_type"] == "real" for r in rows)

    # 15b. Storage error during auto-capture MUST NOT fail `/predict` response (non-blocking)
    app_broken_store = create_app(
        service=svc_real, monitoring_store=store_real, auto_capture_forecasts=True
    )
    orig_conn = store_real.connect_immediate

    def _boom(*_a, **_kw):
        raise sqlite3.OperationalError("simulated disk lock")

    store_real.connect_immediate = _boom  # type: ignore[method-assign]
    with TestClient(app_broken_store) as client_b:
        r_ok_despite_db = client_b.get("/predict?bank_id=BNK_01&channel=MOBILE")
        assert r_ok_despite_db.status_code == 200
        assert len(r_ok_despite_db.json()["forecast"]) == 24
    store_real.connect_immediate = orig_conn  # type: ignore[method-assign]

    # 15c. Mock fallback mode MUST NOT capture synthetic forecasts into real forecast_records
    store_mock = _isolated_store(tmp_path / "mock_case")
    ensure_champion_seeded(store_mock)
    missing_paths = ServicePaths(
        base_dir=tmp_path,
        bundle_path=tmp_path / "missing.joblib",
        submission_path=tmp_path / "missing.csv",
        data_raw_dir=tmp_path / "missing_raw",
        config_path=tmp_path / "missing.yaml",
    )
    svc_mock = ForecastService(paths=missing_paths)
    assert svc_mock.mode == "mock"
    app_mock = create_app(service=svc_mock, monitoring_store=store_mock, auto_capture_forecasts=True)
    with TestClient(app_mock) as client_m:
        r_mock = client_m.get("/predict?bank_id=BNK_01&channel=MOBILE")
        assert r_mock.status_code == 200
        assert r_mock.headers.get("x-forecast-mode") == "mock"

    with store_mock.connect() as conn:
        assert conn.execute("SELECT COUNT(*) FROM forecast_records").fetchone()[0] == 0
