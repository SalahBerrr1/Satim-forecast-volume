"""Phase 2.3 Promotion Gate Hardening Regression Tests (isolated tmp_path)."""

from __future__ import annotations

import sys
from pathlib import Path
from typing import Any, Dict

import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from src.model_registry import (
    ensure_champion_seeded,
    get_active_champion_pointer,
    get_champion,
    register_model_version,
    sha256_file,
)
from src.monitoring import MonitoringStore, resolve_monitoring_paths
from src.retraining import (
    RetrainingPolicy,
    approve_challenger,
    evaluate_promotion_gates,
    rollback_champion,
)


def _tmp_store(tmp_path: Path) -> MonitoringStore:
    paths = resolve_monitoring_paths(
        backend_dir=BACKEND_DIR,
        monitoring_dir=tmp_path / "monitoring",
        challengers_dir=tmp_path / "challengers",
        ingestion_dir=tmp_path / "ingestion",
    )
    return MonitoringStore(paths)


def _healthy_holdout(
    champ_wape: float = 11.2,
    chal_wape: float = 10.5,
    rows: int = 200,
    series: int = 5,
    max_share: float = 20.0,
    seg_delta: float = -0.5,
) -> Dict[str, Any]:
    return {
        "comparison_mode": "identical_post_cutoff_holdout",
        "evaluated_rows": rows,
        "distinct_bank_channels": series,
        "coverage_by_bank_channel": {f"BNK_0{i}|MOBILE": rows // max(series, 1) for i in range(1, series + 1)},
        "max_series_share_pct": max_share,
        "champion_metrics": {"tx_wape_pct": champ_wape},
        "challenger_metrics": {"tx_wape_pct": chal_wape},
        "seasonal_naive_metrics": {"tx_wape_pct": 14.85},
        "tx_wape_delta_pp": round(chal_wape - champ_wape, 4),
        "segment_wape_deltas_pp": {"MOBILE": seg_delta, "GAB": seg_delta},
    }


def _policy() -> RetrainingPolicy:
    return RetrainingPolicy(
        min_new_valid_rows=100,
        min_holdout_rows=120,
        min_holdout_bank_channel_coverage=5,
        max_holdout_single_series_share_pct=40.0,
        require_post_cutoff_holdout=True,
        max_wape_tradeoff_delta_pp=0.0,
        max_holdout_wape_tradeoff_delta_pp=0.0,
        max_segment_wape_regression_pp=1.0,
    )


def _register_from_eval(store: MonitoringStore, version_id: str, eval_res: Dict[str, Any], orig_bundle: Path) -> None:
    art_p = store.paths.challengers_dir / version_id / "model_bundle.joblib"
    art_p.parent.mkdir(parents=True, exist_ok=True)
    art_p.write_bytes(orig_bundle.read_bytes())
    status = "pending_approval" if eval_res["promotion_eligible"] else "rejected"
    register_model_version(
        store,
        version_id=version_id,
        data_cutoff="2026-11-10T00:00:00Z",
        config={"phase": "2.3"},
        model_family="LightGBM(test)",
        validation_metrics={
            "tx_wape_pct": 10.8,
            "promotion_gates": eval_res["gates"],
            "promotion_eligible": eval_res["promotion_eligible"],
        },
        segment_metrics={"by_channel": {"MOBILE": {"tx_wape_pct": 10.5}}},
        artifact_path=art_p,
        status=status,
    )


def test_1_cv_fails_holdout_passes_is_not_eligible() -> None:
    """Walk-forward CV failure MUST block promotion even when post-cutoff holdout improves."""
    res = evaluate_promotion_gates(
        policy=_policy(),
        leakage_checks={"passed": True},
        data_quality_passed=True,
        tests_passed=True,
        cv_challenger_metrics={"tx_wape_pct": 14.85},
        champion_metrics={"tx_wape_pct": 11.20},
        cv_challenger_segments={"by_channel": {"MOBILE": {"tx_wape_pct": 14.0}}},
        champion_segments={"by_channel": {"MOBILE": {"tx_wape_pct": 11.0}}},
        head_to_head_holdout=_healthy_holdout(champ_wape=31.0, chal_wape=26.7, rows=200, series=5, max_share=20.0),
        intervals_ok=True,
        interval_order_violations=0,
        uncertainty_oof={"empirical_coverage": 0.81},
    )
    assert res["gates"]["walk_forward_cv_passed"] is False
    assert res["gates"]["post_cutoff_holdout_passed"] is True
    assert res["gates"]["primary_metric_improved_or_within_policy"] is False
    assert res["promotion_eligible"] is False


def test_2_cv_passes_holdout_fails_is_not_eligible() -> None:
    """Post-cutoff holdout regression MUST block promotion even when CV improves."""
    res = evaluate_promotion_gates(
        policy=_policy(),
        leakage_checks={"passed": True},
        data_quality_passed=True,
        tests_passed=True,
        cv_challenger_metrics={"tx_wape_pct": 10.70},
        champion_metrics={"tx_wape_pct": 11.20},
        cv_challenger_segments={"by_channel": {"MOBILE": {"tx_wape_pct": 10.6}}},
        champion_segments={"by_channel": {"MOBILE": {"tx_wape_pct": 11.0}}},
        head_to_head_holdout=_healthy_holdout(champ_wape=11.0, chal_wape=12.4, rows=200, series=5, max_share=20.0),
        intervals_ok=True,
        interval_order_violations=0,
        uncertainty_oof={"empirical_coverage": 0.81},
    )
    assert res["gates"]["walk_forward_cv_passed"] is True
    assert res["gates"]["post_cutoff_holdout_sufficient"] is True
    assert res["gates"]["post_cutoff_holdout_passed"] is False
    assert res["gates"]["primary_metric_improved_or_within_policy"] is False
    assert res["promotion_eligible"] is False


def test_3_7_8_both_pass_human_approval_required_failed_blocked_and_rollback(tmp_path: Path) -> None:
    """When both CV + holdout + all mandatory gates pass, human approval is still required; failed blocked; rollback works."""
    store = _tmp_store(tmp_path)
    ensure_champion_seeded(store)
    orig_bundle = BACKEND_DIR / "artifacts" / "models" / "final_forecaster_bundle.joblib"
    orig_sha = sha256_file(orig_bundle)

    # 7. Register failed challenger (CV fails, holdout passes) -> champion unchanged & approval raises PermissionError
    res_fail = evaluate_promotion_gates(
        policy=_policy(),
        leakage_checks={"passed": True},
        data_quality_passed=True,
        tests_passed=True,
        cv_challenger_metrics={"tx_wape_pct": 13.5},
        champion_metrics={"tx_wape_pct": 11.20},
        cv_challenger_segments={"by_channel": {"MOBILE": {"tx_wape_pct": 13.2}}},
        champion_segments={"by_channel": {"MOBILE": {"tx_wape_pct": 11.0}}},
        head_to_head_holdout=_healthy_holdout(champ_wape=12.0, chal_wape=11.1, rows=200, series=5, max_share=20.0),
        intervals_ok=True,
        interval_order_violations=0,
        uncertainty_oof={"empirical_coverage": 0.81},
    )
    assert res_fail["promotion_eligible"] is False
    _register_from_eval(store, "v23_failed", res_fail, orig_bundle)
    assert get_champion(store)["version_id"] == "v1.0.0-champion"
    with pytest.raises(PermissionError):
        approve_challenger(store, "v23_failed", approved_by="carol:admin", reason="Attempt bypass")
    assert get_champion(store)["version_id"] == "v1.0.0-champion"

    # 3. Both pass -> eligible, YET champion MUST remain v1.0.0-champion until explicit human approval
    res_ok = evaluate_promotion_gates(
        policy=_policy(),
        leakage_checks={"passed": True},
        data_quality_passed=True,
        tests_passed=True,
        cv_challenger_metrics={"tx_wape_pct": 10.60},
        champion_metrics={"tx_wape_pct": 11.20},
        cv_challenger_segments={"by_channel": {"MOBILE": {"tx_wape_pct": 10.5}}},
        champion_segments={"by_channel": {"MOBILE": {"tx_wape_pct": 11.0}}},
        head_to_head_holdout=_healthy_holdout(champ_wape=11.5, chal_wape=10.8, rows=240, series=5, max_share=20.0),
        intervals_ok=True,
        interval_order_violations=0,
        uncertainty_oof={"empirical_coverage": 0.80},
    )
    assert res_ok["promotion_eligible"] is True
    assert all(res_ok["gates"].values())

    _register_from_eval(store, "v23_eligible", res_ok, orig_bundle)
    # Champion STILL unchanged before explicit human approval!
    assert get_champion(store)["version_id"] == "v1.0.0-champion"

    promo = approve_challenger(store, "v23_eligible", approved_by="carol:admin", reason="All mandatory gates verified")
    assert promo["promoted_version_id"] == "v23_eligible"
    assert get_champion(store)["version_id"] == "v23_eligible"
    assert get_active_champion_pointer(store)["champion_version_id"] == "v23_eligible"

    # 8. Rollback restores v1.0.0-champion cleanly and matches original SHA-256
    rb = rollback_champion(store, "v1.0.0-champion", actor="carol:admin", reason="Verification rollback")
    assert rb["restored_version_id"] == "v1.0.0-champion"
    assert get_champion(store)["version_id"] == "v1.0.0-champion"
    assert get_active_champion_pointer(store)["artifact_checksum_sha256"] == orig_sha


def test_4_insufficient_or_concentrated_holdout_is_not_eligible() -> None:
    """Holdout with too few rows, too few bank/channel pairs, high single-series skew, or None -> NOT eligible."""
    base_kwargs = dict(
        policy=_policy(),
        leakage_checks={"passed": True},
        data_quality_passed=True,
        tests_passed=True,
        cv_challenger_metrics={"tx_wape_pct": 10.5},
        champion_metrics={"tx_wape_pct": 11.2},
        cv_challenger_segments={"by_channel": {"MOBILE": {"tx_wape_pct": 10.5}}},
        champion_segments={"by_channel": {"MOBILE": {"tx_wape_pct": 11.0}}},
        intervals_ok=True,
        interval_order_violations=0,
        uncertainty_oof={"empirical_coverage": 0.80},
    )

    # 4a. Too few rows (60 < 120)
    r_rows = evaluate_promotion_gates(
        **base_kwargs,
        head_to_head_holdout=_healthy_holdout(rows=60, series=5, max_share=20.0),
    )
    assert r_rows["gates"]["post_cutoff_holdout_sufficient"] is False
    assert r_rows["promotion_eligible"] is False

    # 4b. Too few distinct bank/channel pairs (1 < 5), even with 200 rows
    r_cov = evaluate_promotion_gates(
        **base_kwargs,
        head_to_head_holdout=_healthy_holdout(rows=200, series=1, max_share=100.0),
    )
    assert r_cov["gates"]["post_cutoff_holdout_sufficient"] is False
    assert r_cov["promotion_eligible"] is False

    # 4c. Single series dominates > 40% share (e.g. 92% concentrated subset)
    r_skew = evaluate_promotion_gates(
        **base_kwargs,
        head_to_head_holdout=_healthy_holdout(rows=250, series=5, max_share=92.0),
    )
    assert r_skew["gates"]["post_cutoff_holdout_sufficient"] is False
    assert r_skew["promotion_eligible"] is False

    # 4d. Completely missing holdout
    r_none = evaluate_promotion_gates(**base_kwargs, head_to_head_holdout=None)
    assert r_none["gates"]["post_cutoff_holdout_present"] is False
    assert r_none["gates"]["post_cutoff_holdout_passed"] is False
    assert r_none["promotion_eligible"] is False


def test_5_missing_cv_results_is_not_eligible() -> None:
    """Missing, empty, or NaN CV metrics MUST result in NOT eligible."""
    for bad_cv in (None, {}, {"tx_mae": 10.0}, {"tx_wape_pct": float("nan")}):
        res = evaluate_promotion_gates(
            policy=_policy(),
            leakage_checks={"passed": True},
            data_quality_passed=True,
            tests_passed=True,
            cv_challenger_metrics=bad_cv,
            champion_metrics={"tx_wape_pct": 11.2},
            head_to_head_holdout=_healthy_holdout(rows=200, series=5, max_share=20.0),
            intervals_ok=True,
            interval_order_violations=0,
            uncertainty_oof={"empirical_coverage": 0.80},
        )
        assert res["gates"]["walk_forward_cv_present"] is False
        assert res["gates"]["walk_forward_cv_passed"] is False
        assert res["promotion_eligible"] is False


def test_6_leakage_data_quality_or_missing_uncertainty_fails_promotion(tmp_path: Path) -> None:
    """Leakage failure, critical DQ failure, missing uncertainty coverage, or empty registry gates MUST fail promotion."""
    base_kwargs = dict(
        policy=_policy(),
        tests_passed=True,
        cv_challenger_metrics={"tx_wape_pct": 10.4},
        champion_metrics={"tx_wape_pct": 11.2},
        cv_challenger_segments={"by_channel": {"MOBILE": {"tx_wape_pct": 10.4}}},
        champion_segments={"by_channel": {"MOBILE": {"tx_wape_pct": 11.0}}},
        head_to_head_holdout=_healthy_holdout(rows=200, series=5, max_share=20.0),
        intervals_ok=True,
        interval_order_violations=0,
    )

    # Leakage fails
    r_leak = evaluate_promotion_gates(
        **base_kwargs,
        leakage_checks={"passed": False},
        data_quality_passed=True,
        uncertainty_oof={"empirical_coverage": 0.80},
    )
    assert r_leak["gates"]["no_data_leakage"] is False
    assert r_leak["promotion_eligible"] is False

    # Data quality fails
    r_dq = evaluate_promotion_gates(
        **base_kwargs,
        leakage_checks={"passed": True},
        data_quality_passed=False,
        uncertainty_oof={"empirical_coverage": 0.80},
    )
    assert r_dq["gates"]["data_quality_passed"] is False
    assert r_dq["promotion_eligible"] is False

    # Missing OOF empirical coverage fails closed
    r_unc = evaluate_promotion_gates(
        **base_kwargs,
        leakage_checks={"passed": True},
        data_quality_passed=True,
        uncertainty_oof={},
    )
    assert r_unc["gates"]["uncertainty_valid"] is False
    assert r_unc["promotion_eligible"] is False

    # Missing gates dict in registry MUST raise PermissionError on approve_challenger
    store = _tmp_store(tmp_path)
    ensure_champion_seeded(store)
    orig_bundle = BACKEND_DIR / "artifacts" / "models" / "final_forecaster_bundle.joblib"
    art_p = store.paths.challengers_dir / "v_empty_gates" / "model_bundle.joblib"
    art_p.parent.mkdir(parents=True, exist_ok=True)
    art_p.write_bytes(orig_bundle.read_bytes())
    register_model_version(
        store,
        version_id="v_empty_gates",
        data_cutoff="2026-11-10T00:00:00Z",
        config={},
        model_family="LightGBM(test)",
        validation_metrics={"promotion_gates": {}, "promotion_eligible": True},
        segment_metrics={},
        artifact_path=art_p,
        status="pending_approval",
    )
    with pytest.raises(PermissionError, match="missing_promotion_gates"):
        approve_challenger(store, "v_empty_gates", approved_by="carol:admin", reason="Missing gates bypass")
