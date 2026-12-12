"""Gradient-boosted tree forecasters: LightGBM (point + quantiles), XGBoost, HistGBM."""

from __future__ import annotations

from typing import Any, Dict, List, Optional

import numpy as np
import pandas as pd

from ..config import detect_compute_device
from ..feature_engineering import ALL_CATEGORICAL_COLS
from .base import BaseForecaster, filter_valid_training_rows, reconcile_predictions

try:
    from sklearn.ensemble import HistGradientBoostingRegressor
except ImportError:  # pragma: no cover
    HistGradientBoostingRegressor = None

try:
    import lightgbm as lgb
except ImportError:  # pragma: no cover
    lgb = None

try:
    import xgboost as xgb
except ImportError:  # pragma: no cover
    xgb = None


def _prepare_categorical_frame(df: pd.DataFrame, feature_cols: List[str]) -> pd.DataFrame:
    X = df[feature_cols].copy()
    for c in ALL_CATEGORICAL_COLS:
        if c in X.columns:
            X[c] = X[c].astype("category")
    return X


class LightGBMForecaster(BaseForecaster):
    """LightGBM multi-target + multi-quantile (P10/P50/P90) forecaster."""

    name = "lightgbm"

    def __init__(
        self,
        params: Optional[Dict[str, Any]] = None,
        random_seed: int = 42,
        train_quantiles: bool = True,
    ) -> None:
        super().__init__(params=params, random_seed=random_seed)
        self.train_quantiles = train_quantiles
        self.tx_model_: Any = None
        self.tx_q_models_: Dict[float, Any] = {}
        self.app_model_: Any = None
        self.amt_model_: Any = None

    def fit(self, train_df: pd.DataFrame, feature_cols: List[str]) -> "LightGBMForecaster":
        if lgb is None:
            raise ImportError("lightgbm is not installed. Install via `pip install lightgbm`.")

        self.feature_cols_ = list(feature_cols)
        fit_df = filter_valid_training_rows(train_df)
        X = _prepare_categorical_frame(fit_df, self.feature_cols_)
        y_tx = np.log1p(np.maximum(0.0, fit_df["tx_count"].to_numpy(dtype=np.float64)))

        base_params = {
            "n_estimators": int(self.params.get("n_estimators", 600)),
            "learning_rate": float(self.params.get("learning_rate", 0.04)),
            "num_leaves": int(self.params.get("num_leaves", 63)),
            "subsample_for_bin": int(self.params.get("subsample_for_bin", 100000)),
            "colsample_bytree": float(self.params.get("colsample_bytree", 0.85)),
            "subsample": float(self.params.get("subsample", 0.85)),
            "subsample_freq": 1,
            "min_child_samples": int(self.params.get("min_child_samples", 30)),
            "n_jobs": int(self.params.get("n_jobs", -1)),
            "random_state": self.random_seed,
            "verbose": -1,
        }

        self.tx_model_ = lgb.LGBMRegressor(objective="regression", **base_params)
        self.tx_model_.fit(X, y_tx)

        if self.train_quantiles:
            self.tx_q_models_ = {}
            q_params = dict(base_params)
            q_params["n_estimators"] = max(200, int(base_params["n_estimators"] * 0.6))
            for q in (0.1, 0.5, 0.9):
                qm = lgb.LGBMRegressor(objective="quantile", alpha=q, **q_params)
                qm.fit(X, y_tx)
                self.tx_q_models_[q] = qm

        app_mask = fit_df["approval_rate"].notna().to_numpy()
        fit_app = fit_df.loc[app_mask] if app_mask.any() else fit_df
        X_app = _prepare_categorical_frame(fit_app, self.feature_cols_)
        y_app = np.clip(fit_app["approval_rate"].fillna(0.95).to_numpy(dtype=np.float64), 0.0, 1.0)
        app_params = dict(base_params)
        app_params["n_estimators"] = max(150, int(base_params["n_estimators"] * 0.45))
        self.app_model_ = lgb.LGBMRegressor(objective="regression", **app_params)
        self.app_model_.fit(X_app, y_app)

        y_amt = np.log1p(np.maximum(0.0, fit_df["amount_dzd"].to_numpy(dtype=np.float64)))
        amt_params = dict(base_params)
        amt_params["n_estimators"] = max(200, int(base_params["n_estimators"] * 0.6))
        self.amt_model_ = lgb.LGBMRegressor(objective="regression", **amt_params)
        self.amt_model_.fit(X, y_amt)

        self.is_fitted_ = True
        return self

    def predict(self, df: pd.DataFrame) -> pd.DataFrame:
        if not self.is_fitted_:
            raise RuntimeError("LightGBMForecaster must be fitted before calling predict().")

        X = _prepare_categorical_frame(df, self.feature_cols_)
        tx_pred = np.expm1(np.clip(self.tx_model_.predict(X), 0.0, 16.0))
        app_pred = self.app_model_.predict(X)
        amt_pred = np.expm1(np.clip(self.amt_model_.predict(X), 0.0, 24.0))
        out = reconcile_predictions(tx_pred, app_pred, amt_pred)

        if self.tx_q_models_:
            q10 = np.maximum(0.0, np.expm1(np.clip(self.tx_q_models_[0.1].predict(X), 0.0, 16.0)))
            q50 = np.maximum(q10, np.expm1(np.clip(self.tx_q_models_[0.5].predict(X), 0.0, 16.0)))
            q90 = np.maximum(q50, np.expm1(np.clip(self.tx_q_models_[0.9].predict(X), 0.0, 16.0)))
            out["tx_count_p10"] = q10
            out["tx_count_p50"] = q50
            out["tx_count_p90"] = q90

        return out

    def get_feature_importances(self) -> Optional[pd.DataFrame]:
        if not self.is_fitted_ or self.tx_model_ is None:
            return None
        booster = self.tx_model_.booster_
        imp = pd.DataFrame(
            {
                "feature": self.feature_cols_,
                "importance_gain": booster.feature_importance(importance_type="gain"),
                "importance_split": booster.feature_importance(importance_type="split"),
            }
        ).sort_values("importance_gain", ascending=False)
        return imp.reset_index(drop=True)


class XGBoostForecaster(BaseForecaster):
    """XGBoost histogram forecaster (CPU or automatic CUDA GPU on Colab)."""

    name = "xgboost"

    def __init__(self, params: Optional[Dict[str, Any]] = None, random_seed: int = 42) -> None:
        super().__init__(params=params, random_seed=random_seed)
        self.tx_model_: Any = None
        self.app_model_: Any = None
        self.amt_model_: Any = None

    def fit(self, train_df: pd.DataFrame, feature_cols: List[str]) -> "XGBoostForecaster":
        if xgb is None:
            raise ImportError("xgboost is not installed. Install via `pip install xgboost`.")

        self.feature_cols_ = list(feature_cols)
        fit_df = filter_valid_training_rows(train_df)
        X = _prepare_categorical_frame(fit_df, self.feature_cols_)
        y_tx = np.log1p(np.maximum(0.0, fit_df["tx_count"].to_numpy(dtype=np.float64)))

        device = "cuda" if detect_compute_device(True) == "cuda" else "cpu"
        common = {
            "n_estimators": int(self.params.get("n_estimators", 500)),
            "learning_rate": float(self.params.get("learning_rate", 0.05)),
            "max_depth": int(self.params.get("max_depth", 7)),
            "subsample": float(self.params.get("subsample", 0.85)),
            "colsample_bytree": float(self.params.get("colsample_bytree", 0.85)),
            "tree_method": self.params.get("tree_method", "hist"),
            "device": device,
            "enable_categorical": True,
            "n_jobs": int(self.params.get("n_jobs", -1)),
            "random_state": self.random_seed,
        }

        self.tx_model_ = xgb.XGBRegressor(**common)
        self.tx_model_.fit(X, y_tx)

        app_mask = fit_df["approval_rate"].notna().to_numpy()
        fit_app = fit_df.loc[app_mask] if app_mask.any() else fit_df
        X_app = _prepare_categorical_frame(fit_app, self.feature_cols_)
        app_params = dict(common)
        app_params["n_estimators"] = max(150, int(common["n_estimators"] * 0.45))
        self.app_model_ = xgb.XGBRegressor(**app_params)
        self.app_model_.fit(X_app, np.clip(fit_app["approval_rate"].fillna(0.95).to_numpy(dtype=np.float64), 0.0, 1.0))

        y_amt = np.log1p(np.maximum(0.0, fit_df["amount_dzd"].to_numpy(dtype=np.float64)))
        amt_params = dict(common)
        amt_params["n_estimators"] = max(200, int(common["n_estimators"] * 0.6))
        self.amt_model_ = xgb.XGBRegressor(**amt_params)
        self.amt_model_.fit(X, y_amt)

        self.is_fitted_ = True
        return self

    def predict(self, df: pd.DataFrame) -> pd.DataFrame:
        if not self.is_fitted_:
            raise RuntimeError("XGBoostForecaster must be fitted before calling predict().")
        X = _prepare_categorical_frame(df, self.feature_cols_)
        tx_pred = np.expm1(np.clip(self.tx_model_.predict(X), 0.0, 16.0))
        app_pred = self.app_model_.predict(X)
        amt_pred = np.expm1(np.clip(self.amt_model_.predict(X), 0.0, 24.0))
        return reconcile_predictions(tx_pred, app_pred, amt_pred)

    def get_feature_importances(self) -> Optional[pd.DataFrame]:
        if not self.is_fitted_ or self.tx_model_ is None:
            return None
        return (
            pd.DataFrame(
                {
                    "feature": self.feature_cols_,
                    "importance_gain": self.tx_model_.feature_importances_,
                }
            )
            .sort_values("importance_gain", ascending=False)
            .reset_index(drop=True)
        )


class HistGBMForecaster(BaseForecaster):
    """Scikit-Learn HistGradientBoostingRegressor (CPU native categoricals)."""

    name = "hist_gbm"

    def __init__(self, params: Optional[Dict[str, Any]] = None, random_seed: int = 42) -> None:
        super().__init__(params=params, random_seed=random_seed)
        self.tx_model_: Any = None
        self.app_model_: Any = None
        self.amt_model_: Any = None

    def fit(self, train_df: pd.DataFrame, feature_cols: List[str]) -> "HistGBMForecaster":
        if HistGradientBoostingRegressor is None:
            raise ImportError("scikit-learn is required for HistGBMForecaster.")

        self.feature_cols_ = list(feature_cols)
        fit_df = filter_valid_training_rows(train_df)
        X = _prepare_categorical_frame(fit_df, self.feature_cols_)
        y_tx = np.log1p(np.maximum(0.0, fit_df["tx_count"].to_numpy(dtype=np.float64)))

        common = {
            "max_iter": int(self.params.get("max_iter", 400)),
            "learning_rate": float(self.params.get("learning_rate", 0.05)),
            "max_leaf_nodes": int(self.params.get("max_leaf_nodes", 63)),
            "min_samples_leaf": int(self.params.get("min_samples_leaf", 30)),
            "categorical_features": "from_dtype",
            "random_state": self.random_seed,
        }
        self.tx_model_ = HistGradientBoostingRegressor(**common)
        self.tx_model_.fit(X, y_tx)

        app_mask = fit_df["approval_rate"].notna().to_numpy()
        fit_app = fit_df.loc[app_mask] if app_mask.any() else fit_df
        X_app = _prepare_categorical_frame(fit_app, self.feature_cols_)
        app_cfg = dict(common)
        app_cfg["max_iter"] = max(120, int(common["max_iter"] * 0.45))
        self.app_model_ = HistGradientBoostingRegressor(**app_cfg)
        self.app_model_.fit(X_app, np.clip(fit_app["approval_rate"].fillna(0.95).to_numpy(dtype=np.float64), 0.0, 1.0))

        y_amt = np.log1p(np.maximum(0.0, fit_df["amount_dzd"].to_numpy(dtype=np.float64)))
        amt_cfg = dict(common)
        amt_cfg["max_iter"] = max(160, int(common["max_iter"] * 0.6))
        self.amt_model_ = HistGradientBoostingRegressor(**amt_cfg)
        self.amt_model_.fit(X, y_amt)

        self.is_fitted_ = True
        return self

    def predict(self, df: pd.DataFrame) -> pd.DataFrame:
        if not self.is_fitted_ or self.tx_model_ is None or self.app_model_ is None or self.amt_model_ is None:
            raise RuntimeError("HistGBMForecaster must be fitted before calling predict().")

        X = _prepare_categorical_frame(df, self.feature_cols_)
        tx_pred = np.expm1(np.clip(self.tx_model_.predict(X), 0.0, 16.0))
        app_pred = self.app_model_.predict(X)
        amt_pred = np.expm1(np.clip(self.amt_model_.predict(X), 0.0, 24.0))
        return reconcile_predictions(tx_pred, app_pred, amt_pred)
