"""Simplex-weighted ensemble forecaster learned strictly on prior OOF predictions."""

from __future__ import annotations

from typing import Dict, List, Optional

import numpy as np
import pandas as pd

from .base import BaseForecaster, reconcile_predictions

try:
    from scipy.optimize import minimize
except ImportError:  # pragma: no cover
    minimize = None


class EnsembleForecaster(BaseForecaster):
    """Non-negative simplex-weighted blend over multiple fitted forecasters."""

    name = "ensemble"

    def __init__(
        self,
        models: Dict[str, BaseForecaster],
        weights: Optional[Dict[str, float]] = None,
        random_seed: int = 42,
    ) -> None:
        super().__init__(random_seed=random_seed)
        self.models = dict(models)
        self.model_names: List[str] = list(self.models.keys())
        if weights is not None:
            w = np.array([max(0.0, float(weights.get(k, 0.0))) for k in self.model_names], dtype=np.float64)
            self.weights_ = w / w.sum() if w.sum() > 0 else np.ones(len(self.model_names)) / len(self.model_names)
        else:
            self.weights_ = np.ones(len(self.model_names), dtype=np.float64) / max(1, len(self.model_names))
        self.is_fitted_ = all(m.is_fitted_ for m in self.models.values())

    @staticmethod
    def fit_optimal_weights(
        oof_predictions: Dict[str, np.ndarray],
        y_true: np.ndarray,
    ) -> Dict[str, float]:
        """Find simplex weights minimizing MAE on non-missing historical OOF predictions."""
        names = list(oof_predictions.keys())
        k = len(names)
        if k == 0:
            return {}
        if k == 1:
            return {names[0]: 1.0}

        y_raw = np.asarray(y_true, dtype=np.float64)
        valid = ~np.isnan(y_raw)
        if not np.any(valid):
            return {n: round(1.0 / k, 4) for n in names}

        y = y_raw[valid]
        P = np.column_stack([np.asarray(oof_predictions[n], dtype=np.float64)[valid] for n in names])

        if minimize is None:
            # Inverse-MAE heuristic fallback if scipy is absent
            maes = np.array([max(1e-6, float(np.mean(np.abs(y - P[:, i])))) for i in range(k)])
            inv = 1.0 / maes
            w_opt = inv / inv.sum()
            return {name: round(float(val), 4) for name, val in zip(names, w_opt)}

        def loss_fn(w: np.ndarray) -> float:
            return float(np.mean(np.abs(y - (P @ w))))

        init_w = np.ones(k, dtype=np.float64) / k
        bounds = [(0.0, 1.0)] * k
        cons = {"type": "eq", "fun": lambda w: float(np.sum(w) - 1.0)}
        res = minimize(loss_fn, init_w, method="SLSQP", bounds=bounds, constraints=cons)
        w_opt = np.clip(res.x if res.success else init_w, 0.0, 1.0)
        w_opt = w_opt / np.maximum(w_opt.sum(), 1e-12)
        return {name: round(float(val), 4) for name, val in zip(names, w_opt)}

    def fit(self, train_df: pd.DataFrame, feature_cols: List[str]) -> "EnsembleForecaster":
        self.feature_cols_ = list(feature_cols)
        for model in self.models.values():
            model.fit(train_df, feature_cols)
        self.is_fitted_ = True
        return self

    def predict(self, df: pd.DataFrame) -> pd.DataFrame:
        if not self.models:
            raise RuntimeError("EnsembleForecaster has no constituent models.")
        preds = [self.models[name].predict(df) for name in self.model_names]

        tx_blend = np.zeros(len(df), dtype=np.float64)
        app_blend = np.zeros(len(df), dtype=np.float64)
        amt_blend = np.zeros(len(df), dtype=np.float64)
        for w, p in zip(self.weights_, preds):
            tx_blend += w * p["tx_count_pred"].to_numpy(dtype=np.float64)
            app_blend += w * p["approved_count_pred"].to_numpy(dtype=np.float64)
            amt_blend += w * p["amount_dzd_pred"].to_numpy(dtype=np.float64)

        app_rate = np.where(tx_blend > 0, np.clip(app_blend / np.maximum(tx_blend, 1.0), 0.0, 1.0), 1.0)
        out = reconcile_predictions(tx_blend, app_rate, amt_blend)

        q_sources = [
            (w, p) for w, p in zip(self.weights_, preds) if {"tx_count_p10", "tx_count_p90"}.issubset(p.columns)
        ]
        if q_sources:
            q_w_sum = sum(w for w, _ in q_sources)
            if q_w_sum > 0:
                p10 = sum((w / q_w_sum) * p["tx_count_p10"].to_numpy(dtype=np.float64) for w, p in q_sources)
                p90 = sum((w / q_w_sum) * p["tx_count_p90"].to_numpy(dtype=np.float64) for w, p in q_sources)
                q_pt = sum((w / q_w_sum) * p["tx_count_pred"].to_numpy(dtype=np.float64) for w, p in q_sources)
                delta_lo = np.maximum(0.0, q_pt - p10)
                delta_hi = np.maximum(0.0, p90 - q_pt)
                out["tx_count_p10"] = np.maximum(0.0, out["tx_count_pred"] - delta_lo)
                out["tx_count_p50"] = out["tx_count_pred"]
                out["tx_count_p90"] = out["tx_count_pred"] + delta_hi

        return out

    def get_weights_dict(self) -> Dict[str, float]:
        return {n: float(w) for n, w in zip(self.model_names, self.weights_)}
