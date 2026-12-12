"""
event_lib — measuring what events do to transaction volumes.

Core idea: an event's effect is only measurable against a *counterfactual* — what the series would
have done without it. For every series-hour we estimate that counterfactual as the median of the same
hour-of-week in the 10 weeks before and the 10 weeks after (symmetric, so a linear trend cancels out),
using only "clean" hours: no event listing that channel (±24 h buffer), no peak label, no outage.
(Events do not move the channels they do not list — measured in the notebook — so only listed channels
are masked; masking everything would leave < 15 % of hours as 'normal'.)

    uplift(event, bank, channel) = Σ actual / Σ counterfactual   over the event's hours
    hourly log-ratio  lr = log((y + 1) / (b + 1))                 (≈ % deviation, symmetric)

Everything here is pure pandas/numpy and reusable by the backend (e.g. the uplift priors table).
"""
from __future__ import annotations

import numpy as np
import pandas as pd

CHANNELS = ["GAB", "MOBILE", "ECOMMERCE", "TPE", "GUICHET"]
BANKS = ["BNK_01", "BNK_02", "BNK_03", "BNK_04", "BNK_05"]
IMPACT_LEVEL = {"faible": 1, "moyen": 2, "élevé": 3}
STATUS_WEIGHT = {"confirmé": 1.0, "estimé": 0.5, "proposé": 0.0}
REGIONAL_DAMPING = 0.3
PRE_BUFFER_H, POST_BUFFER_H = 24, 24          # hours around an event excluded from the baseline
BASELINE_WEEKS = tuple(range(1, 11))         # ± weeks used for the counterfactual (coverage 88 %, bias +0.3 %)
MIN_BASELINE_OBS = 3


# ----------------------------------------------------------------------------- events
def scope_regions(scope: str) -> list[str] | None:
    """Map a free-text calendar scope to bank regions. None = national."""
    if scope == "national":
        return None
    s = scope.lower()
    if "littoral" in s:
        return ["Centre", "Ouest", "Est"]
    out = [r for r, keys in {"Centre": ["centre", "alger"], "Ouest": ["ouest", "oran"],
                              "Est": ["est (", "constantine", "sétif"], "Sud": ["sud"]}.items()
           if any(k in s for k in keys)]
    return out or None


def unified_events(raw: dict) -> pd.DataFrame:
    """One row per event (calendar + declared) with a common schema."""
    banks = raw["banks"]
    footprint = {b: set(r.split(",")) for b, r in zip(banks.bank_id, banks.primary_regions)}
    cal = raw["calendar_events"].copy()
    rows = []
    for r in cal.itertuples():
        regions = scope_regions(r.scope)
        in_bank = BANKS if regions is None else [b for b in BANKS if footprint[b] & set(regions)]
        rows.append(dict(event_id=r.event_id, source="calendar", group=r.category, title=r.title,
                         start=r.start_datetime, end=r.end_datetime, scope=r.scope,
                         national=regions is None, banks=in_bank, owner_bank=None,
                         channels=r.channels_concerned.split(","), impact=r.expected_impact,
                         status=r.validation_status, created_by=r.responsible_user, known_at=r.known_at,
                         visibility="public"))
    dec = raw["declared_events"]
    for r in dec.itertuples():
        rows.append(dict(event_id=r.declared_event_id, source="declared", group=r.event_type, title=r.title,
                         start=r.start_datetime, end=r.end_datetime, scope=r.bank_id, national=False,
                         banks=[r.bank_id], owner_bank=r.bank_id, channels=r.channels_concerned.split(","),
                         impact=r.declared_impact, status=r.validation_status, created_by=r.created_by,
                         known_at=r.known_at, visibility=r.visibility))
    ev = pd.DataFrame(rows)
    ev["duration_h"] = (ev.end - ev.start).dt.total_seconds() / 3600 + 1
    ev["impact_level"] = ev.impact.map(IMPACT_LEVEL)
    return ev


def is_effective(ev: pd.Series | pd.DataFrame):
    """An event the platform should act on: calendar not 'proposé', declaration 'approuvé'."""
    return np.where(ev.source == "calendar", ev.status != "proposé", ev.status == "approuvé")


# ----------------------------------------------------------------------------- exposure
def series_index(panel: pd.DataFrame) -> dict:
    """(bank, channel) -> positional index array into the panel (panel sorted by series, ts)."""
    return {k: np.asarray(v) for k, v in
            panel.groupby(["bank_id", "channel"], observed=True).indices.items()}


def exposure(panel: pd.DataFrame, ev: pd.DataFrame, all_channels: bool = False,
             pre_h: int = 0, post_h: int = 0) -> pd.DataFrame:
    """Long table: one row per (event, bank, channel, panel row) where the event is active.
    `all_channels` also returns channels the event does not list (flag `concerned`)."""
    idx = series_index(panel)
    ts = panel.ts.values
    out = []
    for r in ev.itertuples():
        s = (r.start - pd.Timedelta(hours=pre_h)).tz_convert("UTC").tz_localize(None).to_datetime64()
        e = (r.end + pd.Timedelta(hours=post_h)).tz_convert("UTC").tz_localize(None).to_datetime64()
        for b in r.banks:
            for c in CHANNELS:
                concerned = c in r.channels
                if not (concerned or all_channels) or (b, c) not in idx:
                    continue
                ii = idx[(b, c)]
                t = ts[ii]
                sel = ii[(t >= s) & (t <= e)]
                if len(sel):
                    out.append(pd.DataFrame({"event_id": r.event_id, "bank_id": b, "channel": c,
                                             "concerned": concerned, "row": sel}))
    return pd.concat(out, ignore_index=True) if out else pd.DataFrame(
        columns=["event_id", "bank_id", "channel", "concerned", "row"])


# ----------------------------------------------------------------------------- counterfactual
def contamination_mask(panel: pd.DataFrame, ev: pd.DataFrame, labels: pd.DataFrame) -> np.ndarray:
    """True where an hour must NOT be used as 'normal': any event listing the channel, any status
    (rejected declarations still happened), within the buffer; any peak label; any outage."""
    m = np.zeros(len(panel), bool)
    ex = exposure(panel, ev, all_channels=False, pre_h=PRE_BUFFER_H, post_h=POST_BUFFER_H)
    m[ex.row.values] = True
    lab = labels.copy()
    lab_ev = pd.DataFrame({
        "event_id": lab.label_id, "start": lab.start_datetime, "end": lab.end_datetime,
        "banks": [BANKS if pd.isna(b) else [b] for b in lab.bank_id],
        "channels": [[c] for c in lab.channel]})
    exl = exposure(panel, lab_ev, pre_h=24, post_h=24)
    m[exl.row.values] = True
    m |= panel.y.isna().values
    return m


def counterfactual(panel: pd.DataFrame, mask: np.ndarray, value: str = "y",
                   keys=("bank_id", "channel")) -> pd.Series:
    """Median of the same hour-of-week over ±BASELINE_WEEKS weeks, clean hours only (needs ≥ 3).
    Rows of `panel` must be sorted by series then hour, on a complete hourly grid."""
    clean = panel[value].where(~mask)
    g = clean.groupby([panel[k] for k in keys], observed=True)
    cols = [g.shift(168 * k) for k in BASELINE_WEEKS] + [g.shift(-168 * k) for k in BASELINE_WEEKS]
    M = np.column_stack(cols)
    n = np.isfinite(M).sum(1)
    med = np.full(len(M), np.nan)
    ok = n >= MIN_BASELINE_OBS
    med[ok] = np.nanmedian(M[ok], axis=1)
    return pd.Series(med, index=panel.index, name="baseline")


def log_ratio(y, b):
    return np.log((np.asarray(y, float) + 1.0) / (np.asarray(b, float) + 1.0))


def window_uplift(panel: pd.DataFrame, ex: pd.DataFrame,
                  by=("event_id", "bank_id", "channel", "concerned")) -> pd.DataFrame:
    """Σ actual / Σ counterfactual per (event, bank, channel) over hours where both are known."""
    d = ex.copy()
    d["y"] = panel.y.values[d.row.values]
    d["b"] = panel.baseline.values[d.row.values]
    d = d[np.isfinite(d.y) & np.isfinite(d.b)]
    agg = d.groupby(list(by), observed=True).agg(hours=("y", "size"), actual=("y", "sum"), base=("b", "sum"))
    agg = agg[agg.base > 0]
    agg["uplift"] = agg.actual / agg.base
    agg["log_uplift"] = np.log(agg.uplift.clip(lower=1e-3))
    return agg.reset_index()


def boot_ci(x, stat=np.median, n=2000, level=0.9, seed=0):
    x = np.asarray(x, float)
    x = x[np.isfinite(x)]
    if len(x) < 2:
        return (np.nan, np.nan)
    rng = np.random.default_rng(seed)
    s = np.array([stat(rng.choice(x, len(x))) for _ in range(n)])
    a = (1 - level) / 2
    return tuple(np.quantile(s, [a, 1 - a]))


def classify_effect(log_u, cuts):
    """Measured effect -> impact level (1 faible, 2 moyen, 3 élevé) from |log uplift| cut points."""
    a = np.abs(np.asarray(log_u, float))
    return np.where(a < cuts[0], 1, np.where(a < cuts[1], 2, 3))


def weighted_kappa(a, b, k=3):
    """Quadratic-weighted Cohen's kappa for ordinal labels 1..k."""
    a, b = np.asarray(a, int) - 1, np.asarray(b, int) - 1
    O = np.zeros((k, k))
    for i, j in zip(a, b):
        O[i, j] += 1
    W = np.array([[(i - j) ** 2 / (k - 1) ** 2 for j in range(k)] for i in range(k)])
    E = np.outer(O.sum(1), O.sum(0)) / O.sum()
    return float(1 - (W * O).sum() / (W * E).sum())


# ----------------------------------------------------------------------------- new features (as-of)
def shrunk_priors(uplifts: pd.DataFrame, ev: pd.DataFrame, k: float = 3.0) -> pd.DataFrame:
    """Empirical-Bayes prior log-uplift per (group, channel): channel-level mean shrunk toward the
    group mean, and the group mean toward 0, with strength k (in events)."""
    d = uplifts[uplifts.concerned]
    if "group" not in d:
        d = d.merge(ev[["event_id", "group"]], on="event_id")
    per_ev = d.groupby(["group", "channel", "event_id"]).log_uplift.mean().reset_index()
    g = per_ev.groupby("group").log_uplift.agg(["mean", "size"])
    g["g_shrunk"] = g["mean"] * g["size"] / (g["size"] + k)
    gc = per_ev.groupby(["group", "channel"]).log_uplift.agg(["mean", "size"]).reset_index()
    gc = gc.merge(g[["g_shrunk"]], left_on="group", right_index=True)
    gc["prior_log"] = (gc["mean"] * gc["size"] + gc.g_shrunk * k) / (gc["size"] + k)
    return gc.rename(columns={"mean": "raw_mean", "size": "n_events"})


def new_event_features(panel: pd.DataFrame, ev: pd.DataFrame, priors: pd.DataFrame, horizon: int) -> pd.DataFrame:
    """Features suggested by this analysis, built *as of* target − horizon (same rule as the model):
    prior_log_uplift  Σ status·scope-weighted empirical prior log-uplift of active events
    n_active          number of effective events active on the series
    overlap_cal_dec   a calendar and a declared event are active together
    ev_hours_since    hours since the start of the strongest active event (dynamics inside multi-day events)
    ev_hours_to_end   hours until its end
    post_event_24h    within 24 h after the end of a high-impact event (rebound / catch-up)
    """
    idx = series_index(panel)
    ts = panel.ts.values
    origin = (panel.ts - pd.Timedelta(hours=horizon)).values
    n = len(panel)
    prior = np.zeros(n, np.float32); n_act = np.zeros(n, np.float32)
    has_cal = np.zeros(n, bool); has_dec = np.zeros(n, bool)
    best = np.full(n, -np.inf); since = np.full(n, np.nan, np.float32); to_end = np.full(n, np.nan, np.float32)
    post = np.zeros(n, np.float32)
    pri = {(g, c): v for g, c, v in zip(priors.group, priors.channel, priors.prior_log)}
    gmean = priors.groupby("group").g_shrunk.first().to_dict()
    eff = ev[is_effective(ev)]
    hour = np.timedelta64(1, "h")
    for r in eff.itertuples():
        known_at = r.known_at.tz_convert("UTC").tz_localize(None).to_datetime64()
        s = r.start.tz_convert("UTC").tz_localize(None).to_datetime64()
        e = r.end.tz_convert("UTC").tz_localize(None).to_datetime64()
        w = (STATUS_WEIGHT.get(r.status, 1.0) if r.source == "calendar" else 1.0) * \
            (1.0 if r.national or r.source == "declared" else REGIONAL_DAMPING)
        for b in r.banks:
            for c in r.channels:
                if (b, c) not in idx:
                    continue
                ii = idx[(b, c)]
                t, o = ts[ii], origin[ii]
                known = o >= known_at
                act = ii[known & (t >= s) & (t <= e)]
                pst = ii[known & (t > e) & (t <= e + 24 * hour)]
                if len(act):
                    p = pri.get((r.group, c), gmean.get(r.group, 0.0))
                    prior[act] += w * p
                    n_act[act] += 1
                    (has_cal if r.source == "calendar" else has_dec)[act] = True
                    strength = abs(p) * w
                    upd = act[strength > best[act]]
                    best[upd] = strength
                    since[upd] = (ts[upd] - s) / hour
                    to_end[upd] = (e - ts[upd]) / hour
                if len(pst) and r.impact == "élevé":
                    post[pst] = np.maximum(post[pst], w)
    return pd.DataFrame({"prior_log_uplift": prior, "n_active": n_act,
                         "overlap_cal_dec": (has_cal & has_dec).astype(np.int8),
                         "ev_hours_since": since, "ev_hours_to_end": to_end, "post_event_24h": post},
                        index=panel.index)
