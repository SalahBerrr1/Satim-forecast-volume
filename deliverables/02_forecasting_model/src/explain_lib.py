"""
explain_lib — shared explainability helpers and single source of truth for feature-to-factor mapping.

Used by both deliverables/02_forecasting_model/part4_explainability.ipynb and
deliverables/03_backend/live_api/engine.py. Uses LightGBM's built-in pred_contrib=True (exact TreeSHAP).
"""
from __future__ import annotations

import json
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd

# Single mapping from every model feature in manifest.json to a plain-language factor group.
FEATURE_FACTOR_MAP: dict[str, str] = {
    "bank_id": "Channel mix",
    "channel": "Channel mix",
    "days_since_launch": "Channel mix",
    "hour": "Hour of day",
    "ramadan_hour": "Hour of day",
    "dow": "Day of week",
    "how": "Day of week",
    "weekend": "Day of week",
    "dom": "Calendar & seasonality",
    "month": "Calendar & seasonality",
    "doy": "Calendar & seasonality",
    "ramadan": "Holiday or calendar event",
    "ramadan_day": "Holiday or calendar event",
    "cal_salaires_pensions_prestations": "Payday / salary period",
    "pre_salaires_pensions_prestations": "Payday / salary period",
    "cal_activite_touristique": "Holiday or calendar event",
    "pre_activite_touristique": "Holiday or calendar event",
    "cal_fete_religieuse": "Holiday or calendar event",
    "pre_fete_religieuse": "Holiday or calendar event",
    "cal_jour_ferie_national": "Holiday or calendar event",
    "pre_jour_ferie_national": "Holiday or calendar event",
    "cal_rentree_scolaire": "Holiday or calendar event",
    "pre_rentree_scolaire": "Holiday or calendar event",
    "cal_soldes_et_campagnes_commerciales": "Holiday or calendar event",
    "pre_soldes_et_campagnes_commerciales": "Holiday or calendar event",
    "cal_sport": "Holiday or calendar event",
    "pre_sport": "Holiday or calendar event",
    "cal_echeance_administrative_ou_financiere": "Holiday or calendar event",
    "pre_echeance_administrative_ou_financiere": "Holiday or calendar event",
    "cal_impact": "Holiday or calendar event",
    "dec_billetterie_en_ligne": "Approved bank event",
    "dec_campagne_de_factures": "Approved bank event",
    "dec_campagne_de_souscription": "Approved bank event",
    "dec_maintenance_ou_incident_planifie": "Approved bank event",
    "dec_mise_en_service_d_un_service_numerique": "Approved bank event",
    "dec_promotion_commercant": "Approved bank event",
    "dec_tranche_aadl": "Approved bank event",
    "dec_impact": "Approved bank event",
    "lag_h": "Recent volume trend",
    "lag_h1": "Recent volume trend",
    "lag_day": "Recent volume trend",
    "lag_w1": "Recent volume trend",
    "lag_w2": "Recent volume trend",
    "lag_w3": "Recent volume trend",
    "lag_w4": "Recent volume trend",
    "normal": "Recent volume trend",
    "normal_med": "Recent volume trend",
    "roll24": "Recent volume trend",
    "roll168": "Recent volume trend",
    "trend_w": "Recent volume trend",
    "surge_now": "Recent volume trend",
}

PEAK_FEATURE_FACTOR_MAP: dict[str, str] = {
    **FEATURE_FACTOR_MAP,
    "f_p50_over_normal": "Forecast vs normal level",
    "f_p90_over_normal": "Forecast vs normal level",
    "f_excess_share": "Forecast vs normal level",
}


def load_manifest(models_dir: str | Path) -> dict:
    return json.loads((Path(models_dir) / "manifest.json").read_text(encoding="utf-8"))


def load_q50_models(h: int, models_dir: str | Path) -> list[lgb.Booster]:
    d = Path(models_dir)
    manifest = load_manifest(d)
    seeds = manifest["horizons"][f"+{h}h"]["lightgbm_seed_bag"]
    return [lgb.Booster(model_file=str(d / f"lgb_h{h}_q50_s{s}.txt")) for s in seeds]


def load_peak_models(h: int, models_dir: str | Path) -> list[lgb.Booster]:
    d = Path(models_dir)
    manifest = load_manifest(d)
    files = manifest["peak_alert"][f"+{h}h"]["model_files"]
    return [lgb.Booster(model_file=str(d / f)) for f in files]


def contributions(models: list[lgb.Booster], X: pd.DataFrame) -> np.ndarray:
    """Return (n_rows, n_features + 1) TreeSHAP contributions averaged across seed models."""
    mats = [np.asarray(m.predict(X, pred_contrib=True), dtype=np.float64) for m in models]
    return np.mean(mats, axis=0)


def group_by_factor(
    contrib: np.ndarray,
    feature_columns: list[str],
    factor_map: dict[str, str] = FEATURE_FACTOR_MAP,
) -> tuple[pd.DataFrame, np.ndarray]:
    """Group raw feature contributions (excluding the trailing base column) by human factor."""
    feat_mat = contrib[:, :-1]
    base = contrib[:, -1]
    grouped: dict[str, np.ndarray] = {}
    for idx, col in enumerate(feature_columns):
        factor = factor_map.get(col, "Other factors")
        if factor not in grouped:
            grouped[factor] = np.zeros(feat_mat.shape[0], dtype=np.float64)
        grouped[factor] += feat_mat[:, idx]
    return pd.DataFrame(grouped), base


def factor_effect_pct(delta_log: np.ndarray | float) -> np.ndarray | float:
    """Approximate percentage effect in volume space from a log1p contribution."""
    return np.expm1(delta_log) * 100.0
