"""
engine.py — live forecasting engine of the local demo.

Uses only what the forecasting study saved (deliverables/02_forecasting_model/models_final + manifest.json):
  * P50 forecasts: LightGBM per horizon bucket (+1 h → H=1, +2…24 h → H=24, +25…168 h → H=168), seed bag where adopted;
  * P10–P90 band: LightGBM q10/q90 moved to the final P50 in log space, then the per-channel conformal (CQR) offsets;
  * peak flag "expected volume peak": the peak classifier (mean probability of its seeds ≥ the validated threshold);
  * capacity watch: bank-wide sum of channel P90 compared with capacity_tx_per_hour (≥ 80 %).
Events come from PostgreSQL, so an approval in the web app changes the forecast:
  calendar events count with their status weight (confirmé 1, estimé 0.5, proposé 0), declared events only when
  "approuvé" — and only for their own bank. Everything known when the forecast is issued enters every horizon model.
"""
from __future__ import annotations

import hashlib
import json
import os
import sys
from dataclasses import dataclass
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd

HERE = Path(__file__).resolve().parent
DELIVERABLES = HERE.parents[1]
FORECAST_SRC = Path(os.environ.get("FORECAST_LIB_DIR", DELIVERABLES / "02_forecasting_model" / "src"))
MODELS_DIR = Path(os.environ.get("MODELS_DIR", DELIVERABLES / "02_forecasting_model" / "models_final"))
DATA_DIR = Path(os.environ.get("DATA_DIR", DELIVERABLES / "03_backend" / "data" / "raw"))
sys.path.insert(0, str(FORECAST_SRC))
import forecast_lib as fl  # noqa: E402

TZ = "+01:00"
HORIZON_DAYS = 7
TRIM_DAYS = 50                      # history kept for features (lags up to 4 weeks + rolling windows need ≤ 35 days)
CAPACITY_WATCH_SHARE = 0.8
BUCKET_RANGE = {1: (1, 1), 24: (2, 24), 168: (25, 168)}


@dataclass
class Forecast:
    frame: pd.DataFrame             # one row per bank × channel × future hour
    history: pd.DataFrame           # last 7 days observed
    origin: pd.Timestamp
    signature: str


class Engine:
    def __init__(self) -> None:
        self.manifest = json.loads((MODELS_DIR / "manifest.json").read_text(encoding="utf-8"))
        if "peak_alert" not in self.manifest:
            raise RuntimeError("manifest.json has no 'peak_alert' section — run src/save_peak_classifier.py")
        self.raw = fl.load_raw(DATA_DIR)
        self.spec = fl.make_spec(self.raw)                      # same category lists as in training → same columns
        self.train_start = self.raw["transactions_hourly_train"].ts.min()
        self.origin = self.raw["transactions_hourly_train"].ts.max()
        full = fl.build_panel(self.raw, end=self.origin + pd.Timedelta(days=HORIZON_DAYS))
        self.panel = full[full.ts >= self.origin - pd.Timedelta(days=TRIM_DAYS)].reset_index(drop=True)
        self.models, self.clf = {}, {}
        for h in fl.HORIZONS:
            info = self.manifest["horizons"][f"+{h}h"]
            seeds = info["lightgbm_seed_bag"]
            self.models[h] = {(q, s): lgb.Booster(model_file=str(MODELS_DIR / f"lgb_h{h}_q{int(q * 100)}_s{s}.txt"))
                              for q in fl.QUANTILES for s in seeds}
            pa = self.manifest["peak_alert"][f"+{h}h"]
            self.clf[h] = [lgb.Booster(model_file=str(MODELS_DIR / f)) for f in pa["model_files"]]
        self._cache: Forecast | None = None

    # ------------------------------------------------------------------ events
    @staticmethod
    def events_signature(cal: pd.DataFrame, dec: pd.DataFrame) -> str:
        cols_c = ["event_id", "validation_status", "start_datetime", "end_datetime", "channels_concerned", "expected_impact"]
        cols_d = ["declared_event_id", "validation_status", "start_datetime", "end_datetime", "channels_concerned", "declared_impact"]
        blob = cal[cols_c].astype(str).to_csv(index=False) + dec[cols_d].astype(str).to_csv(index=False)
        return hashlib.sha256(blob.encode()).hexdigest()[:16]

    def _raw_with(self, cal: pd.DataFrame, dec: pd.DataFrame) -> dict:
        r = dict(self.raw)
        cal = cal.copy(); dec = dec.copy()
        for c in ("start_datetime", "end_datetime"):
            cal[c] = pd.to_datetime(cal[c], utc=True).dt.tz_convert(TZ)
            dec[c] = pd.to_datetime(dec[c], utc=True).dt.tz_convert(TZ)
        cal["known_at"] = self.train_start          # the national calendar is known in advance
        dec = dec[dec.validation_status == "approuvé"].copy()
        dec["known_at"] = self.train_start          # approved before the forecast is issued → known to every horizon model
        r["calendar_events"], r["declared_events"] = cal, dec
        return r

    # ------------------------------------------------------------------ forecasting
    def compute(self, cal: pd.DataFrame, dec: pd.DataFrame) -> Forecast:
        sig = self.events_signature(cal, dec)
        if self._cache is not None and self._cache.signature == sig:
            return self._cache
        fc = self._forecast(self._raw_with(cal, dec), sig)
        self._cache = fc
        return fc

    def whatif(self, cal: pd.DataFrame, dec: pd.DataFrame, event: dict) -> tuple[Forecast, Forecast]:
        base = self.compute(cal, dec)
        extra = pd.DataFrame([{"declared_event_id": "WHATIF", "bank_id": event["bank_id"], "event_type": event["event_type"],
                               "start_datetime": event["start_datetime"], "end_datetime": event["end_datetime"],
                               "channels_concerned": ",".join(event["channels"]), "declared_impact": event["impact"],
                               "validation_status": "approuvé"}])
        dec2 = pd.concat([dec, extra], ignore_index=True)
        return base, self._forecast(self._raw_with(cal, dec2), "whatif")

    def _features(self, raw: dict, h: int) -> pd.DataFrame:
        X = fl.build_features(self.panel, raw, self.spec, h)
        X["days_since_launch"] = ((self.panel.ts - self.panel.launch.clip(lower=self.train_start)).dt.total_seconds() / 86400).astype(np.float32)
        return X[self.manifest["horizons"][f"+{h}h"]["feature_columns"]]

    def _forecast(self, raw: dict, sig: str) -> Forecast:
        p = self.panel
        lead = ((p.ts - self.origin).dt.total_seconds() // 3600).astype(int)
        parts = []
        for h in fl.HORIZONS:
            lo_lead, hi_lead = BUCKET_RANGE[h]
            rows = (lead >= lo_lead) & (lead <= hi_lead)
            if not rows.any():
                continue
            X = self._features(raw, h)[rows.values]
            info = self.manifest["horizons"][f"+{h}h"]; seeds = info["lightgbm_seed_bag"]
            pred = {(q, s): np.expm1(self.models[h][(q, s)].predict(X)) for q in fl.QUANTILES for s in seeds}
            p50 = np.clip(np.mean([pred[(0.5, s)] for s in seeds], axis=0), 0, None)
            s0 = seeds[0]
            shift = np.log1p(p50) - np.log1p(np.clip(pred[(0.5, s0)], 0, None))
            ch = p.channel[rows].astype(str).values
            off = pd.Series(ch).map(info["cqr_offsets_log1p"]).fillna(0).values
            p10 = np.expm1(np.log1p(np.clip(pred[(0.1, s0)], 0, None)) + shift - off)
            p90 = np.expm1(np.log1p(np.clip(pred[(0.9, s0)], 0, None)) + shift + off)
            p10, p90 = np.minimum(np.clip(p10, 0, None), p50), np.maximum(p90, p50)
            # peak classifier ("expected volume peak")
            pa = self.manifest["peak_alert"][f"+{h}h"]
            normal = X["normal"].values.astype(float)
            sm = pd.Series([f"{b}|{c}" for b, c in zip(p.bank_id[rows].astype(str), ch)]).map(pa["series_mean"]).values.astype(float)
            probs = []
            for k, booster in enumerate(self.clf[h]):
                s = pa["seeds_averaged"][k]
                sp50 = np.clip(pred[(0.5, s)], 0, None) if (0.5, s) in pred else np.clip(pred[(0.5, s0)], 0, None)
                sp90 = pred[(0.9, s)] if (0.9, s) in pred else pred[(0.9, s0)]
                Xc = X.copy()
                Xc["f_p50_over_normal"] = sp50 / np.maximum(normal, 1.0)
                Xc["f_p90_over_normal"] = sp90 / np.maximum(normal, 1.0)
                Xc["f_excess_share"] = (sp50 - normal) / sm
                probs.append(booster.predict(Xc[pa["features"]]))
            prob = np.mean(probs, axis=0)
            parts.append(pd.DataFrame({"ts": p.ts[rows].values, "bank_id": p.bank_id[rows].astype(str).values, "channel": ch,
                                       "horizon_h": lead[rows].values, "bucket": h, "p10": p10, "p50": p50, "p90": p90,
                                       "normal": normal, "peak_probability": prob,
                                       "expected_peak": prob >= float(pa["decision_threshold"])}))
        frame = pd.concat(parts, ignore_index=True).sort_values(["bank_id", "channel", "ts"]).reset_index(drop=True)
        frame["ts"] = pd.to_datetime(frame.ts, utc=True).dt.tz_convert(TZ)
        hist = p[(p.ts > self.origin - pd.Timedelta(days=7)) & (p.ts <= self.origin)][["ts", "bank_id", "channel", "y"]].copy()
        hist["bank_id"] = hist.bank_id.astype(str); hist["channel"] = hist.channel.astype(str)
        return Forecast(frame=frame, history=hist, origin=self.origin, signature=sig)

    # ------------------------------------------------------------------ alerts
    def build_alerts(self, fc: Forecast, banks: pd.DataFrame, dec: pd.DataFrame, cal: pd.DataFrame) -> list[dict]:
        out = []
        f = fc.frame
        for (bank, ch), g in f.groupby(["bank_id", "channel"]):
            g = g.sort_values("ts")
            flag = g.expected_peak.values
            if not flag.any():
                continue
            run_id = np.cumsum(np.r_[True, flag[1:] != flag[:-1]])
            for rid in np.unique(run_id[flag]):
                w = g[(run_id == rid) & flag]
                top = w.loc[(w.p50 / w.normal.clip(lower=1)).idxmax()]
                ratio = float(top.p50 / max(top.normal, 1.0))
                prio = "high" if ratio >= 2 else "medium" if ratio >= 1.5 else "low"
                drivers = self._drivers(bank, ch, w.ts.min(), w.ts.max(), dec, cal)
                out.append({
                    "bank_id": bank, "channel": ch, "alert_type": "expected volume peak", "priority": prio,
                    "horizon_h": int(top.horizon_h), "peak_hour": top.ts.isoformat(), "forecast_p50": round(float(top.p50), 1),
                    "forecast_p90": round(float(top.p90), 1), "normal_level": round(float(top.normal), 1),
                    "peak_probability": round(float(top.peak_probability), 3),
                    "message": f"Expected volume peak — {bank} {ch}, {w.ts.min():%a %d %b %H:%M}–{w.ts.max() + pd.Timedelta(hours=1):%H:%M}: "
                               f"up to {top.p50:,.0f} tx/h (×{ratio:.2f} the usual level)",
                    "reason": f"Peak classifier probability {top.peak_probability:.2f} (threshold "
                              f"{self.manifest['peak_alert'][f'+{int(top.bucket)}h']['decision_threshold']}); "
                              + (f"active events: {drivers}" if drivers else "no declared or calendar event active"),
                    "suggested_action": "Check the window with the operations team; confirm the related events and the monitoring rota.",
                })
        # capacity watch: bank-wide P90 (sum over channels) vs capacity_tx_per_hour
        cap = banks.set_index("bank_id").capacity_tx_per_hour.astype(float)
        bw = f.groupby(["bank_id", "ts"]).agg(p90=("p90", "sum"), p50=("p50", "sum"), horizon_h=("horizon_h", "first")).reset_index()
        bw["share"] = bw.p90 / bw.bank_id.map(cap)
        for bank, g in bw[bw.share >= CAPACITY_WATCH_SHARE].groupby("bank_id"):
            top = g.loc[g.share.idxmax()]
            out.append({
                "bank_id": bank, "channel": "ALL", "alert_type": "capacity watch", "priority": "high" if top.share >= 1 else "medium",
                "horizon_h": int(top.horizon_h), "peak_hour": top.ts.isoformat(), "forecast_p50": round(float(top.p50), 1),
                "forecast_p90": round(float(top.p90), 1), "normal_level": None, "peak_probability": None,
                "message": f"Capacity watch — {bank}: bank-wide P90 reaches {top.share:.0%} of capacity_tx_per_hour "
                           f"({top.p90:,.0f} of {cap[bank]:,.0f} tx/h) on {top.ts:%a %d %b %H:%M}",
                "reason": f"Sum of the channel P90 forecasts ≥ {CAPACITY_WATCH_SHARE:.0%} of the bank's declared capacity for {len(g)} hour(s)",
                "suggested_action": "Review capacity planning for the window with the bank's technical team.",
            })
        return out

    @staticmethod
    def _drivers(bank, ch, start, end, dec, cal) -> str:
        names = []
        for d in (dec[dec.validation_status == "approuvé"] if len(dec) else dec).itertuples():
            if d.bank_id == bank and ch in str(d.channels_concerned).split(",") and pd.Timestamp(d.start_datetime) <= end and pd.Timestamp(d.end_datetime) >= start:
                names.append(d.title)
        for c in cal.itertuples():
            if c.validation_status != "proposé" and ch in str(c.channels_concerned).split(",") and pd.Timestamp(c.start_datetime) <= end and pd.Timestamp(c.end_datetime) >= start:
                names.append(c.title)
        return "; ".join(dict.fromkeys(names))[:400]
