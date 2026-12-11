"""Explainability module: feature group attributions, SHAP (when available), and peak drivers."""

from __future__ import annotations

from pathlib import Path
from typing import Any, Dict, List, Optional

import numpy as np
import pandas as pd

from .feature_engineering import ALL_CATEGORICAL_COLS

try:
    import shap
except ImportError:  # pragma: no cover
    shap = None


def classify_feature_group(feature_name: str) -> str:
    """Map a feature column name to a human-readable semantic domain group."""
    if feature_name.startswith("cal_") or feature_name.startswith("evt_"):
        return "Calendar & Ramadan/Sport Events"
    if feature_name.startswith("dec_"):
        return "Declared Bank Events"
    if feature_name.startswith("hist_") or feature_name.startswith("log_hist_"):
        return "Origin-Safe Historical Profile"
    if feature_name in (
        "bank_id",
        "channel",
        "tx_type",
        "bank_type",
        "card_network",
        "estimated_active_cards",
        "gab_count",
        "tpe_count",
        "branch_count",
        "capacity_tx_per_hour",
        "months_since_launch",
        "log_active_cards",
        "log_capacity",
    ):
        return "Bank & Channel Structure"
    return "Temporal & Algerian Calendar"


def summarize_feature_importance(
    model: Any,
    sample_df: Optional[pd.DataFrame] = None,
    feature_cols: Optional[List[str]] = None,
    max_shap_rows: int = 2000,
    random_seed: int = 42,
) -> Dict[str, Any]:
    """Extract global feature importances, group totals, and optional TreeSHAP attributions."""
    imp_df = model.get_feature_importances() if hasattr(model, "get_feature_importances") else None
    result: Dict[str, Any] = {
        "model_name": getattr(model, "name", type(model).__name__),
        "top_features": [],
        "group_importance": [],
        "shap_top_features": [],
    }

    if imp_df is not None and not imp_df.empty:
        imp_df = imp_df.copy()
        col_score = "importance_gain" if "importance_gain" in imp_df.columns else imp_df.columns[1]
        tot = float(imp_df[col_score].sum()) or 1.0
        imp_df["share_pct"] = np.round(100.0 * imp_df[col_score] / tot, 2)
        imp_df["group"] = imp_df["feature"].map(classify_feature_group)

        grp_df = (
            imp_df.groupby("group", as_index=False)["share_pct"]
            .sum()
            .sort_values("share_pct", ascending=False)
        )
        result["top_features"] = imp_df.head(20).to_dict(orient="records")
        result["group_importance"] = grp_df.to_dict(orient="records")

    tx_est = getattr(model, "tx_model_", None)
    if shap is not None and tx_est is not None and sample_df is not None and feature_cols is not None:
        try:
            sub = sample_df.sample(n=min(max_shap_rows, len(sample_df)), random_state=random_seed)
            X_sub = sub[feature_cols].copy()
            for c in ALL_CATEGORICAL_COLS:
                if c in X_sub.columns:
                    X_sub[c] = X_sub[c].astype("category")
            explainer = shap.TreeExplainer(tx_est)
            shap_vals = explainer.shap_values(X_sub)
            mean_abs = np.mean(np.abs(shap_vals), axis=0)
            shap_tot = float(np.sum(mean_abs)) or 1.0
            shap_df = (
                pd.DataFrame(
                    {
                        "feature": feature_cols,
                        "mean_abs_shap": np.round(mean_abs, 5),
                        "shap_share_pct": np.round(100.0 * mean_abs / shap_tot, 2),
                        "group": [classify_feature_group(f) for f in feature_cols],
                    }
                )
                .sort_values("mean_abs_shap", ascending=False)
                .reset_index(drop=True)
            )
            result["shap_top_features"] = shap_df.head(20).to_dict(orient="records")
        except Exception as exc:  # pragma: no cover - defensive fallback
            result["shap_warning"] = f"SHAP attribution skipped: {exc}"

    return result


def save_explainability_report(
    summary: Dict[str, Any],
    alerts_df: pd.DataFrame,
    report_path: Path,
) -> Path:
    """Save a Markdown explainability and peak-driver report."""
    lines = [
        f"# Explainability & Driver Report — `{summary.get('model_name', 'model')}`",
        "",
        "## Feature Group Importance Share (%)",
        "",
        "| Feature Group | Share (%) |",
        "| --- | ---: |",
    ]
    for g in summary.get("group_importance", []):
        lines.append(f"| {g['group']} | {g['share_pct']:.2f}% |")

    lines.extend(
        [
            "",
            "## Top 15 Predictive Features",
            "",
            "| Feature | Group | Share (%) |",
            "| --- | --- | ---: |",
        ]
    )
    for f in summary.get("top_features", [])[:15]:
        lines.append(f"| `{f['feature']}` | {f['group']} | {f['share_pct']:.2f}% |")

    if summary.get("shap_top_features"):
        lines.extend(
            [
                "",
                "## Top 10 TreeSHAP Drivers (mean |SHAP| in log1p space)",
                "",
                "| Feature | Group | Mean |SHAP| | Share (%) |",
                "| --- | --- | ---: | ---: |",
            ]
        )
        for s in summary["shap_top_features"][:10]:
            lines.append(
                f"| `{s['feature']}` | {s['group']} | {s['mean_abs_shap']:.5f} | {s['shap_share_pct']:.2f}% |"
            )

    lines.extend(["", "## Top Expected Volume Peak Alerts (`pic de volume attendu`)", ""])
    if alerts_df.empty:
        lines.append("No volume peak alerts exceeded thresholds in the forecast window.")
    else:
        has_tx_type = "tx_type" in alerts_df.columns
        if has_tx_type:
            lines.extend(
                [
                    "| Timestamp | Bank | Channel | Tx Type | Predicted Tx | Baseline | Ratio | Drivers |",
                    "| --- | --- | --- | --- | ---: | ---: | ---: | --- |",
                ]
            )
            for row in alerts_df.head(20).itertuples(index=False):
                lines.append(
                    f"| {row.timestamp_hour} | {row.bank_id} | {row.channel} | {row.tx_type} | "
                    f"{row.tx_count_pred:,.0f} | {row.baseline_mean:,.0f} | {row.ratio_vs_baseline:.2f}x | {row.event_drivers} |"
                )
        else:
            lines.extend(
                [
                    "| Timestamp | Bank | Channel | Predicted Tx | Baseline | Ratio | Drivers |",
                    "| --- | --- | --- | ---: | ---: | ---: | --- |",
                ]
            )
            for row in alerts_df.head(20).itertuples(index=False):
                lines.append(
                    f"| {row.timestamp_hour} | {row.bank_id} | {row.channel} | "
                    f"{row.tx_count_pred:,.0f} | {row.baseline_mean:,.0f} | {row.ratio_vs_baseline:.2f}x | {row.event_drivers} |"
                )

    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return report_path
