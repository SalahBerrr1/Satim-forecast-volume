"""PyTorch Residual MLP forecaster with entity embeddings (CPU & optional CUDA GPU)."""

from __future__ import annotations

from typing import Any, Dict, List, Optional

import numpy as np
import pandas as pd

from ..config import detect_compute_device
from ..feature_engineering import ALL_CATEGORICAL_COLS
from .base import BaseForecaster, filter_valid_training_rows, reconcile_predictions

try:
    import torch
    import torch.nn as nn
    from torch.utils.data import DataLoader, TensorDataset
except ImportError:  # pragma: no cover
    torch = None
    nn = None
    DataLoader = None
    TensorDataset = None


if nn is not None:

    class _ResidualTabularNet(nn.Module):
        def __init__(
            self,
            cat_cardinalities: List[int],
            num_features: int,
            hidden_dims: List[int],
            dropout: float,
        ) -> None:
            super().__init__()
            self.embeddings = nn.ModuleList(
                [
                    nn.Embedding(card + 1, min(16, max(4, (card + 1) // 2)))
                    for card in cat_cardinalities
                ]
            )
            emb_dim = sum(e.embedding_dim for e in self.embeddings)
            in_dim = emb_dim + num_features

            layers: List[nn.Module] = []
            prev = in_dim
            for h in hidden_dims:
                layers.extend([nn.Linear(prev, h), nn.LayerNorm(h), nn.SiLU(), nn.Dropout(dropout)])
                prev = h
            self.backbone = nn.Sequential(*layers)
            self.skip = nn.Linear(in_dim, prev)
            # 3 heads: log1p(tx_count), logit(approval_rate), log1p(amount_dzd)
            self.head = nn.Linear(prev, 3)

        def forward(self, x_cat: torch.Tensor, x_num: torch.Tensor) -> torch.Tensor:
            embs = [emb(x_cat[:, i]) for i, emb in enumerate(self.embeddings)]
            x = torch.cat(embs + [x_num], dim=1)
            h = self.backbone(x) + self.skip(x)
            return self.head(h)


class NeuralMLPForecaster(BaseForecaster):
    """Multi-head PyTorch tabular forecaster supporting CPU and CUDA GPU acceleration."""

    name = "neural_mlp"

    def __init__(self, params: Optional[Dict[str, Any]] = None, random_seed: int = 42) -> None:
        super().__init__(params=params, random_seed=random_seed)
        self.cat_cols_: List[str] = []
        self.num_cols_: List[str] = []
        self.cat_maps_: Dict[str, Dict[str, int]] = {}
        self.num_fill_: Optional[np.ndarray] = None
        self.num_mean_: Optional[np.ndarray] = None
        self.num_std_: Optional[np.ndarray] = None
        self.net_: Any = None
        self.device_: str = "cpu"

    def _encode(self, df: pd.DataFrame, fit_stats: bool = False) -> tuple[np.ndarray, np.ndarray]:
        cat_arrays = []
        for col in self.cat_cols_:
            vals = df[col].astype(str).tolist()
            if fit_stats:
                uniq = sorted(set(vals))
                self.cat_maps_[col] = {v: i + 1 for i, v in enumerate(uniq)}
            cmap = self.cat_maps_[col]
            cat_arrays.append(np.array([cmap.get(v, 0) for v in vals], dtype=np.int64))
        x_cat = np.stack(cat_arrays, axis=1) if cat_arrays else np.zeros((len(df), 0), dtype=np.int64)

        x_num = df[self.num_cols_].to_numpy(dtype=np.float32)
        if fit_stats:
            med = np.nanmedian(x_num, axis=0)
            med = np.where(np.isnan(med), 0.0, med)
            self.num_fill_ = med.astype(np.float32)
        x_num = np.where(np.isnan(x_num), self.num_fill_, x_num)

        if fit_stats:
            self.num_mean_ = x_num.mean(axis=0)
            std = x_num.std(axis=0)
            self.num_std_ = np.where(std < 1e-6, 1.0, std)
        x_num = (x_num - self.num_mean_) / self.num_std_
        return x_cat, x_num.astype(np.float32)

    def fit(self, train_df: pd.DataFrame, feature_cols: List[str]) -> "NeuralMLPForecaster":
        if torch is None:
            raise ImportError("torch is not installed. Install PyTorch to use NeuralMLPForecaster.")

        torch.manual_seed(self.random_seed)
        self.feature_cols_ = list(feature_cols)
        self.cat_cols_ = [c for c in ALL_CATEGORICAL_COLS if c in self.feature_cols_]
        self.num_cols_ = [c for c in self.feature_cols_ if c not in self.cat_cols_]

        fit_df = filter_valid_training_rows(train_df)
        x_cat, x_num = self._encode(fit_df, fit_stats=True)
        y_tx = np.log1p(np.maximum(0.0, fit_df["tx_count"].to_numpy(dtype=np.float32)))
        app_valid = fit_df["approval_rate"].notna().to_numpy(dtype=np.float32)
        y_app = np.clip(fit_df["approval_rate"].fillna(0.95).to_numpy(dtype=np.float32), 0.0, 1.0)
        y_amt = np.log1p(np.maximum(0.0, fit_df["amount_dzd"].to_numpy(dtype=np.float32)))

        prefer_gpu = bool(self.params.get("use_gpu_if_available", True))
        self.device_ = detect_compute_device(prefer_gpu)
        hidden_dims = list(self.params.get("hidden_dims", [192, 96, 48]))
        dropout = float(self.params.get("dropout", 0.15))
        epochs = int(self.params.get("epochs", 12))
        batch_size = int(self.params.get("batch_size", 4096))
        lr = float(self.params.get("learning_rate", 0.0015))
        wd = float(self.params.get("weight_decay", 1e-4))

        cards = [len(self.cat_maps_[c]) for c in self.cat_cols_]
        self.net_ = _ResidualTabularNet(cards, len(self.num_cols_), hidden_dims, dropout).to(self.device_)

        ds = TensorDataset(
            torch.from_numpy(x_cat),
            torch.from_numpy(x_num),
            torch.from_numpy(y_tx),
            torch.from_numpy(y_app),
            torch.from_numpy(y_amt),
            torch.from_numpy(app_valid),
        )
        loader = DataLoader(ds, batch_size=batch_size, shuffle=True, drop_last=False)
        opt = torch.optim.AdamW(self.net_.parameters(), lr=lr, weight_decay=wd)
        sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=max(1, epochs))
        huber = nn.SmoothL1Loss(reduction="none")

        self.net_.train()
        for _ in range(epochs):
            for b_cat, b_num, b_tx, b_app, b_amt, b_aw in loader:
                b_cat = b_cat.to(self.device_)
                b_num = b_num.to(self.device_)
                b_tx = b_tx.to(self.device_)
                b_app = b_app.to(self.device_)
                b_amt = b_amt.to(self.device_)
                b_aw = b_aw.to(self.device_)

                opt.zero_grad()
                preds = self.net_(b_cat, b_num)
                loss_tx = huber(preds[:, 0], b_tx).mean()
                loss_app = (huber(torch.sigmoid(preds[:, 1]), b_app) * b_aw).sum() / torch.clamp(
                    b_aw.sum(), min=1.0
                )
                loss_amt = huber(preds[:, 2], b_amt).mean()
                loss = loss_tx + 0.5 * loss_app + 0.5 * loss_amt
                loss.backward()
                torch.nn.utils.clip_grad_norm_(self.net_.parameters(), 2.0)
                opt.step()
            sched.step()

        self.is_fitted_ = True
        return self

    def predict(self, df: pd.DataFrame) -> pd.DataFrame:
        if not self.is_fitted_ or self.net_ is None:
            raise RuntimeError("NeuralMLPForecaster must be fitted before calling predict().")

        x_cat, x_num = self._encode(df, fit_stats=False)
        self.net_.eval()
        preds_list = []
        batch_size = int(self.params.get("batch_size", 4096)) * 2
        with torch.no_grad():
            for i in range(0, len(df), batch_size):
                b_cat = torch.from_numpy(x_cat[i : i + batch_size]).to(self.device_)
                b_num = torch.from_numpy(x_num[i : i + batch_size]).to(self.device_)
                out_t = self.net_(b_cat, b_num).cpu().numpy()
                preds_list.append(out_t)

        raw = np.vstack(preds_list) if preds_list else np.zeros((0, 3), dtype=np.float32)
        tx_pred = np.expm1(np.clip(raw[:, 0], 0.0, 16.0))
        app_pred = 1.0 / (1.0 + np.exp(-np.clip(raw[:, 1], -10.0, 10.0)))
        amt_pred = np.expm1(np.clip(raw[:, 2], 0.0, 24.0))
        return reconcile_predictions(tx_pred, app_pred, amt_pred)
