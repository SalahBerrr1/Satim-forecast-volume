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
import explain_lib as xl  # noqa: E402
import forecast_lib as fl  # noqa: E402

TZ = "+01:00"
HORIZON_DAYS = 7
TRIM_DAYS = 50                      # history kept for features (lags up to 4 weeks + rolling windows need ≤ 35 days)
CAPACITY_WATCH_SHARE = 0.8
CAPACITY_COUNTDOWN_SHARE = 0.9
CAPACITY_COUNTDOWN_LEAD_HOURS = int(os.environ.get("CAPACITY_COUNTDOWN_LEAD_HOURS", "48"))
ANOMALY_MARGIN_LOG1P = 0.25         # calibrated on Sep–Oct 2026 +1h backtest: 31/36,422 hours (0.09% <= 2% cap)
ANOMALY_MIN_P50 = 25.0
DIAG_NETWORK_BANK_SHARE = 0.60      # >= 60% of banks (>= 3/5) across >= 2 channels -> Network-wide (switch)
DIAG_ONE_CHANNEL_BANK_SHARE = 0.40  # >= 40% of banks (>= 2/5) on 1 channel -> One channel infrastructure
DIAG_ONE_BANK_MIN_CHANNELS = 2      # 1 bank across >= 2 channels -> One bank system/link
BUCKET_RANGE = {1: (1, 1), 24: (2, 24), 168: (25, 168)}
GLOBAL_EXPLAIN_PATH = Path(
    os.environ.get(
        "GLOBAL_EXPLAIN_PATH",
        DELIVERABLES / "02_forecasting_model" / "outputs" / "part4_explainability" / "global_explanations.json",
    )
)

# Shared mapping from forecast_lib / explain_lib (single source of truth).
FEATURE_FACTOR_MAP: dict[str, str] = xl.FEATURE_FACTOR_MAP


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
        self._trust_cache: dict[str, dict] = {}
        self._catchup_stats: dict | None = None
        self._full_panel_cache: pd.DataFrame | None = None
        self.global_explanations: dict | None = (
            json.loads(GLOBAL_EXPLAIN_PATH.read_text(encoding="utf-8"))
            if GLOBAL_EXPLAIN_PATH.exists()
            else None
        )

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
        # capacity watch: bank-wide P90 (sum over channels) vs capacity_tx_per_hour, plus P50 90% countdown within lead time
        cap = banks.set_index("bank_id").capacity_tx_per_hour.astype(float)
        bw = f.groupby(["bank_id", "ts"]).agg(p90=("p90", "sum"), p50=("p50", "sum"), horizon_h=("horizon_h", "first")).reset_index()
        bw["share"] = bw.p90 / bw.bank_id.map(cap)
        seen_cap_keys: set[tuple[str, str]] = set()
        countdown = self.capacity_countdown(fc, banks)
        for cb in countdown["banks"]:
            if cb.get("alert_triggered") and cb.get("crossing_ts"):
                key = (cb["bank_id"], cb["crossing_ts"])
                seen_cap_keys.add(key)
                hrs = cb["hours_until_crossing"]
                out.append({
                    "bank_id": cb["bank_id"], "channel": "ALL", "alert_type": "capacity watch", "priority": "high",
                    "horizon_h": int(hrs), "peak_hour": cb["crossing_ts"],
                    "forecast_p50": cb["crossing_p50"], "forecast_p90": cb["peak_p90"],
                    "normal_level": None, "peak_probability": None,
                    "message": (
                        f"Capacity countdown — {cb['bank_id']} reaches 90% of capacity in {hrs} h: "
                        f"P50 reaches {cb['crossing_p50']:,.0f} of {cb['capacity_tx_per_hour']:,.0f} tx/h"
                    ),
                    "reason": (
                        f"Expected P50 reaches 90% of capacity_tx_per_hour within the {countdown['lead_time_hours']} h lead time "
                        f"({cb['p90_crossing_hours']}/{cb['total_hours']} h above 90% in P90). Addressed to bank operations and SATIM on-call."
                    ),
                    "suggested_action": "Notify bank operations and SATIM on-call to activate load balancing and extra gateway capacity.",
                })
        for bank, g in bw[bw.share >= CAPACITY_WATCH_SHARE].groupby("bank_id"):
            top = g.loc[g.share.idxmax()]
            pk_iso = top.ts.isoformat()
            if (bank, pk_iso) in seen_cap_keys:
                continue
            seen_cap_keys.add((bank, pk_iso))
            out.append({
                "bank_id": bank, "channel": "ALL", "alert_type": "capacity watch", "priority": "high" if top.share >= 1 else "medium",
                "horizon_h": int(top.horizon_h), "peak_hour": pk_iso, "forecast_p50": round(float(top.p50), 1),
                "forecast_p90": round(float(top.p90), 1), "normal_level": None, "peak_probability": None,
                "message": f"Capacity watch — {bank}: bank-wide P90 reaches {top.share:.0%} of capacity_tx_per_hour "
                           f"({top.p90:,.0f} of {cap[bank]:,.0f} tx/h) on {top.ts:%a %d %b %H:%M}",
                "reason": f"Sum of the channel P90 forecasts >= {CAPACITY_WATCH_SHARE:.0%} of the bank's declared capacity for {len(g)} hour(s)",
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

    # ------------------------------------------------------------------ explainability, countdown & replay
    def get_global_explanations(self) -> dict:
        if self.global_explanations is None and GLOBAL_EXPLAIN_PATH.exists():
            self.global_explanations = json.loads(GLOBAL_EXPLAIN_PATH.read_text(encoding="utf-8"))
        if self.global_explanations is None:
            raise FileNotFoundError(f"global_explanations.json not found at {GLOBAL_EXPLAIN_PATH}")
        return self.global_explanations

    @staticmethod
    def _parse_tz(ts: str) -> pd.Timestamp:
        raw_ts = str(ts).strip()
        if " " in raw_ts and "+" not in raw_ts and "T" in raw_ts:
            raw_ts = raw_ts.replace(" ", "+")
        parsed = pd.Timestamp(raw_ts)
        if pd.isna(parsed):
            raise ValueError(f"invalid timestamp: {ts}")
        return parsed.tz_localize(TZ) if parsed.tzinfo is None else parsed.tz_convert(TZ)

    def explain(self, cal: pd.DataFrame, dec: pd.DataFrame, bank_id: str, ts: str, channel: str = "MOBILE") -> dict:
        ts_target = self._parse_tz(ts)
        fc = self.compute(cal, dec)
        match = fc.frame[(fc.frame.bank_id == bank_id) & (fc.frame.channel == channel) & (fc.frame.ts == ts_target)]
        if match.empty:
            raise LookupError(f"no forecast hour for {bank_id} {channel} at {ts_target.isoformat()}")
        row = match.iloc[0]
        h = int(row.bucket)
        info = self.manifest["horizons"][f"+{h}h"]
        seeds = info["lightgbm_seed_bag"]
        feat_cols = info["feature_columns"]

        raw = self._raw_with(cal, dec)
        X_all = self._features(raw, h)
        panel_ts = pd.to_datetime(self.panel.ts, utc=True).dt.tz_convert(TZ)
        pm = (self.panel.bank_id.astype(str) == bank_id) & (self.panel.channel.astype(str) == channel) & (panel_ts == ts_target)
        X_row = X_all[pm.values]
        if X_row.empty:
            raise LookupError(f"feature row missing for {bank_id} {channel} at {ts_target.isoformat()}")

        contribs = [self.models[h][(0.5, s)].predict(X_row, pred_contrib=True)[0] for s in seeds]
        mean_contrib = np.mean(contribs, axis=0)
        base_log = float(mean_contrib[-1])
        feat_contribs = mean_contrib[:-1]
        pred_log = float(np.sum(mean_contrib))
        pred_from_contribs = float(np.expm1(pred_log))

        grouped: dict[str, float] = {}
        for col, val in zip(feat_cols, feat_contribs):
            factor = FEATURE_FACTOR_MAP.get(col, "Other factors")
            grouped[factor] = grouped.get(factor, 0.0) + float(val)

        factors_all = []
        for factor, delta_log in grouped.items():
            factors_all.append({
                "factor": factor,
                "direction": "up" if delta_log >= 0 else "down",
                "effect_pct": round(float(np.expm1(delta_log) * 100), 1),
                "contribution_log1p": round(float(delta_log), 6),
            })
        factors_all.sort(key=lambda item: abs(item["contribution_log1p"]), reverse=True)
        top_factors = factors_all[:5]

        normal_val = float(row.normal) if not pd.isna(row.normal) else 0.0
        p50_val = float(row.p50)
        vs_normal_pct = round((p50_val / normal_val - 1.0) * 100, 1) if normal_val > 0 else None

        drivers_str = self._drivers(bank_id, channel, ts_target, ts_target, dec, cal)
        active_events = [d for d in drivers_str.split("; ") if d] if drivers_str else []

        day_hour = ts_target.strftime("%A %H:%M")
        top_names = [f["factor"].lower() for f in top_factors[:2]]
        driver_phrase = " and ".join(top_names) if top_names else "typical seasonal traffic"
        if vs_normal_pct is not None:
            pct_str = f"+{round(vs_normal_pct)}%" if vs_normal_pct >= 0 else f"{round(vs_normal_pct)}%"
            summary = f"{pct_str} vs a normal {day_hour}, mainly {driver_phrase}."
        else:
            summary = f"Forecast shaped mainly by {driver_phrase} on {day_hour}."

        return {
            "bank_id": bank_id,
            "channel": channel,
            "ts": ts_target.isoformat(),
            "horizon_h": int(row.horizon_h),
            "bucket": h,
            "volume": round(p50_val, 1),
            "lower_bound": round(float(row.p10), 1),
            "upper_bound": round(float(row.p90), 1),
            "normal": round(normal_val, 1),
            "vs_normal_pct": vs_normal_pct,
            "expected_peak": bool(row.expected_peak),
            "peak_probability": round(float(row.peak_probability), 4),
            "base_value_log1p": round(base_log, 6),
            "prediction_log1p": round(pred_log, 6),
            "contributions_sum_log1p": round(pred_log, 6),
            "all_factors_sum_log1p": round(base_log + sum(grouped.values()), 6),
            "prediction_from_contribs": round(pred_from_contribs, 1),
            "summary": summary,
            "active_events": active_events,
            "factors": top_factors,
        }

    def capacity_countdown(
        self,
        fc: Forecast,
        banks: pd.DataFrame,
        bank_id: str | None = None,
        threshold_share: float = CAPACITY_COUNTDOWN_SHARE,
        lead_time_hours: int = CAPACITY_COUNTDOWN_LEAD_HOURS,
    ) -> dict:
        banks_df = banks.copy()
        if bank_id is not None:
            banks_df = banks_df[banks_df.bank_id == bank_id]
            if banks_df.empty:
                raise LookupError(f"unknown bank_id: {bank_id}")

        bw = (
            fc.frame.groupby(["bank_id", "ts"], as_index=False)
            .agg(p50=("p50", "sum"), p90=("p90", "sum"), horizon_h=("horizon_h", "first"))
            .sort_values(["bank_id", "ts"])
        )

        rows = []
        for b in banks_df.itertuples():
            cap = float(b.capacity_tx_per_hour) if not pd.isna(b.capacity_tx_per_hour) else 0.0
            if cap <= 0:
                continue
            g = bw[bw.bank_id == b.bank_id].sort_values("ts")
            if g.empty:
                continue
            threshold_tx = cap * threshold_share
            total_hours = int(len(g))
            cross_p50 = g[g.p50 >= threshold_tx]
            cross_p90 = g[g.p90 >= threshold_tx]

            p90_hours = int(len(cross_p90))
            p90_share = round(p90_hours / total_hours, 4) if total_hours > 0 else 0.0
            likelihood = "high" if p90_share >= 0.15 else "medium" if p90_share >= 0.03 else "low"

            peak_p50_row = g.loc[g.p50.idxmax()]
            peak_p90_row = g.loc[g.p90.idxmax()]

            if not cross_p50.empty:
                first = cross_p50.iloc[0]
                crossing_ts = first.ts.isoformat()
                hours_until = int(first.horizon_h)
                crossing_p50 = round(float(first.p50), 1)
                crossing_share_p50 = round(float(first.p50) / cap, 4)
            else:
                crossing_ts = None
                hours_until = None
                crossing_p50 = None
                crossing_share_p50 = None

            rows.append({
                "bank_id": str(b.bank_id),
                "bank_name": str(b.bank_name),
                "capacity_tx_per_hour": round(cap, 1),
                "threshold_share": threshold_share,
                "threshold_tx": round(threshold_tx, 1),
                "crossing_ts": crossing_ts,
                "hours_until_crossing": hours_until,
                "alert_triggered": bool(hours_until is not None and hours_until <= lead_time_hours),
                "crossing_p50": crossing_p50,
                "crossing_share_p50": crossing_share_p50,
                "p90_crossing_hours": p90_hours,
                "total_hours": total_hours,
                "p90_crossing_share": p90_share,
                "likelihood": likelihood,
                "peak_p50": round(float(peak_p50_row.p50), 1),
                "peak_p90": round(float(peak_p90_row.p90), 1),
                "peak_p50_share": round(float(peak_p50_row.p50) / cap, 4),
                "peak_p90_share": round(float(peak_p90_row.p90) / cap, 4),
                "peak_ts": peak_p90_row.ts.isoformat(),
            })

        rows.sort(
            key=lambda r: (
                0 if r["crossing_ts"] is not None else 1,
                r["hours_until_crossing"] if r["hours_until_crossing"] is not None else 9999,
                -r["peak_p50_share"],
                -r["peak_p90_share"],
            )
        )
        return {
            "origin": fc.origin.isoformat(),
            "threshold_share": threshold_share,
            "lead_time_hours": lead_time_hours,
            "banks": rows,
        }

    def event_replay(self, cal: pd.DataFrame, dec: pd.DataFrame, event_id: str) -> dict:
        ev_rows = dec[dec.declared_event_id == event_id]
        if ev_rows.empty:
            raise LookupError(f"declared event not found: {event_id}")
        ev = ev_rows.iloc[0]
        if ev.validation_status != "approuvé":
            raise ValueError("Replay is only available for approved events")

        start_ts = self._parse_tz(ev.start_datetime)
        end_ts = self._parse_tz(ev.end_datetime)
        if end_ts > pd.Timestamp.now(tz=TZ):
            return {
                "event_id": event_id,
                "bank_id": str(ev.bank_id),
                "title": str(ev.title),
                "available": False,
                "reason": "Replay is only available after the event has ended",
            }

        channels = [c.strip() for c in str(ev.channels_concerned).split(",") if c.strip() in fl.CHANNELS]
        if not channels:
            return {
                "event_id": event_id,
                "bank_id": str(ev.bank_id),
                "title": str(ev.title),
                "available": False,
                "reason": "Replay available once actual volumes for this period are loaded",
            }

        start_hour = start_ts.floor("h")
        end_hour = end_ts.floor("h")

        tx = self.raw["transactions_hourly_train"]
        tx_ts = pd.to_datetime(tx.ts, utc=True).dt.tz_convert(TZ)
        tx_win = tx[(tx.bank_id == ev.bank_id) & (tx.channel.isin(channels)) & (tx_ts >= start_hour) & (tx_ts <= end_hour)]
        if tx_win.empty:
            return {
                "event_id": event_id,
                "bank_id": str(ev.bank_id),
                "title": str(ev.title),
                "start_datetime": start_ts.isoformat(),
                "end_datetime": end_ts.isoformat(),
                "channels": channels,
                "available": False,
                "reason": "Replay available once actual volumes for this period are loaded",
            }

        train_start_tz = pd.Timestamp(self.train_start)
        train_start_tz = train_start_tz.tz_localize(TZ) if train_start_tz.tzinfo is None else train_start_tz.tz_convert(TZ)
        win_start = max(train_start_tz.floor("h"), start_hour - pd.Timedelta(days=40))
        hours = pd.date_range(win_start, end_hour, freq="h")
        lt = fl.launch_table(self.raw["banks"]).copy()
        lt["launch"] = pd.to_datetime(lt.launch, utc=True).dt.tz_convert(TZ)
        lt = lt[(lt.bank_id == ev.bank_id) & (lt.channel.isin(channels))]
        grid = pd.MultiIndex.from_product([[ev.bank_id], channels, hours], names=["bank_id", "channel", "ts"]).to_frame(index=False)
        grid = grid.merge(lt, on=["bank_id", "channel"])
        tx_norm = tx.assign(ts=tx_ts)
        y = tx_norm.groupby(["ts", "bank_id", "channel"]).tx_count.sum(min_count=1).rename("y").reset_index()
        grid = grid[grid.ts >= grid.launch].merge(y, on=["ts", "bank_id", "channel"], how="left")
        grid = grid.sort_values(["bank_id", "channel", "ts"]).reset_index(drop=True)
        grid["bank_id"] = pd.Categorical(grid.bank_id, categories=self.panel["bank_id"].cat.categories)
        grid["channel"] = pd.Categorical(grid.channel, categories=self.panel["channel"].cat.categories)

        sub_ts = pd.to_datetime(grid.ts, utc=True).dt.tz_convert(TZ)
        win_mask = (sub_ts >= start_hour) & (sub_ts <= end_hour)
        if not win_mask.any():
            return {
                "event_id": event_id,
                "bank_id": str(ev.bank_id),
                "title": str(ev.title),
                "available": False,
                "reason": "Replay available once actual volumes for this period are loaded",
            }

        h = 24
        info = self.manifest["horizons"][f"+{h}h"]
        seeds = info["lightgbm_seed_bag"]
        feat_cols = info["feature_columns"]

        def _predict_p50(dec_frame: pd.DataFrame) -> np.ndarray:
            raw_d = self._raw_with(cal, dec_frame)
            X = fl.build_features(grid, raw_d, self.spec, h)
            X["days_since_launch"] = ((grid.ts - grid.launch.clip(lower=self.train_start)).dt.total_seconds() / 86400).astype(np.float32)
            X_win = X[feat_cols][win_mask.values]
            preds = [np.expm1(self.models[h][(0.5, s)].predict(X_win)) for s in seeds]
            return np.clip(np.mean(preds, axis=0), 0, None)

        p50_with = _predict_p50(dec)
        p50_without = _predict_p50(dec[dec.declared_event_id != event_id])

        df = pd.DataFrame({
            "ts": sub_ts[win_mask].values,
            "actual": grid.loc[win_mask, "y"].values,
            "forecast": p50_with,
            "baseline": p50_without,
        })
        df = df[df["actual"].notna()]
        if df.empty:
            return {
                "event_id": event_id,
                "bank_id": str(ev.bank_id),
                "title": str(ev.title),
                "available": False,
                "reason": "Replay available once actual volumes for this period are loaded",
            }

        hourly = df.groupby("ts", as_index=False).agg(actual=("actual", "sum"), forecast=("forecast", "sum"), baseline=("baseline", "sum")).sort_values("ts")
        hourly["ts"] = pd.to_datetime(hourly.ts, utc=True).dt.tz_convert(TZ)

        actual_total = float(hourly.actual.sum())
        forecast_total = float(hourly.forecast.sum())
        baseline_total = float(hourly.baseline.sum())
        actual_extra = round(actual_total - baseline_total, 1)
        predicted_extra = round(forecast_total - baseline_total, 1)
        error_pct = round(((forecast_total - actual_total) / actual_total) * 100, 1) if actual_total > 0 else None

        return {
            "event_id": event_id,
            "bank_id": str(ev.bank_id),
            "title": str(ev.title),
            "event_type": str(ev.event_type),
            "start_datetime": start_ts.isoformat(),
            "end_datetime": end_ts.isoformat(),
            "channels": channels,
            "available": True,
            "hours_count": int(len(hourly)),
            "actual_total": round(actual_total, 1),
            "forecast_total": round(forecast_total, 1),
            "baseline_total": round(baseline_total, 1),
            "actual_extra": actual_extra,
            "predicted_extra": predicted_extra,
            "error_pct": error_pct,
            "hours": [
                {
                    "time": r.ts.isoformat(),
                    "actual": round(float(r.actual), 1),
                    "forecast": round(float(r.forecast), 1),
                    "baseline": round(float(r.baseline), 1),
                }
                for r in hourly.itertuples()
            ],
        }

    # ------------------------------------------------------------------ trust score (Feature A)
    def trust_score(self, cal: pd.DataFrame, dec: pd.DataFrame, banks: pd.DataFrame, bank_id: str | None = None) -> dict:
        sig = self.events_signature(cal, dec)
        cache_key = f"{self.origin.isoformat()}|{sig}"
        if cache_key not in self._trust_cache:
            h = 24
            raw = self._raw_with(cal, dec)
            X_all = self._features(raw, h)
            p = self.panel
            p_ts = pd.to_datetime(p.ts, utc=True).dt.tz_convert(TZ)
            cur_start = self.origin - pd.Timedelta(days=7)
            prev_start = self.origin - pd.Timedelta(days=14)
            win_mask = (p_ts > prev_start) & (p_ts <= self.origin) & p.y.notna()
            X_win = X_all[win_mask.values]
            info = self.manifest["horizons"][f"+{h}h"]
            seeds = info["lightgbm_seed_bag"]
            s0 = seeds[0]
            pred = {(q, s): np.expm1(self.models[h][(q, s)].predict(X_win)) for q in fl.QUANTILES for s in seeds}
            p50 = np.clip(np.mean([pred[(0.5, s)] for s in seeds], axis=0), 0, None)
            shift = np.log1p(p50) - np.log1p(np.clip(pred[(0.5, s0)], 0, None))
            ch = p.channel[win_mask].astype(str).values
            off = pd.Series(ch).map(info["cqr_offsets_log1p"]).fillna(0).values
            p10 = np.expm1(np.log1p(np.clip(pred[(0.1, s0)], 0, None)) + shift - off)
            p90 = np.expm1(np.log1p(np.clip(pred[(0.9, s0)], 0, None)) + shift + off)
            p10, p90 = np.minimum(np.clip(p10, 0, None), p50), np.maximum(p90, p50)

            df = pd.DataFrame({
                "ts": p_ts[win_mask].values,
                "bank_id": p.bank_id[win_mask].astype(str).values,
                "channel": ch,
                "y": p.y[win_mask].astype(float).values,
                "p10": p10,
                "p50": p50,
                "p90": p90,
            })
            df["ts"] = pd.to_datetime(df.ts, utc=True).dt.tz_convert(TZ)

            def _metrics(sub: pd.DataFrame) -> dict | None:
                if sub.empty:
                    return None
                y_arr = sub.y.values
                p50_arr = sub.p50.values
                denom = float(np.abs(y_arr).sum())
                wape_pct = round(float(np.abs(y_arr - p50_arr).sum() / denom) * 100.0, 1) if denom > 0 else 0.0
                mae = round(float(np.mean(np.abs(y_arr - p50_arr))), 1)
                cov_pct = round(float(np.mean((y_arr >= sub.p10.values) & (y_arr <= sub.p90.values))) * 100.0, 1)
                return {"wape_pct": wape_pct, "mae": mae, "coverage_pct": cov_pct, "hours": int(len(sub))}

            cur_df = df[df.ts > cur_start]
            prev_df = df[df.ts <= cur_start]

            bank_rows = []
            for b in banks.itertuples():
                bc = cur_df[cur_df.bank_id == b.bank_id]
                bp = prev_df[prev_df.bank_id == b.bank_id]
                mc = _metrics(bc)
                mp = _metrics(bp)
                if mc is None:
                    continue
                if mp is None:
                    trend = "stable"
                elif mc["wape_pct"] <= mp["wape_pct"] - 0.3:
                    trend = "better"
                elif mc["wape_pct"] >= mp["wape_pct"] + 0.3:
                    trend = "worse"
                else:
                    trend = "stable"

                if mc["wape_pct"] <= 12.0 and mc["coverage_pct"] >= 75.0:
                    label = "Good"
                elif mc["wape_pct"] <= 18.0 and mc["coverage_pct"] >= 65.0:
                    label = "Fair"
                else:
                    label = "Watch"

                channels_out = []
                for ch_name in fl.CHANNELS:
                    cc = bc[bc.channel == ch_name]
                    cp = bp[bp.channel == ch_name]
                    cmc = _metrics(cc)
                    if cmc is None:
                        continue
                    cmp_m = _metrics(cp)
                    channels_out.append({
                        "channel": ch_name,
                        **cmc,
                        "prev_wape_pct": cmp_m["wape_pct"] if cmp_m else None,
                        "prev_coverage_pct": cmp_m["coverage_pct"] if cmp_m else None,
                    })

                bank_rows.append({
                    "bank_id": str(b.bank_id),
                    "bank_name": str(b.bank_name),
                    "wape_pct": mc["wape_pct"],
                    "mae": mc["mae"],
                    "coverage_pct": mc["coverage_pct"],
                    "hours": mc["hours"],
                    "prev_wape_pct": mp["wape_pct"] if mp else None,
                    "prev_mae": mp["mae"] if mp else None,
                    "prev_coverage_pct": mp["coverage_pct"] if mp else None,
                    "prev_hours": mp["hours"] if mp else 0,
                    "trend": trend,
                    "label": label,
                    "period_start": (cur_start + pd.Timedelta(hours=1)).isoformat(),
                    "period_end": self.origin.isoformat(),
                    "prev_period_start": (prev_start + pd.Timedelta(hours=1)).isoformat(),
                    "prev_period_end": cur_start.isoformat(),
                    "channels": channels_out,
                })

            self._trust_cache[cache_key] = {
                "origin": self.origin.isoformat(),
                "horizon": "+24h",
                "thresholds": {
                    "good": "error <= 12% and range coverage >= 75%",
                    "fair": "error <= 18% and range coverage >= 65%",
                    "watch": "above 18% error or below 65% coverage",
                },
                "banks": bank_rows,
            }

        cached = self._trust_cache[cache_key]
        if bank_id is not None:
            matched = [r for r in cached["banks"] if r["bank_id"] == bank_id]
            if not matched:
                raise LookupError(f"unknown bank_id: {bank_id}")
            return {**cached, "banks": matched}
        return cached

    # ------------------------------------------------------------------ anomaly detection & diagnosis (Feature B + Feature 1)
    def _backtest_h1_window(
        self,
        p: pd.DataFrame,
        cal: pd.DataFrame,
        dec: pd.DataFrame,
        win_start: pd.Timestamp,
        win_end: pd.Timestamp,
        inclusive_start: bool = True,
        actual_series: pd.Series | None = None,
    ) -> pd.DataFrame:
        raw = self._raw_with(cal, dec)
        X = fl.build_features(p, raw, self.spec, 1)
        X["days_since_launch"] = ((p.ts - p.launch.clip(lower=self.train_start)).dt.total_seconds() / 86400).astype(np.float32)
        info = self.manifest["horizons"]["+1h"]
        X = X[info["feature_columns"]]

        act_src = p.y if actual_series is None else actual_series
        p_ts = pd.to_datetime(p.ts, utc=True).dt.tz_convert(TZ)
        start_cmp = (p_ts >= win_start) if inclusive_start else (p_ts > win_start)
        win_mask = start_cmp & (p_ts <= win_end) & act_src.notna()
        if not win_mask.any():
            return pd.DataFrame(columns=["ts", "bank_id", "channel", "actual", "p10", "p50", "p90", "kind"])

        Xw = X[win_mask.values]
        seeds = info["lightgbm_seed_bag"]
        s0 = seeds[0]
        pred = {(q, s): np.expm1(self.models[1][(q, s)].predict(Xw)) for q in fl.QUANTILES for s in seeds}
        p50 = np.clip(np.mean([pred[(0.5, s)] for s in seeds], axis=0), 0, None)
        shift = np.log1p(p50) - np.log1p(np.clip(pred[(0.5, s0)], 0, None))
        ch = p.channel[win_mask].astype(str).values
        off = pd.Series(ch).map(info["cqr_offsets_log1p"]).fillna(0).values
        p10 = np.expm1(np.log1p(np.clip(pred[(0.1, s0)], 0, None)) + shift - off)
        p90 = np.expm1(np.log1p(np.clip(pred[(0.9, s0)], 0, None)) + shift + off)
        p10, p90 = np.minimum(np.clip(p10, 0, None), p50), np.maximum(p90, p50)

        y = act_src[win_mask].astype(float).values
        log_y = np.log1p(np.clip(y, 0, None))
        is_drop = (p50 >= ANOMALY_MIN_P50) & (log_y < np.log1p(p10) - ANOMALY_MARGIN_LOG1P)
        is_surge = (p50 >= ANOMALY_MIN_P50) & (log_y > np.log1p(p90) + ANOMALY_MARGIN_LOG1P)
        kind_arr = np.where(is_drop, "unexpected drop", np.where(is_surge, "unexpected surge", ""))

        df = pd.DataFrame({
            "ts": p_ts[win_mask].values,
            "bank_id": p.bank_id[win_mask].astype(str).values,
            "channel": ch,
            "actual": y,
            "p10": p10,
            "p50": p50,
            "p90": p90,
            "kind": kind_arr,
        }).sort_values(["bank_id", "channel", "ts"]).reset_index(drop=True)
        df["ts"] = pd.to_datetime(df.ts, utc=True).dt.tz_convert(TZ)
        return df

    @staticmethod
    def _classify_cluster_scope(banks_aff: list[str], chans_aff: list[str], total_banks: int) -> tuple[str, str]:
        n_banks = len(banks_aff)
        n_chans = len(chans_aff)
        bank_share = n_banks / max(total_banks, 1)
        if bank_share >= DIAG_NETWORK_BANK_SHARE and n_chans >= 2:
            scope = "Network-wide"
            summary = "Most banks and channels are affected together — likely a central switch issue"
        elif n_chans == 1 and bank_share >= DIAG_ONE_CHANNEL_BANK_SHARE:
            scope = "One channel"
            summary = f"Only {chans_aff[0]} across multiple banks is affected — likely {chans_aff[0]} channel infrastructure"
        elif n_banks == 1 and n_chans >= DIAG_ONE_BANK_MIN_CHANNELS:
            scope = "One bank"
            summary = f"Multiple channels at {banks_aff[0]} ({', '.join(chans_aff)}) are affected — likely that bank's system or link"
        elif n_banks == 1 and n_chans == 1:
            scope = "One bank, one channel"
            summary = f"Only {banks_aff[0]} {chans_aff[0]} is affected — likely a local channel or link issue"
        elif bank_share >= DIAG_ONE_CHANNEL_BANK_SHARE and n_chans >= 2:
            scope = "Network-wide"
            summary = "Multiple banks and channels are affected together — likely a shared switch or network issue"
        else:
            scope = "One channel" if n_chans == 1 else "One bank"
            summary = (
                f"Only {chans_aff[0]} across affected banks has an anomaly"
                if n_chans == 1
                else f"Multiple channels at {banks_aff[0]} are affected"
            )
        return scope, summary

    def detect_anomalies(
        self,
        cal: pd.DataFrame,
        dec: pd.DataFrame,
        panel_override: pd.DataFrame | None = None,
        window_hours: int = 24,
        end_ts: str | pd.Timestamp | None = None,
    ) -> list[dict]:
        p = self.panel if panel_override is None else panel_override
        end_ref = self.origin if end_ts is None else self._parse_tz(end_ts)
        win_start = end_ref - pd.Timedelta(hours=window_hours)
        df = self._backtest_h1_window(p, cal, dec, win_start, end_ref, inclusive_start=False)
        if df.empty:
            return []

        raw_segments: list[dict] = []
        for (bank_id_val, ch_val), grp in df.groupby(["bank_id", "channel"]):
            grp = grp.sort_values("ts").reset_index(drop=True)
            i = 0
            while i < len(grp):
                k = grp.loc[i, "kind"]
                if not k:
                    i += 1
                    continue
                j = i
                while j + 1 < len(grp) and grp.loc[j + 1, "kind"] == k and (grp.loc[j + 1, "ts"] - grp.loc[j, "ts"]) <= pd.Timedelta(hours=1):
                    j += 1
                seg = grp.iloc[i : j + 1]
                mean_act = float(seg.actual.mean())
                mean_p50 = float(seg.p50.mean())
                mean_p90 = float(seg.p90.mean())
                gap_pct = ((mean_act - mean_p50) / mean_p50 * 100.0) if mean_p50 > 0 else 0.0
                start_t = seg.ts.min()
                end_t = seg.ts.max() + pd.Timedelta(hours=1)
                raw_segments.append({
                    "bank_id": bank_id_val,
                    "channel": ch_val,
                    "alert_type": k,
                    "start_t": start_t,
                    "end_t": end_t,
                    "n_hrs": len(seg),
                    "mean_act": mean_act,
                    "mean_p50": mean_p50,
                    "mean_p90": mean_p90,
                    "sum_act": float(seg.actual.sum()),
                    "sum_p50": float(seg.p50.sum()),
                    "gap_pct": gap_pct,
                })
                i = j + 1

        if not raw_segments:
            return []

        total_banks = max(int(p.bank_id.astype(str).nunique()), 1)
        # Cluster overlapping segments (overlap or <= 1h gap) of the same alert_type to diagnose scope
        seg_meta: dict[int, tuple[str, str, int, int]] = {}
        for kind_val in sorted({s["alert_type"] for s in raw_segments}):
            idxs = sorted([idx for idx, s in enumerate(raw_segments) if s["alert_type"] == kind_val], key=lambda idx: raw_segments[idx]["start_t"])
            clusters: list[list[int]] = []
            for idx in idxs:
                seg = raw_segments[idx]
                placed = False
                for cl in clusters:
                    cl_start = min(raw_segments[c]["start_t"] for c in cl)
                    cl_end = max(raw_segments[c]["end_t"] for c in cl)
                    if seg["start_t"] <= cl_end + pd.Timedelta(hours=1) and seg["end_t"] >= cl_start - pd.Timedelta(hours=1):
                        cl.append(idx)
                        placed = True
                        break
                if not placed:
                    clusters.append([idx])
            for cl in clusters:
                banks_aff = sorted({raw_segments[c]["bank_id"] for c in cl})
                chans_aff = sorted({raw_segments[c]["channel"] for c in cl})
                scope, summary = self._classify_cluster_scope(banks_aff, chans_aff, total_banks)
                for c in cl:
                    seg_meta[c] = (scope, summary, len(banks_aff), len(chans_aff))

        incidents: list[dict] = []
        for idx, seg in enumerate(raw_segments):
            k = seg["alert_type"]
            start_t = seg["start_t"]
            end_t = seg["end_t"]
            n_hrs = seg["n_hrs"]
            mean_act = seg["mean_act"]
            mean_p50 = seg["mean_p50"]
            mean_p90 = seg["mean_p90"]
            gap_pct = seg["gap_pct"]
            scope, scope_summary, n_banks_aff, n_chans_aff = seg_meta[idx]
            label_title = "Unexpected drop — possible outage" if k == "unexpected drop" else "Unexpected surge"
            prio = "high" if scope in ("Network-wide", "One bank") or (k == "unexpected drop" and gap_pct <= -45) or abs(gap_pct) >= 60 or n_hrs >= 2 else "medium"
            incidents.append({
                "bank_id": seg["bank_id"],
                "channel": seg["channel"],
                "alert_type": k,
                "priority": prio,
                "horizon_h": 0,
                "peak_hour": start_t.isoformat(),
                "incident_end": end_t.isoformat(),
                "incident_scope": scope,
                "scope_summary": scope_summary,
                "banks_affected_count": n_banks_aff,
                "channels_affected_count": n_chans_aff,
                "forecast_p50": round(mean_p50, 1),
                "forecast_p90": round(mean_p90, 1),
                "normal_level": round(mean_act, 1),
                "peak_probability": None,
                "expected_volume": round(seg["sum_p50"], 1),
                "actual_volume": round(seg["sum_act"], 1),
                "gap_pct": round(gap_pct, 1),
                "message": (
                    f"{label_title} ({scope}) — {seg['bank_id']} {seg['channel']}, {start_t:%a %d %b %H:%M}–{end_t:%H:%M} ({n_hrs} h): "
                    f"actual {mean_act:,.0f} vs expected {mean_p50:,.0f} tx/h ({gap_pct:+.1f}%)"
                ),
                "reason": (
                    f"{scope_summary}. Actual volume stayed outside the +1 h forecast range by more than {ANOMALY_MARGIN_LOG1P:.2f} log1p units "
                    f"for {n_hrs} consecutive hour(s) (expected {mean_p50:,.0f}, actual {mean_act:,.0f} tx/h)."
                ),
                "suggested_action": (
                    "Verify channel gateway health and switch logs for a possible outage or degraded link."
                    if k == "unexpected drop"
                    else "Verify unexpected traffic spike against unscheduled merchant campaigns or batch reruns."
                ),
            })
        return incidents

    def _get_full_panel(self) -> pd.DataFrame:
        if self._full_panel_cache is None:
            self._full_panel_cache = fl.build_panel(self.raw)
        return self._full_panel_cache

    def validate_historical_outages(self, cal: pd.DataFrame, dec: pd.DataFrame) -> dict:
        pl = self.raw["peak_labels_train"]
        inc = pl[pl.label_type == "incident_baisse"].copy()
        if inc.empty:
            return {"labeled_rows": 0, "detected_rows": 0, "windows": []}
        inc["s"] = pd.to_datetime(inc.start_datetime, utc=True).dt.tz_convert(TZ).dt.floor("h")
        inc["e"] = pd.to_datetime(inc.end_datetime, utc=True).dt.tz_convert(TZ).dt.floor("h")
        full = self._get_full_panel()
        full_ts = pd.to_datetime(full.ts, utc=True).dt.tz_convert(TZ)

        results = []
        for s_dt, e_dt in sorted({(r.s, r.e) for r in inc.itertuples()}):
            p_slice = full[(full_ts >= s_dt - pd.Timedelta(days=36)) & (full_ts <= e_dt)].copy()
            df = self._backtest_h1_window(p_slice, cal, dec, s_dt, e_dt, inclusive_start=True)
            win_rows = inc[(inc.s == s_dt) & (inc.e == e_dt)]
            for r in win_rows.itertuples():
                sub = df[df.channel == r.channel]
                if pd.notna(r.bank_id):
                    sub = sub[sub.bank_id == str(r.bank_id)]
                det = sub[sub.kind == "unexpected drop"]
                delay_h = int((det.ts.min() - r.s).total_seconds() // 3600) if not det.empty else None
                results.append({
                    "label_id": str(r.label_id),
                    "bank_id": None if pd.isna(r.bank_id) else str(r.bank_id),
                    "channel": str(r.channel),
                    "start": r.s.isoformat(),
                    "end": r.e.isoformat(),
                    "detected": not det.empty,
                    "detection_delay_h": delay_h,
                    "detected_hours": int(len(det)),
                })
        return {
            "labeled_rows": len(results),
            "detected_rows": sum(1 for x in results if x["detected"]),
            "distinct_windows": len({(x["start"], x["end"]) for x in results}),
            "detected_windows": len({(x["start"], x["end"]) for x in results if x["detected"]}),
            "windows": results,
        }

    # ------------------------------------------------------------------ stress map (Feature C)
    def stress_map(
        self,
        fc: Forecast,
        banks: pd.DataFrame,
        dec: pd.DataFrame,
        cal: pd.DataFrame,
        bank_id: str | None = None,
    ) -> dict:
        banks_df = banks.copy()
        if bank_id is not None:
            banks_df = banks_df[banks_df.bank_id == bank_id]
            if banks_df.empty:
                raise LookupError(f"unknown bank_id: {bank_id}")

        bw = (
            fc.frame.groupby(["bank_id", "ts"], as_index=False)
            .agg(p50=("p50", "sum"), p90=("p90", "sum"), horizon_h=("horizon_h", "first"))
            .sort_values(["bank_id", "ts"])
        )
        bw["ts"] = pd.to_datetime(bw.ts, utc=True).dt.tz_convert(TZ)

        dec_app = dec[dec.validation_status == "approuvé"].copy() if len(dec) else dec
        cal_act = cal[cal.validation_status != "proposé"].copy() if len(cal) else cal
        dec_items = [
            (str(r.bank_id), self._parse_tz(r.start_datetime), self._parse_tz(r.end_datetime), str(r.title))
            for r in dec_app.itertuples()
        ]
        cal_items = [
            (self._parse_tz(r.start_datetime), self._parse_tz(r.end_datetime), str(r.title))
            for r in cal_act.itertuples()
        ]

        bank_rows = []
        hours_meta: list[dict] = []
        for b in banks_df.itertuples():
            cap = float(b.capacity_tx_per_hour) if not pd.isna(b.capacity_tx_per_hour) else 0.0
            if cap <= 0:
                continue
            g = bw[bw.bank_id == b.bank_id].sort_values("ts")
            if g.empty:
                continue
            if not hours_meta:
                hours_meta = [{"ts": r.ts.isoformat(), "horizon_h": int(r.horizon_h)} for r in g.itertuples()]

            b_dec = [(s, e, t) for bid, s, e, t in dec_items if bid == b.bank_id]
            cells = []
            for r in g.itertuples():
                ev_names = [t for s, e, t in b_dec if s <= r.ts <= e] + [t for s, e, t in cal_items if s <= r.ts <= e]
                cells.append({
                    "ts": r.ts.isoformat(),
                    "horizon_h": int(r.horizon_h),
                    "p50": round(float(r.p50), 1),
                    "p90": round(float(r.p90), 1),
                    "share_p50": round(float(r.p50) / cap, 4),
                    "share_p90": round(float(r.p90) / cap, 4),
                    "events": list(dict.fromkeys(ev_names))[:4],
                })
            bank_rows.append({
                "bank_id": str(b.bank_id),
                "bank_name": str(b.bank_name),
                "capacity_tx_per_hour": round(cap, 1),
                "max_share_p50": round(max(c["share_p50"] for c in cells), 4),
                "max_share_p90": round(max(c["share_p90"] for c in cells), 4),
                "hours": cells,
            })

        return {"origin": fc.origin.isoformat(), "hours": hours_meta, "banks": bank_rows}

    # ------------------------------------------------------------------ maintenance slot advisor (Feature 2)
    def maintenance_advice(
        self,
        fc: Forecast,
        banks: pd.DataFrame,
        dec: pd.DataFrame,
        cal: pd.DataFrame,
        bank_id: str,
        channel: str | None = None,
        start: str | None = None,
        end: str | None = None,
        duration_h: int | None = None,
    ) -> dict:
        bank_row = banks[banks.bank_id == bank_id]
        if bank_row.empty:
            raise LookupError(f"unknown bank_id: {bank_id}")
        cap = float(bank_row.iloc[0].capacity_tx_per_hour)
        if channel is not None and channel != "ALL" and channel not in fl.CHANNELS:
            raise ValueError(f"channel must be one of {fl.CHANNELS} or ALL")

        req_start = self._parse_tz(start) if start else None
        req_end = self._parse_tz(end) if end else None
        if req_start is not None and req_end is not None and req_end < req_start:
            raise ValueError("end must be on or after start")

        if duration_h is not None:
            dur = max(1, min(72, int(duration_h)))
        elif req_start is not None and req_end is not None:
            span_h = int(np.ceil((req_end - req_start).total_seconds() / 3600.0))
            dur = max(1, min(72, span_h if span_h > 0 else 2))
        else:
            dur = 2

        f_bank = fc.frame[fc.frame.bank_id == bank_id].copy()
        if f_bank.empty:
            raise LookupError(f"no forecast rows for {bank_id}")
        f_bank["ts"] = pd.to_datetime(f_bank.ts, utc=True).dt.tz_convert(TZ)

        bw = (
            f_bank.groupby("ts", as_index=False)
            .agg(bw_p50=("p50", "sum"), bw_p90=("p90", "sum"), bw_peak=("expected_peak", "any"))
            .sort_values("ts")
            .reset_index(drop=True)
        )
        if channel is not None and channel != "ALL":
            f_ch = f_bank[f_bank.channel == channel].sort_values("ts").reset_index(drop=True)
            if f_ch.empty:
                raise LookupError(f"no forecast series for {bank_id} {channel}")
            grid = bw.merge(f_ch[["ts", "p50", "p90", "expected_peak"]], on="ts", how="inner").sort_values("ts").reset_index(drop=True)
        else:
            grid = bw.rename(columns={"bw_p50": "p50", "bw_p90": "p90", "bw_peak": "expected_peak"}).copy()
            grid["bw_p90"] = grid["p90"]

        # Active approved declared events for this bank (+ channel if filtered) and active calendar events
        dec_app = dec[(dec.validation_status == "approuvé") & (dec.bank_id == bank_id)].copy() if len(dec) else dec
        dec_items = []
        for r in dec_app.itertuples():
            ch_list = [c.strip() for c in str(r.channels_concerned).split(",") if c.strip()]
            if channel is None or channel == "ALL" or channel in ch_list:
                dec_items.append((self._parse_tz(r.start_datetime), self._parse_tz(r.end_datetime), str(r.title)))
        cal_act = cal[cal.validation_status != "proposé"].copy() if len(cal) else cal
        cal_items = []
        for r in cal_act.itertuples():
            ch_list = [c.strip() for c in str(r.channels_concerned).split(",") if c.strip()]
            if channel is None or channel == "ALL" or not ch_list or channel in ch_list:
                cal_items.append((self._parse_tz(r.start_datetime), self._parse_tz(r.end_datetime), str(r.title)))

        ts_list = list(grid["ts"])
        grid["has_dec_event"] = [any(s <= t <= e for s, e, _ in dec_items) for t in ts_list]
        grid["has_cal_event"] = [any(s <= t <= e for s, e, _ in cal_items) for t in ts_list]

        def _overlapping_names(w_start: pd.Timestamp, w_end_excl: pd.Timestamp) -> list[str]:
            w_end_incl = w_end_excl - pd.Timedelta(seconds=1)
            names = [t for s, e, t in dec_items if s <= w_end_incl and e >= w_start]
            names += [t for s, e, t in cal_items if s <= w_end_incl and e >= w_start]
            return list(dict.fromkeys(names))[:6]

        requested_info = None
        req_p90_ref = None
        if req_start is not None:
            eff_end = req_end if (req_end is not None and req_end > req_start) else (req_start + pd.Timedelta(hours=dur))
            mask = (grid.ts >= req_start.floor("h")) & (grid.ts < eff_end)
            if not mask.any() and eff_end <= req_start + pd.Timedelta(hours=1):
                mask = grid.ts == req_start.floor("h")
            if mask.any():
                sub = grid[mask]
                req_p90 = float(sub.p90.sum())
                req_p50 = float(sub.p50.sum())
                req_p90_ref = req_p90
                max_cap_pct = round(float(sub.bw_p90.max()) / cap * 100.0, 1) if cap > 0 else 0.0
                has_peak = bool(sub.expected_peak.any())
                ev_names = _overlapping_names(req_start, eff_end)
                reasons = []
                if has_peak:
                    reasons.append("overlaps an expected volume peak")
                if ev_names:
                    reasons.append(f"overlaps {ev_names[0]}")
                if max_cap_pct >= 80.0:
                    reasons.append(f"reaches {max_cap_pct:.0f}% of capacity")
                warning = (
                    f"Heads up: this slot {' and '.join(reasons)}."
                    if reasons
                    else None
                )
                requested_info = {
                    "in_horizon": True,
                    "start": req_start.isoformat(),
                    "end": eff_end.isoformat(),
                    "hours_matched": int(len(sub)),
                    "p50_sum": round(req_p50, 1),
                    "p90_sum": round(req_p90, 1),
                    "max_capacity_pct": max_cap_pct,
                    "has_expected_peak": has_peak,
                    "overlapping_events": ev_names,
                    "warning": warning,
                }
            else:
                requested_info = {
                    "in_horizon": False,
                    "start": req_start.isoformat(),
                    "end": eff_end.isoformat(),
                    "hours_matched": 0,
                    "p50_sum": None,
                    "p90_sum": None,
                    "max_capacity_pct": None,
                    "has_expected_peak": False,
                    "overlapping_events": _overlapping_names(req_start, eff_end),
                    "warning": None,
                    "note": "Requested dates are outside the next 7 days; quieter slots below are computed across the next 168 hours.",
                }

        # Slide duration_h window across the 168h horizon to find 3 quietest non-overlapping slots
        def _collect_candidates(avoid_cal: bool) -> list[dict]:
            cands = []
            n = len(grid)
            for k in range(0, n - dur + 1):
                win = grid.iloc[k : k + dur]
                # Ensure contiguous hourly steps
                if int((win.ts.iloc[-1] - win.ts.iloc[0]).total_seconds() // 3600) != dur - 1:
                    continue
                if win.expected_peak.any() or win.has_dec_event.any():
                    continue
                if avoid_cal and win.has_cal_event.any():
                    continue
                cands.append({
                    "k": k,
                    "start": win.ts.iloc[0].isoformat(),
                    "end": (win.ts.iloc[-1] + pd.Timedelta(hours=1)).isoformat(),
                    "duration_h": dur,
                    "p50_sum": round(float(win.p50.sum()), 1),
                    "p90_sum": round(float(win.p90.sum()), 1),
                    "max_capacity_pct": round(float(win.bw_p90.max()) / cap * 100.0, 1) if cap > 0 else 0.0,
                })
            cands.sort(key=lambda c: (c["p90_sum"], c["max_capacity_pct"]))
            return cands

        candidates = _collect_candidates(avoid_cal=True)
        if len(candidates) < 3:
            seen_k = {c["k"] for c in candidates}
            for c in _collect_candidates(avoid_cal=False):
                if c["k"] not in seen_k:
                    candidates.append(c)
                    seen_k.add(c["k"])

        # Fallback baseline for relative % comparison when requested slot is outside horizon
        avg_slot_p90 = float(grid.p90.mean()) * dur if not grid.empty else 0.0
        bench_p90 = req_p90_ref if (req_p90_ref is not None and req_p90_ref > 0) else avg_slot_p90

        suggestions = []
        used_indices: set[int] = set()
        for c in candidates:
            idxs = set(range(c["k"], c["k"] + dur))
            if idxs & used_indices:
                continue
            used_indices |= idxs
            vs_pct = round((c["p90_sum"] - bench_p90) / bench_p90 * 100.0, 1) if bench_p90 > 0 else None
            suggestions.append({
                "start": c["start"],
                "end": c["end"],
                "duration_h": dur,
                "p50_sum": c["p50_sum"],
                "p90_sum": c["p90_sum"],
                "max_capacity_pct": c["max_capacity_pct"],
                "vs_requested_pct": vs_pct,
                "comparison_base": "requested" if (req_p90_ref is not None and req_p90_ref > 0) else "7d_average",
            })
            if len(suggestions) >= 3:
                break

        return {
            "bank_id": bank_id,
            "channel": channel or "ALL",
            "duration_h": dur,
            "origin": fc.origin.isoformat(),
            "capacity_tx_per_hour": round(cap, 1),
            "requested": requested_info,
            "suggestions": suggestions,
        }

    # ------------------------------------------------------------------ outage impact report (Feature 3)
    def _compute_catchup_stats(self, cal: pd.DataFrame, dec: pd.DataFrame) -> dict:
        if self._catchup_stats is not None:
            return self._catchup_stats

        pl = self.raw["peak_labels_train"]
        inc = pl[pl.label_type == "incident_baisse"].copy()
        if inc.empty:
            self._catchup_stats = {
                "available": False,
                "outages_analyzed": 0,
                "reason": "No historical outages are labelled in the dataset to calibrate a catch-up wave.",
            }
            return self._catchup_stats

        inc["s"] = pd.to_datetime(inc.start_datetime, utc=True).dt.tz_convert(TZ).dt.floor("h")
        inc["e"] = pd.to_datetime(inc.end_datetime, utc=True).dt.tz_convert(TZ).dt.floor("h")
        full = self._get_full_panel()
        full_ts = pd.to_datetime(full.ts, utc=True).dt.tz_convert(TZ)

        ratios: list[float] = []
        extra_durations: list[int] = []
        peak_offsets: list[int] = []
        for s_dt, e_dt in sorted({(r.s, r.e) for r in inc.itertuples()}):
            p_slice = full[(full_ts >= s_dt - pd.Timedelta(days=36)) & (full_ts <= e_dt + pd.Timedelta(hours=4))].copy()
            df = self._backtest_h1_window(p_slice, cal, dec, s_dt, e_dt + pd.Timedelta(hours=4), inclusive_start=True)
            win_rows = inc[(inc.s == s_dt) & (inc.e == e_dt)]
            for r in win_rows.itertuples():
                ch_df = df[df.channel == r.channel]
                if pd.notna(r.bank_id):
                    ch_df = ch_df[ch_df.bank_id == str(r.bank_id)]
                dur_df = ch_df[(ch_df.ts >= r.s) & (ch_df.ts <= r.e)]
                aft_df = ch_df[(ch_df.ts > r.e) & (ch_df.ts <= r.e + pd.Timedelta(hours=4))]
                lost = float((dur_df.p50 - dur_df.actual).clip(lower=0).sum())
                if lost <= 0 or aft_df.empty:
                    continue
                aft_by_h = aft_df.groupby("ts", as_index=False).agg(actual=("actual", "sum"), p50=("p50", "sum")).sort_values("ts")
                aft_by_h["extra"] = (aft_by_h.actual - aft_by_h.p50).clip(lower=0)
                extra = float(aft_by_h.extra.sum())
                ratios.append(extra / lost)
                pos_hours = int((aft_by_h.extra > 0).sum())
                if pos_hours > 0:
                    extra_durations.append(pos_hours)
                    top_ts = aft_by_h.loc[aft_by_h.extra.idxmax(), "ts"]
                    peak_offsets.append(max(1, int((top_ts - r.e).total_seconds() // 3600)))

        if len(ratios) < 3:
            self._catchup_stats = {
                "available": False,
                "outages_analyzed": len(ratios),
                "reason": "Too few historical outages with observed recovery hours to estimate a catch-up wave reliably.",
            }
            return self._catchup_stats

        med_ratio = float(np.median(ratios))
        med_dur = max(1, int(round(float(np.median(extra_durations))))) if extra_durations else 2
        med_peak_off = max(1, int(round(float(np.median(peak_offsets))))) if peak_offsets else 1
        self._catchup_stats = {
            "available": True,
            "outages_analyzed": len(ratios),
            "distinct_windows": int(len({(r.s, r.e) for r in inc.itertuples()})),
            "median_ratio": round(med_ratio, 3),
            "min_ratio": round(float(np.min(ratios)), 3),
            "max_ratio": round(float(np.max(ratios)), 3),
            "median_duration_h": med_dur,
            "median_peak_offset_h": med_peak_off,
            "post_window_hours": 4,
        }
        return self._catchup_stats

    def outage_impact(
        self,
        cal: pd.DataFrame,
        dec: pd.DataFrame,
        banks: pd.DataFrame,
        bank_id: str,
        start: str,
        end: str,
        channel: str | None = None,
        panel_override: pd.DataFrame | None = None,
    ) -> dict:
        bank_row = banks[banks.bank_id == bank_id]
        if bank_row.empty:
            raise LookupError(f"unknown bank_id: {bank_id}")
        cap = float(bank_row.iloc[0].capacity_tx_per_hour)
        if channel is not None and channel != "ALL" and channel not in fl.CHANNELS:
            raise ValueError(f"channel must be one of {fl.CHANNELS} or ALL")

        start_ts = self._parse_tz(start).floor("h")
        end_ts = self._parse_tz(end).floor("h")
        if end_ts < start_ts:
            raise ValueError("end must be on or after start")
        # Treat [start_ts, end_ts) as outage hours when end_ts > start_ts; single hour if equal
        last_outage_ts = (end_ts - pd.Timedelta(hours=1)) if end_ts > start_ts else start_ts
        chart_start = start_ts - pd.Timedelta(hours=2)
        chart_end = last_outage_ts + pd.Timedelta(hours=4)

        if panel_override is not None:
            p_src = panel_override
        else:
            p_src_ts = pd.to_datetime(self.panel.ts, utc=True).dt.tz_convert(TZ)
            if chart_start >= p_src_ts.min() + pd.Timedelta(days=35) and chart_end <= self.origin:
                p_src = self.panel
            else:
                full = self._get_full_panel()
                full_ts = pd.to_datetime(full.ts, utc=True).dt.tz_convert(TZ)
                p_src = full[(full_ts >= chart_start - pd.Timedelta(days=36)) & (full_ts <= chart_end)].copy()

        # Mask crashed actuals inside the outage window before building lag features (same rule as forecast_lib outage masking)
        # so multi-hour counterfactual P50/P10/P90 forecasts do not treat the outage crash itself as a new baseline.
        p_feat = p_src.copy()
        p_feat_ts = pd.to_datetime(p_feat.ts, utc=True).dt.tz_convert(TZ)
        mask_out = (p_feat.bank_id.astype(str) == bank_id) & (p_feat_ts >= start_ts) & (p_feat_ts <= last_outage_ts)
        if channel and channel != "ALL":
            mask_out &= (p_feat.channel.astype(str) == channel)
        p_feat.loc[mask_out, "y"] = np.nan

        df = self._backtest_h1_window(
            p_feat, cal, dec, chart_start, chart_end, inclusive_start=True, actual_series=p_src["y"]
        )
        df_bank = df[df.bank_id == bank_id].copy()
        target_df = df_bank[df_bank.channel == channel].copy() if (channel and channel != "ALL") else df_bank.copy()

        outage_mask = (target_df.ts >= start_ts) & (target_df.ts <= last_outage_ts)
        if target_df.empty or not outage_mask.any():
            return {
                "bank_id": bank_id,
                "channel": channel or "ALL",
                "start": start_ts.isoformat(),
                "end": (last_outage_ts + pd.Timedelta(hours=1)).isoformat(),
                "available": False,
                "reason": "Outage impact report is available once actual volumes for this window are loaded.",
            }

        hourly_target = (
            target_df.groupby("ts", as_index=False)
            .agg(actual=("actual", "sum"), p10=("p10", "sum"), p50=("p50", "sum"), p90=("p90", "sum"))
            .sort_values("ts")
            .reset_index(drop=True)
        )
        hourly_bw = (
            df_bank.groupby("ts", as_index=False)
            .agg(bw_p50=("p50", "sum"))
            .sort_values("ts")
            .reset_index(drop=True)
        )
        hourly = hourly_target.merge(hourly_bw, on="ts", how="left")

        out_df = hourly[(hourly.ts >= start_ts) & (hourly.ts <= last_outage_ts)]
        lost_p50 = float((out_df.p50 - out_df.actual).clip(lower=0).sum())
        lost_p10 = float((out_df.p10 - out_df.actual).clip(lower=0).sum())
        lost_p90 = float((out_df.p90 - out_df.actual).clip(lower=0).sum())
        expected_sum = float(out_df.p50.sum())
        actual_sum = float(out_df.actual.sum())

        # Average ticket DZD from raw dataset (only if amount_dzd exists and has valid values)
        tx = self.raw["transactions_hourly_train"]
        avg_ticket = None
        var_p50 = var_p10 = var_p90 = None
        if "amount_dzd" in tx.columns:
            tx_sub = tx[tx.bank_id == bank_id]
            if channel and channel != "ALL":
                tx_sub = tx_sub[tx_sub.channel == channel]
            tx_valid = tx_sub[tx_sub.amount_dzd.notna() & (tx_sub.tx_count > 0)]
            tot_cnt = float(tx_valid.tx_count.sum())
            if tot_cnt > 0:
                avg_ticket = round(float(tx_valid.amount_dzd.sum()) / tot_cnt, 2)
                var_p50 = round(lost_p50 * avg_ticket, 0)
                var_p10 = round(lost_p10 * avg_ticket, 0)
                var_p90 = round(lost_p90 * avg_ticket, 0)

        catchup_cal = self._compute_catchup_stats(cal, dec)
        catchup_out: dict = {
            "available": bool(catchup_cal.get("available")) and lost_p50 > 0,
            "outages_analyzed": catchup_cal.get("outages_analyzed", 0),
            "distinct_windows": catchup_cal.get("distinct_windows", 0),
        }
        if catchup_cal.get("available") and lost_p50 > 0:
            med_ratio = catchup_cal["median_ratio"]
            dur_h = catchup_cal["median_duration_h"]
            est_catchup = round(lost_p50 * med_ratio)
            # Peak post-outage hour estimate: post-outage bank baseline P50 + catch-up distributed over recovery duration
            aft_bw = hourly[hourly.ts > last_outage_ts]
            base_post_bw = float(aft_bw.bw_p50.max()) if not aft_bw.empty else float(hourly.bw_p50.mean())
            peak_recovery_bw = base_post_bw + (est_catchup / max(dur_h, 1))
            est_peak_cap_pct = round(peak_recovery_bw / cap * 100.0, 1) if cap > 0 else None
            catchup_out.update({
                "median_ratio": med_ratio,
                "estimated_extra_tx": est_catchup,
                "estimated_duration_h": dur_h,
                "estimated_peak_hour_offset_h": catchup_cal["median_peak_offset_h"],
                "estimated_post_outage_capacity_pct": est_peak_cap_pct,
                "note": (
                    f"Based on {catchup_cal['outages_analyzed']} labelled historical outage series "
                    f"({catchup_cal['distinct_windows']} windows), median post-outage catch-up equals {med_ratio:.2f}x lost volume."
                ),
            })
        else:
            catchup_out["note"] = catchup_cal.get(
                "reason",
                "No measurable transaction drop during this window to project a catch-up wave.",
            )

        series = []
        for r in hourly.itertuples():
            phase = "outage" if (start_ts <= r.ts <= last_outage_ts) else ("before" if r.ts < start_ts else "after")
            series.append({
                "time": r.ts.isoformat(),
                "phase": phase,
                "actual": round(float(r.actual), 1),
                "expected_p50": round(float(r.p50), 1),
                "expected_p10": round(float(r.p10), 1),
                "expected_p90": round(float(r.p90), 1),
            })

        lost_round = int(round(lost_p50))
        if catchup_out.get("available"):
            cap_part = (
                f", peaking near {catchup_out['estimated_post_outage_capacity_pct']:.0f}% of capacity"
                if catchup_out.get("estimated_post_outage_capacity_pct") is not None
                else ""
            )
            summary = (
                f"About {lost_round:,} transactions not processed during this window; "
                f"expect a catch-up wave of about {catchup_out['estimated_extra_tx']:,} extra transactions "
                f"over the next {catchup_out['estimated_duration_h']} hour(s){cap_part}."
            )
        else:
            summary = f"About {lost_round:,} transactions not processed during this window."

        return {
            "available": True,
            "bank_id": bank_id,
            "bank_name": str(bank_row.iloc[0].bank_name),
            "channel": channel or "ALL",
            "start": start_ts.isoformat(),
            "end": (last_outage_ts + pd.Timedelta(hours=1)).isoformat(),
            "hours_in_window": int(len(out_df)),
            "capacity_tx_per_hour": round(cap, 1),
            "expected_tx_p50": round(expected_sum, 1),
            "actual_tx": round(actual_sum, 1),
            "transactions_lost": round(lost_p50, 1),
            "transactions_lost_p10": round(lost_p10, 1),
            "transactions_lost_p90": round(lost_p90, 1),
            "avg_ticket_dzd": avg_ticket,
            "value_at_risk_dzd": var_p50,
            "value_at_risk_p10_dzd": var_p10,
            "value_at_risk_p90_dzd": var_p90,
            "catchup": catchup_out,
            "summary": summary,
            "hours": series,
        }
