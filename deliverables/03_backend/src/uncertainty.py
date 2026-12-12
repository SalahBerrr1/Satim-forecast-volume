"""Uncertainty estimation: Conformalized Quantile Regression (CQR) & split conformal intervals."""

from __future__ import annotations

from typing import Dict

import numpy as np
import pandas as pd


def pinball_loss(y_true: np.ndarray, y_pred: np.ndarray, quantile: float) -> float:
    """Compute pinball (quantile) loss on non-missing observations."""
    yt = np.asarray(y_true, dtype=np.float64)
    yp = np.asarray(y_pred, dtype=np.float64)
    valid = ~np.isnan(yt)
    if not np.any(valid):
        return 0.0
    diff = yt[valid] - yp[valid]
    return float(np.mean(np.maximum(quantile * diff, (quantile - 1.0) * diff)))


def interval_metrics(
    y_true: np.ndarray,
    lower: np.ndarray,
    upper: np.ndarray,
    alpha: float = 0.20,
) -> Dict[str, float]:
    """Evaluate empirical coverage, mean interval width, and Winkler interval score."""
    y_raw = np.asarray(y_true, dtype=np.float64)
    valid = ~np.isnan(y_raw)
    if not np.any(valid):
        return {
            "empirical_coverage": 0.0,
            "target_coverage": round(1.0 - alpha, 4),
            "mean_interval_width": 0.0,
            "winkler_score": 0.0,
        }
    y = y_raw[valid]
    lo = np.asarray(lower, dtype=np.float64)[valid]
    hi = np.asarray(upper, dtype=np.float64)[valid]
    covered = (y >= lo) & (y <= hi)
    width = np.maximum(0.0, hi - lo)
    penalty_lo = (2.0 / alpha) * np.maximum(0.0, lo - y)
    penalty_hi = (2.0 / alpha) * np.maximum(0.0, y - hi)
    winkler = width + penalty_lo + penalty_hi
    return {
        "empirical_coverage": round(float(np.mean(covered)), 4),
        "target_coverage": round(1.0 - alpha, 4),
        "mean_interval_width": round(float(np.mean(width)), 2),
        "winkler_score": round(float(np.mean(winkler)), 2),
    }


class ConformalIntervalCalibrator:
    """Channel-aware Conformalized Quantile Regression (CQR) / Residual Conformal calibrator."""

    def __init__(self, alpha: float = 0.20) -> None:
        self.alpha = float(alpha)
        self.channel_q_adj_: Dict[str, float] = {}
        self.global_q_adj_: float = 0.0
        self.mode_: str = "residual"
        self.calibration_rows_: int = 0
        self.is_fitted_: bool = False

    def fit(
        self,
        cal_df: pd.DataFrame,
        cal_preds: pd.DataFrame,
        y_col: str = "tx_count",
    ) -> "ConformalIntervalCalibrator":
        """Calibrate finite-sample adjustments strictly on observed non-missing OOF residuals."""
        y_series = cal_df[y_col].to_numpy(dtype=np.float64)
        valid = ~np.isnan(y_series)
        if "is_missing_raw" in cal_df.columns:
            valid &= cal_df["is_missing_raw"].to_numpy() == 0

        if not np.any(valid):
            raise ValueError("Cannot fit ConformalIntervalCalibrator: zero non-missing calibration rows.")

        y = y_series[valid]
        channels = cal_df["channel"].astype(str).to_numpy()[valid]
        self.calibration_rows_ = int(np.sum(valid))

        has_quantiles = {"tx_count_p10", "tx_count_p90"}.issubset(cal_preds.columns)
        if has_quantiles:
            self.mode_ = "cqr"
            lo = cal_preds["tx_count_p10"].to_numpy(dtype=np.float64)[valid]
            hi = cal_preds["tx_count_p90"].to_numpy(dtype=np.float64)[valid]
            scores = np.maximum(lo - y, y - hi)
        else:
            self.mode_ = "residual"
            y_hat = cal_preds["tx_count_pred"].to_numpy(dtype=np.float64)[valid]
            scores = np.abs(y - y_hat)

        def _finite_sample_quantile(arr: np.ndarray, a: float) -> float:
            n = len(arr)
            if n == 0:
                return 0.0
            level = min(1.0, max(0.0, np.ceil((n + 1) * (1.0 - a)) / n))
            return float(np.quantile(arr, level))

        self.global_q_adj_ = _finite_sample_quantile(scores, self.alpha)
        self.channel_q_adj_ = {}
        for ch in np.unique(channels):
            ch_scores = scores[channels == ch]
            self.channel_q_adj_[str(ch)] = _finite_sample_quantile(ch_scores, self.alpha)

        self.is_fitted_ = True
        return self

    def apply(self, df: pd.DataFrame, preds: pd.DataFrame) -> pd.DataFrame:
        """Apply calibrated conformal intervals `[tx_count_p10, tx_count_p50, tx_count_p90]`."""
        if not self.is_fitted_:
            raise RuntimeError("ConformalIntervalCalibrator must be fitted before calling apply().")

        out = preds.copy()
        channels = df["channel"].astype(str).to_numpy()
        adj = np.array(
            [self.channel_q_adj_.get(ch, self.global_q_adj_) for ch in channels],
            dtype=np.float64,
        )

        point = out["tx_count_pred"].to_numpy(dtype=np.float64)
        if self.mode_ == "cqr" and {"tx_count_p10", "tx_count_p90"}.issubset(out.columns):
            raw_lo = out["tx_count_p10"].to_numpy(dtype=np.float64)
            raw_hi = out["tx_count_p90"].to_numpy(dtype=np.float64)
            lo = np.maximum(0.0, raw_lo - adj)
            hi = np.maximum(point, raw_hi + adj)
        else:
            lo = np.maximum(0.0, point - adj)
            hi = np.maximum(point, point + adj)

        out["tx_count_p10"] = np.round(np.maximum(0.0, lo), 2)
        out["tx_count_p50"] = np.round(np.maximum(0.0, point), 2)
        out["tx_count_p90"] = np.round(np.maximum(0.0, hi), 2)
        out["tx_count_p10"] = np.minimum(out["tx_count_p10"], out["tx_count_p50"])
        out["tx_count_p90"] = np.maximum(out["tx_count_p90"], out["tx_count_p50"])
        return out
