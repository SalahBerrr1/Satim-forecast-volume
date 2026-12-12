"""Forecasting models package with graceful optional-dependency imports."""

from .base import BaseForecaster, reconcile_predictions
from .baselines import RidgeForecaster, SeasonalNaiveForecaster
from .ensemble import EnsembleForecaster
from .gbm import HistGBMForecaster, LightGBMForecaster, XGBoostForecaster
from .neural import NeuralMLPForecaster

__all__ = [
    "BaseForecaster",
    "reconcile_predictions",
    "SeasonalNaiveForecaster",
    "RidgeForecaster",
    "LightGBMForecaster",
    "XGBoostForecaster",
    "HistGBMForecaster",
    "NeuralMLPForecaster",
    "EnsembleForecaster",
]
