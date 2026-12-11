"""End-to-end orchestration pipeline CLI and Python API."""

from __future__ import annotations

import argparse
import json
from typing import Any, Dict, Optional

from .config import build_paths, load_config, set_global_seed
from .data_audit import run_data_audit
from .evaluation import run_leakage_checks, run_walk_forward_backtest
from .preprocessing import load_raw_datasets, preprocess_transactions
from .submission import generate_november_2026_submission


def run_full_pipeline(
    mode: str = "all",
    project_root: Optional[str] = None,
    data_dir: Optional[str] = None,
    config_path: Optional[str] = None,
) -> Dict[str, Any]:
    """Run requested pipeline stages (`audit`, `backtest`, `predict`, or `all`).

    Note: `predict` requires walk-forward OOF residuals for leak-free conformal calibration,
    so `predict` runs the walk-forward backtest automatically before final training.
    """
    cfg = load_config(config_path=config_path, project_root=project_root)
    seed = int(cfg.get("project", {}).get("random_seed", 42))
    set_global_seed(seed)
    paths = build_paths(project_root=project_root, data_dir=data_dir)
    paths.ensure_output_dirs()

    results: Dict[str, Any] = {"paths": str(paths.data_raw_dir), "mode": mode}

    if mode in ("audit", "all"):
        audit_report = run_data_audit(paths=paths, save_report=True)
        results["audit"] = audit_report
        if mode == "audit":
            return results

    raw = load_raw_datasets(paths)
    clean_train, prep_stats = preprocess_transactions(raw, cfg)
    results["preprocessing"] = prep_stats

    leakage = run_leakage_checks(clean_train, raw, cfg)
    results["leakage_checks"] = leakage
    if not leakage["passed"]:
        raise RuntimeError(f"Leakage checks failed: {leakage}")

    backtest_res = run_walk_forward_backtest(clean_train, raw, cfg, paths=paths, save_reports=True)
    results["backtest"] = backtest_res["summary"]
    if mode == "backtest":
        return results

    if mode in ("predict", "all"):
        weights = backtest_res["summary"]["ensemble_weights"]
        oof_y = backtest_res["oof_y_df"]
        best_name = backtest_res["summary"]["best_model"]
        oof_p = backtest_res["oof_preds"][best_name]
        sub_res = generate_november_2026_submission(
            clean_train=clean_train,
            raw=raw,
            cfg=cfg,
            paths=paths,
            ensemble_weights=weights,
            oof_y_df=oof_y,
            oof_best_preds=oof_p,
        )
        results["submission"] = {
            k: v
            for k, v in sub_res.items()
            if k not in ("submission_df", "alerts_df", "explainability_summary")
        }

    return results


def main() -> None:
    parser = argparse.ArgumentParser(description="Transaction Forecast DevFest Alger 2026 Pipeline")
    parser.add_argument("--mode", choices=["audit", "backtest", "predict", "all"], default="all")
    parser.add_argument("--project-root", default=None)
    parser.add_argument("--data-dir", default=None)
    parser.add_argument("--config", default=None)
    args = parser.parse_args()

    out = run_full_pipeline(
        mode=args.mode,
        project_root=args.project_root,
        data_dir=args.data_dir,
        config_path=args.config,
    )
    print(json.dumps(out, indent=2, default=str, ensure_ascii=False))


if __name__ == "__main__":
    main()
