"""Baseline forecasting models: Seasonal Naive and Regularized Ridge."""

from __future__ import annotations

from typing import Any, Dict, List, Optional

import numpy as np
import pandas as pd

from ..feature_engineering import ALL_CATEGORICAL_COLS
from .base import BaseForecaster, filter_valid_training_rows, reconcile_predictions

try:
    from sklearn.compose import ColumnTransformer
    from sklearn.impute import SimpleImputer
    from sklearn.linear_model import Ridge
    from sklearn.pipeline import Pipeline
    from sklearn.preprocessing import OneHotEncoder, StandardScaler

    HAS_SKLEARN = True
except ImportError:  # pragma: no cover
    ColumnTransformer = None
    SimpleImputer = None
    Ridge = None
    Pipeline = None
    OneHotEncoder = None
    StandardScaler = None
    HAS_SKLEARN = False


class SeasonalNaiveForecaster(BaseForecaster):
    """Hour-of-week origin-safe historical profile baseline (zero training overhead)."""

    name = "seasonal_naive"

    def fit(self, train_df: pd.DataFrame, feature_cols: List[str]) -> "SeasonalNaiveForecaster":
        self.feature_cols_ = list(feature_cols)
        self.is_fitted_ = True
        return self

    def predict(self, df: pd.DataFrame) -> pd.DataFrame:
        tx_pred = df["hist_how_tx_mean"].to_numpy(dtype=np.float64)
        app_rate = df["hist_how_app_rate"].to_numpy(dtype=np.float64)
        amt_pred = df["hist_how_amount_mean"].to_numpy(dtype=np.float64)
        out = reconcile_predictions(tx_pred, app_rate, amt_pred)
        std = df["hist_how_tx_std"].to_numpy(dtype=np.float64)
        out["tx_count_p10"] = np.maximum(0.0, out["tx_count_pred"] - 1.2816 * std)
        out["tx_count_p50"] = out["tx_count_pred"]
        out["tx_count_p90"] = np.maximum(out["tx_count_pred"], out["tx_count_pred"] + 1.2816 * std)
        return out


class RidgeForecaster(BaseForecaster):
    """Regularized Ridge Regression in log1p space with categorical encoding."""

    name = "ridge"

    def __init__(self, params: Optional[Dict[str, Any]] = None, random_seed: int = 42) -> None:
        super().__init__(params=params, random_seed=random_seed)
        self.alpha = float(self.params.get("alpha", 10.0))
        self.tx_pipe_: Any = None
        self.app_pipe_: Any = None
        self.amt_pipe_: Any = None

    def _build_pipeline(self, cat_cols: List[str], num_cols: List[str]) -> Any:
        pre = ColumnTransformer(
            transformers=[
                (
                    "cat",
                    OneHotEncoder(handle_unknown="ignore", sparse_output=True),
                    cat_cols,
                ),
                (
                    "num",
                    Pipeline(
                        steps=[
                            ("imp", SimpleImputer(strategy="median")),
                            ("scaler", StandardScaler()),
                        ]
                    ),
                    num_cols,
                ),
            ],
            remainder="drop",
        )
        return Pipeline(
            steps=[
                ("pre", pre),
                ("reg", Ridge(alpha=self.alpha, random_state=self.random_seed)),
            ]
        )

    def fit(self, train_df: pd.DataFrame, feature_cols: List[str]) -> "RidgeForecaster":
        if not HAS_SKLEARN:
            raise ImportError("scikit-learn is required for RidgeForecaster.")

        self.feature_cols_ = list(feature_cols)
        cat_cols = [c for c in ALL_CATEGORICAL_COLS if c in self.feature_cols_]
        num_cols = [c for c in self.feature_cols_ if c not in cat_cols]

        fit_df = filter_valid_training_rows(train_df)
        X = fit_df[self.feature_cols_]

        y_tx = np.log1p(np.maximum(0.0, fit_df["tx_count"].to_numpy(dtype=np.float64)))
        self.tx_pipe_ = self._build_pipeline(cat_cols, num_cols)
        self.tx_pipe_.fit(X, y_tx)

        app_mask = fit_df["approval_rate"].notna().to_numpy()
        fit_app = fit_df.loc[app_mask] if app_mask.any() else fit_df
        y_app = np.clip(fit_app["approval_rate"].fillna(0.95).to_numpy(dtype=np.float64), 0.0, 1.0)
        self.app_pipe_ = self._build_pipeline(cat_cols, num_cols)
        self.app_pipe_.fit(fit_app[self.feature_cols_], y_app)

        y_amt = np.log1p(np.maximum(0.0, fit_df["amount_dzd"].to_numpy(dtype=np.float64)))
        self.amt_pipe_ = self._build_pipeline(cat_cols, num_cols)
        self.amt_pipe_.fit(X, y_amt)

        self.is_fitted_ = True
        return self

    def predict(self, df: pd.DataFrame) -> pd.DataFrame:
        if not self.is_fitted_ or self.tx_pipe_ is None or self.app_pipe_ is None or self.amt_pipe_ is None:
            raise RuntimeError("RidgeForecaster must be fitted before calling predict().")

        X = df[self.feature_cols_]
        tx_pred = np.expm1(np.clip(self.tx_pipe_.predict(X), 0.0, 16.0))
        app_pred = self.app_pipe_.predict(X)
        amt_pred = np.expm1(np.clip(self.amt_pipe_.predict(X), 0.0, 24.0))
        return reconcile_predictions(tx_pred, app_pred, amt_pred)
