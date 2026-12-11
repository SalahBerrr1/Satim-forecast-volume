"""Standalone CLI utility to initialize monitoring DB, seed champion, and optionally generate synthetic demo data."""

from __future__ import annotations

import argparse
import json

from ..model_registry import ensure_champion_seeded
from .ingestion import ingest_actuals_dataframe, ingest_forecasts_dataframe
from .metrics import evaluate_forecasts_vs_actuals
from .schema import MonitoringStore, resolve_monitoring_paths
from .synthetic_demo import generate_synthetic_demo_dataset


def initialize_monitoring_storage(
    with_synthetic_demo: bool = False,
) -> dict:
    """Initialize SQLite monitoring schema, seed baseline champion, and optionally populate labeled demo data."""
    paths = resolve_monitoring_paths()
    store = MonitoringStore(paths)
    champ = ensure_champion_seeded(store)
    out = {
        "db_path": str(paths.db_path),
        "active_pointer_path": str(paths.active_pointer_path),
        "champion_seeded": champ["version_id"] if champ else None,
    }
    if with_synthetic_demo:
        fcst_df, act_df = generate_synthetic_demo_dataset(output_dir=paths.monitoring_dir)
        f_res = ingest_forecasts_dataframe(
            store,
            fcst_df,
            model_version="v1.0.0-champion",
            source_type="synthetic_demo",
            actor="init_storage_cli",
        )
        a_res = ingest_actuals_dataframe(
            store,
            act_df,
            is_synthetic=True,
            default_source="synthetic_demo",
            actor="init_storage_cli",
        )
        ev = evaluate_forecasts_vs_actuals(
            store,
            model_version="v1.0.0-champion",
            data_scope="synthetic_demo",
            evaluation_period="synthetic_demo_168h",
            persist=True,
            actor="init_storage_cli",
        )
        out["synthetic_demo"] = {
            "forecasts": f_res,
            "actuals": a_res,
            "eval_id": ev["eval_id"],
            "wape_pct": ev["metrics_overall"]["wape_pct"],
        }
    return out


def main() -> None:
    parser = argparse.ArgumentParser(description="Initialize model monitoring storage & seed baseline champion.")
    parser.add_argument("--with-synthetic-demo", action="store_true", help="Also generate & ingest clearly labeled synthetic demo data.")
    args = parser.parse_args()
    print(json.dumps(initialize_monitoring_storage(with_synthetic_demo=args.with_synthetic_demo), indent=2))


if __name__ == "__main__":
    main()
