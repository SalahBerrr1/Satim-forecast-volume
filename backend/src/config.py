"""Portable configuration, path resolution (Colab/Drive/local), and deterministic seeding."""

from __future__ import annotations

import os
import random
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional

try:
    import yaml
except ImportError:  # pragma: no cover - fallback only if PyYAML missing in bare env
    yaml = None


REQUIRED_RAW_FILES = (
    "banks.csv",
    "users.csv",
    "transactions_hourly_train.csv",
    "calendar_events.csv",
    "declared_events.csv",
    "event_audit_log.csv",
    "peak_labels_train.csv",
)


@dataclass
class ProjectPaths:
    """Resolved portable paths across local machines and Google Colab."""

    project_root: Path
    data_raw_dir: Path
    artifacts_dir: Path
    models_dir: Path
    reports_dir: Path
    outputs_dir: Path

    def ensure_output_dirs(self) -> None:
        """Create output directories if they do not exist."""
        for d in (self.artifacts_dir, self.models_dir, self.reports_dir, self.outputs_dir):
            d.mkdir(parents=True, exist_ok=True)

    def raw_file(self, filename: str) -> Path:
        """Return path to a raw CSV dataset file."""
        return self.data_raw_dir / filename


def _has_required_raw_files(candidate: Path) -> bool:
    if not candidate.is_dir():
        return False
    return all((candidate / fname).is_file() for fname in REQUIRED_RAW_FILES)


def resolve_project_root(start_dir: Optional[Path | str] = None) -> Path:
    """Locate the ML project root containing `src/` or `configs/`."""
    if start_dir is not None:
        p = Path(start_dir).resolve()
        if (p / "src").is_dir():
            return p
        if (p / "ML" / "src").is_dir():
            return p / "ML"
        if (p / "ml" / "src").is_dir():
            return p / "ml"
        return p

    env_root = os.environ.get("TF_PROJECT_ROOT")
    if env_root:
        p = Path(env_root).resolve()
        if p.exists():
            return p

    # Relative to this file: <project_root>/src/config.py
    here_root = Path(__file__).resolve().parent.parent
    if (here_root / "src").is_dir():
        return here_root

    cwd = Path.cwd().resolve()
    for candidate in (cwd, cwd / "ML", cwd / "ml", Path("/content/ML"), Path("/content/ml")):
        if (candidate / "src").is_dir():
            return candidate
    return cwd


def resolve_data_raw_dir(
    project_root: Path,
    explicit_data_dir: Optional[Path | str] = None,
) -> Path:
    """Resolve `data/raw` across local, Colab `/content`, and Google Drive mounts."""
    candidates: List[Path] = []
    if explicit_data_dir is not None:
        p = Path(explicit_data_dir).expanduser().resolve()
        candidates.extend([p, p / "raw", p / "data" / "raw"])

    env_data = os.environ.get("TF_DATA_DIR")
    if env_data:
        p = Path(env_data).expanduser().resolve()
        candidates.extend([p, p / "raw", p / "data" / "raw"])

    candidates.extend(
        [
            project_root / "data" / "raw",
            project_root.parent / "ML" / "data" / "raw",
            project_root.parent / "ml" / "data" / "raw",
            project_root.parent / "data" / "raw",
            Path("/content/data/raw"),
            Path("/content/ML/data/raw"),
            Path("/content/ml/data/raw"),
            Path("/content/Transaction-Forecast/ml/data/raw"),
            Path("/content/Transaction-Forecast/ML/data/raw"),
            Path("/content/drive/MyDrive/Dev_Fest26/ML/data/raw"),
            Path("/content/drive/MyDrive/Transaction-Forecast/ml/data/raw"),
            Path("/content/drive/MyDrive/Transaction-Forecast/ML/data/raw"),
        ]
    )

    for cand in candidates:
        if _has_required_raw_files(cand):
            return cand

    # Fallback: return the standard relative path even if not yet populated
    return project_root / "data" / "raw"


def build_paths(
    project_root: Optional[Path | str] = None,
    data_dir: Optional[Path | str] = None,
    artifacts_dir: Optional[Path | str] = None,
) -> ProjectPaths:
    """Construct `ProjectPaths` using portable relative or Colab paths."""
    root = resolve_project_root(project_root)
    raw_dir = resolve_data_raw_dir(root, data_dir)
    art_dir = Path(artifacts_dir).resolve() if artifacts_dir else (root / "artifacts")
    return ProjectPaths(
        project_root=root,
        data_raw_dir=raw_dir,
        artifacts_dir=art_dir,
        models_dir=art_dir / "models",
        reports_dir=art_dir / "reports",
        outputs_dir=art_dir / "outputs",
    )


def default_config_dict() -> Dict[str, Any]:
    """Built-in default config dictionary (used if YAML file is absent or unavailable)."""
    return {
        "project": {
            "name": "Transaction Forecast DevFest Alger 2026",
            "timezone": "Africa/Algiers",
            "utc_offset": "+01:00",
            "random_seed": 42,
        },
        "data": {
            "grain": "bank_channel",
            "train_start": "2025-01-01T00:00:00+01:00",
            "train_end": "2026-10-31T23:00:00+01:00",
            "forecast_start": "2026-11-01T00:00:00+01:00",
            "forecast_end": "2026-11-30T23:00:00+01:00",
            "forecast_horizon_hours": 720,
            "isolation_mode": "central_public_only",
            "backtest_enforce_as_of_time": True,
            "submission_enforce_as_of_time": False,
        },
        "preprocessing": {
            "deduplicate_strategy": "keep_first",
            "preserve_missing_targets": True,
            "flag_outage_windows": True,
        },
        "features": {
            "block_horizon_hours": 720,
            "profile_window_days": 56,
            "recent_window_days": 28,
            "short_window_days": 7,
            "include_event_proximity": True,
        },
        "validation": {
            "n_folds": 4,
            "fold_horizon_hours": 720,
            "fold_step_hours": 720,
            "min_train_months": 14,
        },
        "models": {
            "enabled": [
                "seasonal_naive",
                "ridge",
                "hist_gbm",
                "lightgbm",
                "xgboost",
                "neural_mlp",
            ],
            "lightgbm": {
                "n_estimators": 600,
                "learning_rate": 0.04,
                "num_leaves": 63,
                "subsample_for_bin": 100000,
                "colsample_bytree": 0.85,
                "subsample": 0.85,
                "min_child_samples": 30,
                "n_jobs": -1,
            },
            "xgboost": {
                "n_estimators": 500,
                "learning_rate": 0.05,
                "max_depth": 7,
                "subsample": 0.85,
                "colsample_bytree": 0.85,
                "tree_method": "hist",
                "n_jobs": -1,
            },
            "hist_gbm": {
                "max_iter": 400,
                "learning_rate": 0.05,
                "max_leaf_nodes": 63,
                "min_samples_leaf": 30,
            },
            "ridge": {"alpha": 10.0},
            "neural_mlp": {
                "hidden_dims": [192, 96, 48],
                "dropout": 0.15,
                "epochs": 12,
                "batch_size": 4096,
                "learning_rate": 0.0015,
                "weight_decay": 0.0001,
                "use_gpu_if_available": True,
            },
        },
        "uncertainty": {
            "quantiles": [0.1, 0.5, 0.9],
            "conformal_alpha": 0.20,
            "calibration_fraction": 0.25,
        },
        "peak_detection": {
            "z_score_threshold": 2.5,
            "drop_z_threshold": -2.2,
            "ratio_peak_threshold": 1.45,
            "ratio_drop_threshold": 0.55,
            "volume_load_alert_ratio": 0.70,
            "alert_label": "pic de volume attendu",
        },
    }


def _deep_merge(base: Dict[str, Any], override: Dict[str, Any]) -> Dict[str, Any]:
    merged = dict(base)
    for k, v in override.items():
        if isinstance(v, dict) and isinstance(merged.get(k), dict):
            merged[k] = _deep_merge(merged[k], v)
        else:
            merged[k] = v
    return merged


def load_config(
    config_path: Optional[Path | str] = None,
    project_root: Optional[Path | str] = None,
) -> Dict[str, Any]:
    """Load YAML configuration merged with defaults."""
    cfg = default_config_dict()
    root = resolve_project_root(project_root)
    target = Path(config_path) if config_path else (root / "configs" / "default_config.yaml")
    if target.is_file() and yaml is not None:
        with open(target, "r", encoding="utf-8") as fh:
            loaded = yaml.safe_load(fh) or {}
        if isinstance(loaded, dict):
            cfg = _deep_merge(cfg, loaded)
    return cfg


def set_global_seed(seed: int = 42) -> None:
    """Set reproducible random seeds across Python, NumPy, and PyTorch (if installed)."""
    os.environ["PYTHONHASHSEED"] = str(seed)
    random.seed(seed)
    try:
        import numpy as np

        np.random.seed(seed)
    except ImportError:
        pass
    try:
        import torch

        torch.manual_seed(seed)
        if torch.cuda.is_available():
            torch.cuda.manual_seed_all(seed)
            torch.backends.cudnn.deterministic = True
            torch.backends.cudnn.benchmark = False
    except ImportError:
        pass


def detect_compute_device(prefer_gpu: bool = True) -> str:
    """Return 'cuda' if PyTorch CUDA GPU is available and preferred, else 'cpu'."""
    if not prefer_gpu:
        return "cpu"
    try:
        import torch

        if torch.cuda.is_available():
            return "cuda"
    except ImportError:
        pass
    return "cpu"
