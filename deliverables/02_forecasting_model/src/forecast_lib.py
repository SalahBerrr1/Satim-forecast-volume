"""
forecast_lib — direct multi-horizon forecasting of hourly transaction volumes.

Grain: bank × channel × hour (25 series). One LightGBM model per horizon bucket H ∈ {1, 24, 168}
and per quantile (P10, P50, P90). A model for bucket H only uses information that is at least
H hours old relative to the target hour, so it can forecast any target 1..H hours ahead:
    +1 h  -> model H=1      +2..+24 h -> model H=24      +25..+168 h -> model H=168
Events enter the features *as of* the forecast origin: an event counts only if it existed
(calendar: audit CREATE; declared: declared_at) and, for declarations, was approved
(validated_at) at least H hours before the target hour.

Data decisions come from deliverables/01_data_quality (outages masked, no MAPE, launch clipping,
event direction learned per category/type, status weights, regional damping).
"""
from __future__ import annotations

import json
import re
import unicodedata
from dataclasses import dataclass, field
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd

TZ = "+01:00"
CHANNELS = ["GAB", "MOBILE", "ECOMMERCE", "TPE", "GUICHET"]
HORIZONS = [1, 24, 168]
QUANTILES = [0.1, 0.5, 0.9]
STATUS_WEIGHT = {"confirmé": 1.0, "estimé": 0.5, "proposé": 0.0}
IMPACT_LEVEL = {"faible": 1, "moyen": 2, "élevé": 3}
REGIONAL_DAMPING = 0.3
PRE_EVENT_HOURS = 48
PEAK_RATIO = 1.3          # "expected volume peak" = forecast >= 1.3 × normal level (median élevé uplift, task 01)
PEAK_MIN_SHARE = 0.10     # ...and at least 10 % of the series' mean hourly volume above normal

LGB_PARAMS = dict(
    learning_rate=0.05, num_leaves=63, min_child_samples=50, feature_fraction=0.8,
    bagging_fraction=0.8, bagging_freq=1, lambda_l2=1.0, max_bin=255, verbose=-1, n_jobs=-1, seed=42,
)


def _np(t) -> np.datetime64:
    """tz-aware Timestamp -> naive UTC numpy datetime64 (matches Series.values of tz-aware data)."""
    return pd.Timestamp(t).tz_convert("UTC").tz_localize(None).to_datetime64()


def slug(text: str) -> str:
    t = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "_", t.lower()).strip("_")


# ----------------------------------------------------------------------------- data
def load_raw(data_dir: str | Path) -> dict:
    d = Path(data_dir)
    raw = {n: pd.read_csv(d / f"{n}.csv") for n in
           ["transactions_hourly_train", "banks", "users", "calendar_events", "declared_events",
            "event_audit_log", "peak_labels_train"]}
    tx = raw["transactions_hourly_train"].drop_duplicates()
    tx["ts"] = pd.to_datetime(tx["timestamp_hour"])
    raw["transactions_hourly_train"] = tx
    for name, cols in {"calendar_events": ["start_datetime", "end_datetime"],
                       "declared_events": ["start_datetime", "end_datetime", "declared_at", "validated_at"],
                       "event_audit_log": ["action_timestamp"],
                       "peak_labels_train": ["start_datetime", "end_datetime"]}.items():
        for c in cols:
            raw[name][c] = pd.to_datetime(raw[name][c])
    cal = raw["calendar_events"]
    created = (raw["event_audit_log"].query("action == 'CREATE'").groupby("entity_id").action_timestamp.min())
    cal["known_at"] = cal.event_id.map(created).fillna(cal.start_datetime - pd.Timedelta(days=30))
    dec = raw["declared_events"]
    dec["known_at"] = dec[["declared_at", "validated_at"]].max(axis=1)
    return raw


def launch_table(banks: pd.DataFrame) -> pd.DataFrame:
    lt = banks.melt(id_vars="bank_id", value_vars=[c for c in banks if c.startswith("launch_")],
                    var_name="col", value_name="launch")
    lt["channel"] = lt.col.str.replace("launch_", "", regex=False)
    lt["launch"] = pd.to_datetime(lt.launch)
    return lt[["bank_id", "channel", "launch"]]


def build_panel(raw: dict, end: str | pd.Timestamp | None = None) -> pd.DataFrame:
    """Complete hourly grid per bank × channel (from launch), y = tx_count summed over tx_types.
    Outage hours stay NaN. `end` may extend the grid into the future (y = NaN)."""
    tx = raw["transactions_hourly_train"]
    y = tx.groupby(["ts", "bank_id", "channel"]).tx_count.sum(min_count=1).rename("y").reset_index()
    start = tx.ts.min()
    end = pd.Timestamp(end) if end is not None else tx.ts.max()
    hours = pd.date_range(start, end, freq="h")
    lt = launch_table(raw["banks"])
    grid = pd.MultiIndex.from_product([lt.bank_id.unique(), CHANNELS, hours], names=["bank_id", "channel", "ts"]).to_frame(index=False)
    grid = grid.merge(lt, on=["bank_id", "channel"])
    grid = grid[grid.ts >= grid.launch].merge(y, on=["ts", "bank_id", "channel"], how="left")
    grid = grid.sort_values(["bank_id", "channel", "ts"]).reset_index(drop=True)
    grid["bank_id"] = pd.Categorical(grid.bank_id)
    grid["channel"] = pd.Categorical(grid.channel, categories=CHANNELS)
    return grid


# ----------------------------------------------------------------------------- features
def calendar_features(p: pd.DataFrame, cal: pd.DataFrame) -> pd.DataFrame:
    ts = p.ts
    f = pd.DataFrame(index=p.index)
    f["hour"] = ts.dt.hour
    f["dow"] = ts.dt.dayofweek
    f["how"] = f.dow * 24 + f.hour
    f["dom"] = ts.dt.day
    f["month"] = ts.dt.month
    f["doy"] = ts.dt.dayofyear
    f["weekend"] = f.dow.isin([4, 5]).astype(np.int8)
    f["days_since_launch"] = ((ts - p.launch.clip(lower=ts.min())).dt.total_seconds() / 86400).astype(np.float32)
    ram = cal[cal.category == "Ramadan"]
    f["ramadan_day"] = np.nan
    for r in ram.itertuples():
        m = (ts >= r.start_datetime) & (ts <= r.end_datetime)
        f.loc[m, "ramadan_day"] = ((ts[m] - r.start_datetime).dt.total_seconds() / 86400).astype(int)
    f["ramadan"] = f.ramadan_day.notna().astype(np.int8)
    f["ramadan_hour"] = np.where(f.ramadan == 1, f.hour, -1)
    return f


def event_features(p: pd.DataFrame, cal: pd.DataFrame, dec: pd.DataFrame, horizon: int,
                   cal_categories: list[str], dec_types: list[str]) -> pd.DataFrame:
    """Event features at the target hour, using only events known >= `horizon` hours before it."""
    ts, ch, bank = p.ts.values, p.channel.astype(str).values, p.bank_id.astype(str).values
    origin = p.ts - pd.Timedelta(hours=horizon)
    origin = origin.values
    f = {}
    for c in cal_categories:
        f[f"cal_{slug(c)}"] = np.zeros(len(p), np.float32)
        f[f"pre_{slug(c)}"] = np.zeros(len(p), np.float32)
    f["cal_impact"] = np.zeros(len(p), np.float32)
    for r in cal.itertuples():
        w = STATUS_WEIGHT.get(r.validation_status, 0.0) * (1.0 if r.scope == "national" else REGIONAL_DAMPING)
        if w == 0 or r.category not in cal_categories:
            continue
        chans = r.channels_concerned.split(",")
        known = origin >= _np(r.known_at)
        on_ch = np.isin(ch, chans)
        s, e = _np(r.start_datetime), _np(r.end_datetime)
        active = known & on_ch & (ts >= s) & (ts <= e)
        pre = known & on_ch & (ts >= s - np.timedelta64(PRE_EVENT_HOURS, "h")) & (ts < s)
        k = slug(r.category)
        f[f"cal_{k}"][active] += w
        f[f"pre_{k}"][pre] = np.maximum(f[f"pre_{k}"][pre], w)
        f["cal_impact"][active] = np.maximum(f["cal_impact"][active], w * IMPACT_LEVEL[r.expected_impact])
    for t in dec_types:
        f[f"dec_{slug(t)}"] = np.zeros(len(p), np.float32)
    f["dec_impact"] = np.zeros(len(p), np.float32)
    for r in dec[dec.validation_status == "approuvé"].itertuples():
        if r.event_type not in dec_types:
            continue
        known = origin >= _np(r.known_at)
        active = known & (bank == r.bank_id) & np.isin(ch, r.channels_concerned.split(",")) \
            & (ts >= _np(r.start_datetime)) & (ts <= _np(r.end_datetime))
        lvl = IMPACT_LEVEL[r.declared_impact]
        k = f"dec_{slug(r.event_type)}"
        f[k][active] = np.maximum(f[k][active], lvl)
        f["dec_impact"][active] = np.maximum(f["dec_impact"][active], lvl)
    return pd.DataFrame(f, index=p.index)


def lag_features(p: pd.DataFrame, horizon: int) -> pd.DataFrame:
    """History features using only y observed at or before target - horizon."""
    g = p.groupby(["bank_id", "channel"], observed=True).y
    f = pd.DataFrame(index=p.index)
    f["lag_h"] = g.shift(horizon)
    f["lag_h1"] = g.shift(horizon + 1)
    day = 24 * int(np.ceil(horizon / 24))
    f["lag_day"] = g.shift(day)
    for k in range(1, 5):
        f[f"lag_w{k}"] = g.shift(168 * k)
    w = f[[f"lag_w{k}" for k in range(1, 5)]]
    f["normal"] = w.mean(axis=1)                       # same hour of week, last 4 weeks
    f["normal_med"] = w.median(axis=1)
    shifted = g.shift(horizon)
    gs = shifted.groupby([p.bank_id, p.channel], observed=True)
    f["roll24"] = gs.transform(lambda s: s.rolling(24, min_periods=12).mean())
    f["roll168"] = gs.transform(lambda s: s.rolling(168, min_periods=84).mean())
    prev = g.shift(horizon + 168).groupby([p.bank_id, p.channel], observed=True).transform(
        lambda s: s.rolling(168, min_periods=84).mean())
    f["trend_w"] = f.roll168 / (prev + 1.0)
    # how unusual is the latest observed hour vs its own usual level (captures surges in progress)
    lag_norm = pd.concat([g.shift(horizon + 168 * k) for k in range(1, 5)], axis=1).mean(axis=1)
    f["surge_now"] = (f.lag_h + 1.0) / (lag_norm + 1.0)
    return f.astype(np.float32)


@dataclass
class FeatureSpec:
    cal_categories: list[str]
    dec_types: list[str]
    columns: dict[int, list[str]] = field(default_factory=dict)
    groups: dict[str, list[str]] = field(default_factory=dict)


def make_spec(raw: dict) -> FeatureSpec:
    cats = sorted(c for c in raw["calendar_events"].category.unique() if c != "Ramadan")
    types = sorted(raw["declared_events"].event_type.unique())
    return FeatureSpec(cats, types)


def build_features(p: pd.DataFrame, raw: dict, spec: FeatureSpec, horizon: int, with_events: bool = True) -> pd.DataFrame:
    cal, dec = raw["calendar_events"], raw["declared_events"]
    parts = [p[["bank_id", "channel"]], calendar_features(p, cal), lag_features(p, horizon)]
    if with_events:
        parts.append(event_features(p, cal, dec, horizon, spec.cal_categories, spec.dec_types))
    X = pd.concat(parts, axis=1)
    spec.columns[horizon] = list(X.columns)
    spec.groups = {
        "series identity": ["bank_id", "channel", "days_since_launch"],
        "recent level & lags": [c for c in X if c.startswith(("lag_", "roll", "normal", "trend", "surge"))],
        "calendar (hour/day/season/Ramadan)": ["hour", "dow", "how", "dom", "month", "doy", "weekend",
                                               "ramadan", "ramadan_day", "ramadan_hour"],
        "calendar events": [c for c in X if c.startswith(("cal_", "pre_"))],
        "declared events": [c for c in X if c.startswith("dec_")],
    }
    return X


# ----------------------------------------------------------------------------- models
def train_quantile(X: pd.DataFrame, y: pd.Series, q: float, X_val=None, y_val=None,
                   num_boost_round: int = 3000, params: dict | None = None) -> lgb.Booster:
    prm = {**LGB_PARAMS, **(params or {}), "objective": "quantile", "alpha": q, "metric": "quantile"}
    dtrain = lgb.Dataset(X, np.log1p(y), categorical_feature=["bank_id", "channel"], free_raw_data=False)
    if X_val is None:
        return lgb.train(prm, dtrain, num_boost_round=num_boost_round)
    dval = lgb.Dataset(X_val, np.log1p(y_val), reference=dtrain)
    return lgb.train(prm, dtrain, num_boost_round=num_boost_round, valid_sets=[dval],
                     callbacks=[lgb.early_stopping(100, verbose=False)])


def predict_log(model: lgb.Booster, X: pd.DataFrame) -> np.ndarray:
    return model.predict(X, num_iteration=model.best_iteration or None)


def conformal_offsets(lo_log, hi_log, y, channel, level: float = 0.8) -> dict:
    """Conformalized quantile regression (CQR) offsets per channel, in log1p space."""
    z = np.log1p(np.asarray(y, float))
    score = np.maximum(lo_log - z, z - hi_log)
    out = {}
    for ch in CHANNELS:
        s = np.sort(score[np.asarray(channel) == ch])
        n = len(s)
        k = min(n - 1, int(np.ceil((n + 1) * level)) - 1)
        out[ch] = float(s[k])
    return out


def assemble(p: pd.DataFrame, preds_log: dict, offsets: dict) -> pd.DataFrame:
    """Back-transform quantiles, apply conformal offsets, enforce order, non-negativity and launch dates."""
    off = p.channel.astype(str).map(offsets).values
    p10 = np.expm1(preds_log[0.1] - off)
    p50 = np.expm1(preds_log[0.5])
    p90 = np.expm1(preds_log[0.9] + off)
    out = pd.DataFrame({"p10": p10, "p50": p50, "p90": p90}, index=p.index).clip(lower=0)
    out["p10"] = np.minimum(out.p10, out.p50)
    out["p90"] = np.maximum(out.p90, out.p50)
    out.loc[p.ts < p.launch, ["p10", "p50", "p90"]] = 0.0
    return out


# ----------------------------------------------------------------------------- metrics
def wape(y, yhat):
    y, yhat = np.asarray(y, float), np.asarray(yhat, float)
    return float(np.abs(y - yhat).sum() / np.abs(y).sum())


def pinball(y, q_pred, q):
    d = np.asarray(y, float) - np.asarray(q_pred, float)
    return float(np.mean(np.maximum(q * d, (q - 1) * d)))


def peak_flags(value, normal, series_mean):
    value, normal = np.asarray(value, float), np.asarray(normal, float)
    return (value >= PEAK_RATIO * normal) & (value - normal >= PEAK_MIN_SHARE * np.asarray(series_mean, float))


def detection_metrics(actual: np.ndarray, predicted: np.ndarray) -> dict:
    tp = int((actual & predicted).sum()); fp = int((~actual & predicted).sum())
    fn = int((actual & ~predicted).sum()); tn = int((~actual & ~predicted).sum())
    prec = tp / (tp + fp) if tp + fp else np.nan
    rec = tp / (tp + fn) if tp + fn else np.nan
    return {"actual peaks": tp + fn, "flagged": tp + fp, "TP": tp, "FP": fp, "FN": fn,
            "precision": prec, "recall": rec,
            "F1": 2 * prec * rec / (prec + rec) if prec and rec and prec + rec else np.nan,
            "false-alarm rate": fp / (fp + tn) if fp + tn else np.nan}


# ----------------------------------------------------------------------------- persistence
def save_models(models: dict, offsets: dict, spec: FeatureSpec, meta: dict, folder: str | Path) -> None:
    folder = Path(folder); folder.mkdir(parents=True, exist_ok=True)
    for (h, q), m in models.items():
        m.save_model(str(folder / f"lgbm_h{h}_q{int(q * 100)}.txt"), num_iteration=m.best_iteration or None)
    (folder / "model_meta.json").write_text(json.dumps({
        "horizons": HORIZONS, "quantiles": QUANTILES, "conformal_offsets_log1p": {str(k): v for k, v in offsets.items()},
        "cal_categories": spec.cal_categories, "dec_types": spec.dec_types,
        "feature_columns": {str(k): v for k, v in spec.columns.items()},
        "peak_rule": {"ratio": PEAK_RATIO, "min_share_of_series_mean": PEAK_MIN_SHARE}, **meta,
    }, indent=2, ensure_ascii=False), encoding="utf-8")


def bucket_for(h: int) -> int:
    return 1 if h <= 1 else 24 if h <= 24 else 168
