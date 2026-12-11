"""Base forecaster interface and multi-target reconciliation utilities."""

from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any, Dict, List, Optional

import numpy as np
import pandas as pd


def filter_valid_training_rows(train_df: pd.DataFrame) -> pd.DataFrame:
    """Exclude missing telemetry rows (`is_missing_raw == 1`) and known outage windows from training."""
    mask = train_df["tx_count"].notna().to_numpy(dtype=bool, copy=True)
    if "is_missing_raw" in train_df.columns:
        mask = mask & (train_df["is_missing_raw"].to_numpy() == 0)
    if "is_known_maintenance" in train_df.columns:
        mask = mask & (train_df["is_known_maintenance"].to_numpy() == 0)
    if "is_known_incident_drop" in train_df.columns:
        mask = mask & (train_df["is_known_incident_drop"].to_numpy() == 0)
    return train_df.loc[mask] if mask.any() else train_df.loc[train_df["tx_count"].notna()]


def reconcile_predictions(
    tx_pred: np.ndarray,
    approval_rate_pred: np.ndarray,
    amount_dzd_pred: np.ndarray,
) -> pd.DataFrame:
    """Enforce documented accounting invariants without unsupported hard overrides.

    Invariants enforced:
    - `tx_count_pred >= 0`
    - `approved_count_pred + declined_count_pred == tx_count_pred`
    - `amount_dzd_pred >= 0` (predicted directly; never forcibly zeroed when approved_count == 0)
    """
    tx = np.maximum(0.0, np.asarray(tx_pred, dtype=np.float64))
    app_rate = np.clip(np.asarray(approval_rate_pred, dtype=np.float64), 0.0, 1.0)
    approved = tx * app_rate
    declined = np.maximum(0.0, tx - approved)
    amount = np.maximum(0.0, np.asarray(amount_dzd_pred, dtype=np.float64))

    return pd.DataFrame(
        {
            "tx_count_pred": tx,
            "approved_count_pred": approved,
            "declined_count_pred": declined,
            "amount_dzd_pred": np.round(amount, 2),
        }
    )


class BaseForecaster(ABC):
    """Abstract base class for all hourly multi-target transaction forecasters."""

    name: str = "base"

    def __init__(self, params: Optional[Dict[str, Any]] = None, random_seed: int = 42) -> None:
        self.params: Dict[str, Any] = dict(params or {})
        self.random_seed: int = random_seed
        self.feature_cols_: List[str] = []
        self.is_fitted_: bool = False

    @abstractmethod
    def fit(self, train_df: pd.DataFrame, feature_cols: List[str]) -> "BaseForecaster":
        """Fit the forecaster on non-missing historical training data."""

    @abstractmethod
    def predict(self, df: pd.DataFrame) -> pd.DataFrame:
        """Predict `tx_count_pred`, `approved_count_pred`, `declined_count_pred`, `amount_dzd_pred`."""

    def get_feature_importances(self) -> Optional[pd.DataFrame]:
        """Return feature importances if supported by the model."""
        return None
