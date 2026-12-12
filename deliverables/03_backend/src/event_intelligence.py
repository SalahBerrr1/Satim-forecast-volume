"""Event intelligence: audit-log point-in-time reconstruction, Ramadan/sport dynamics & isolation."""

from __future__ import annotations

from typing import Any, Dict, List, Optional, Sequence

import numpy as np
import pandas as pd


IMPACT_MAP = {"faible": 1.0, "moyen": 2.0, "élevé": 3.0}

CAL_CATEGORY_MAP = {
    "salaires/pensions/prestations": "evt_is_salary_pension",
    "Ramadan": "evt_is_ramadan",
    "fête religieuse": "evt_is_religious_holiday",
    "jour férié national": "evt_is_national_holiday",
    "sport": "evt_is_sport_live",
    "soldes et campagnes commerciales": "evt_is_commercial_promo",
    "rentrée scolaire": "evt_is_school_uni",
    "activité touristique": "evt_is_tourism",
    "échéance administrative ou financière": "evt_is_admin_deadline",
}

DEC_TYPE_MAP = {
    "tranche AADL": "dec_is_aadl",
    "promotion commerçant": "dec_is_promo",
    "campagne de factures": "dec_is_billing",
    "billetterie en ligne": "dec_is_ticketing",
    "campagne de souscription": "dec_is_subscription",
    "mise en service d'un service numérique": "dec_is_service_launch",
    "maintenance ou incident planifié": "dec_is_planned_maintenance",
}


def _parse_channels(channels_str: Any) -> set[str]:
    if pd.isna(channels_str):
        return set()
    return {c.strip() for c in str(channels_str).split(",") if c.strip()}


def _scope_matches_bank(scope: str, bank_primary_regions: str) -> bool:
    """Match calendar event scope (`national` or regional wilayas) to bank footprint."""
    s = str(scope).strip()
    if s.lower() == "national" or s == "":
        return True
    regions = [r.strip().lower() for r in str(bank_primary_regions).split(",") if r.strip()]
    s_lower = s.lower()
    if any(reg in s_lower for reg in regions):
        return True
    if "littoral" in s_lower and ("centre" in regions or "ouest" in regions):
        return True
    if "sud" in s_lower and "sud" in regions:
        return True
    return False


def reconstruct_events_as_of(
    events_df: pd.DataFrame,
    audit_log_df: Optional[pd.DataFrame],
    entity_type: str,
    id_col: str,
    as_of_time: Optional[pd.Timestamp],
) -> pd.DataFrame:
    """Reconstruct point-in-time event state at `as_of_time` by rolling back audit-log edits.

    Any CREATE, UPDATE, APPROVE, or REJECT in `event_audit_log.csv` with
    `action_timestamp > as_of_time` is reversed in reverse chronological order so that
    historical backtesting never sees future schedule shifts, impact revisions, or approvals.
    """
    df = events_df.copy()
    if as_of_time is None or audit_log_df is None or audit_log_df.empty or df.empty:
        return df

    sub_log = audit_log_df.loc[
        (audit_log_df["entity_type"] == entity_type)
        & (audit_log_df["action_timestamp"] > as_of_time)
    ].sort_values(["action_timestamp", "audit_id"], ascending=[False, False])

    if sub_log.empty:
        return df

    df = df.set_index(id_col, drop=False)
    created_after: set[str] = set()

    for log_row in sub_log.itertuples(index=False):
        eid = str(log_row.entity_id)
        if eid not in df.index:
            continue
        action = str(log_row.action).strip()
        field = str(log_row.field_changed).strip() if pd.notna(log_row.field_changed) else ""
        old_val = log_row.old_value

        if action == "CREATE":
            created_after.add(eid)
        elif action in ("UPDATE", "APPROVE", "REJECT") and field and field in df.columns:
            if field in ("start_datetime", "end_datetime", "declared_at", "validated_at"):
                df.at[eid, field] = pd.to_datetime(old_val, errors="coerce")
            elif field == "confidence_level":
                df.at[eid, field] = pd.to_numeric(old_val, errors="coerce")
            else:
                df.at[eid, field] = old_val if pd.notna(old_val) else ""

            if action in ("APPROVE", "REJECT") and "validated_at" in df.columns:
                df.at[eid, "validated_at"] = pd.NaT

    if created_after:
        df = df.drop(index=[eid for eid in created_after if eid in df.index])

    return df.reset_index(drop=True)


def filter_declared_events_for_scope(
    declared_events: pd.DataFrame,
    isolation_mode: str = "central_public_only",
    viewer_bank_id: Optional[str] = None,
    as_of_time: Optional[pd.Timestamp] = None,
    include_pending: bool = False,
    audit_log_df: Optional[pd.DataFrame] = None,
) -> pd.DataFrame:
    """Enforce multi-bank visibility isolation and point-in-time governance rules."""
    df = reconstruct_events_as_of(
        declared_events,
        audit_log_df=audit_log_df,
        entity_type="declared_event",
        id_col="declared_event_id",
        as_of_time=as_of_time,
    )
    if df.empty:
        return df

    if as_of_time is not None:
        df = df.loc[df["declared_at"].isna() | (df["declared_at"] <= as_of_time)].copy()
        after_val = df["validated_at"].notna() & (df["validated_at"] > as_of_time)
        df.loc[after_val, "validation_status"] = "en_attente"

    df = df.loc[df["validation_status"] != "rejeté"].copy()
    if not include_pending:
        df = df.loc[df["validation_status"] == "approuvé"].copy()

    if isolation_mode == "central_public_only":
        df = df.loc[df["visibility"] != "organisation_uniquement"].copy()
    elif isolation_mode == "bank_private":
        if viewer_bank_id is not None:
            is_priv = df["visibility"] == "organisation_uniquement"
            df = df.loc[(~is_priv) | (df["bank_id"] == viewer_bank_id)].copy()
    else:
        raise ValueError(f"Unknown isolation_mode: {isolation_mode}")

    return df.reset_index(drop=True)


def filter_calendar_events_as_of(
    calendar_events: pd.DataFrame,
    as_of_time: Optional[pd.Timestamp] = None,
    audit_log_df: Optional[pd.DataFrame] = None,
    exclude_propose: bool = True,
) -> pd.DataFrame:
    """Reconstruct calendar events as of `as_of_time` and exclude `proposé` entries by default."""
    df = reconstruct_events_as_of(
        calendar_events,
        audit_log_df=audit_log_df,
        entity_type="calendar_event",
        id_col="event_id",
        as_of_time=as_of_time,
    )
    if df.empty:
        return df
    if exclude_propose and "validation_status" in df.columns:
        df = df.loc[df["validation_status"].astype(str).isin(["confirmé", "estimé"])].copy()
    if "confidence_level" in df.columns:
        df["confidence_level"] = pd.to_numeric(df["confidence_level"], errors="coerce").fillna(0.85)
    else:
        df["confidence_level"] = 0.85
    return df.reset_index(drop=True)


def build_event_feature_grid(
    timestamps: Sequence[pd.Timestamp] | pd.DatetimeIndex,
    banks: pd.DataFrame,
    calendar_events: pd.DataFrame,
    declared_events: pd.DataFrame,
    isolation_mode: str = "central_public_only",
    viewer_bank_id: Optional[str] = None,
    as_of_time: Optional[pd.Timestamp] = None,
    audit_log_df: Optional[pd.DataFrame] = None,
    include_pending: bool = False,
    exclude_propose: bool = True,
) -> pd.DataFrame:
    """Build vectorized event intelligence features on `(timestamp_hour, bank_id, channel)`."""
    ts_index = pd.DatetimeIndex(pd.Series(timestamps).drop_duplicates().sort_values())
    n_t = len(ts_index)

    bank_ids = sorted(banks["bank_id"].astype(str).unique())
    bank_regions = dict(zip(banks["bank_id"].astype(str), banks["primary_regions"].astype(str)))
    channels = ["ECOMMERCE", "GAB", "GUICHET", "MOBILE", "TPE"]

    n_b = len(bank_ids)
    n_c = len(channels)
    bank_to_idx = {b: i for i, b in enumerate(bank_ids)}
    ch_to_idx = {c: i for i, c in enumerate(channels)}

    cal_df = filter_calendar_events_as_of(
        calendar_events,
        as_of_time=as_of_time,
        audit_log_df=audit_log_df,
        exclude_propose=exclude_propose,
    )
    dec_df = filter_declared_events_for_scope(
        declared_events,
        isolation_mode=isolation_mode,
        viewer_bank_id=viewer_bank_id,
        as_of_time=as_of_time,
        include_pending=include_pending,
        audit_log_df=audit_log_df,
    )

    shape = (n_t, n_b, n_c)
    feats: Dict[str, np.ndarray] = {
        "cal_event_count": np.zeros(shape, dtype=np.float32),
        "cal_max_impact": np.zeros(shape, dtype=np.float32),
        "cal_weighted_impact": np.zeros(shape, dtype=np.float32),
        "evt_is_pre_aid": np.zeros(shape, dtype=np.float32),
        "evt_is_aid_day": np.zeros(shape, dtype=np.float32),
        "evt_is_sport_rebound_2h": np.zeros(shape, dtype=np.float32),
        "evt_is_holiday_eve_24h": np.zeros(shape, dtype=np.float32),
        "dec_event_count": np.zeros(shape, dtype=np.float32),
        "dec_max_impact": np.zeros(shape, dtype=np.float32),
        "dec_is_pending": np.zeros(shape, dtype=np.float32),
    }
    for col in CAL_CATEGORY_MAP.values():
        feats[col] = np.zeros(shape, dtype=np.float32)
    for col in DEC_TYPE_MAP.values():
        feats[col] = np.zeros(shape, dtype=np.float32)

    for row in cal_df.itertuples(index=False):
        s_ts = pd.Timestamp(row.start_datetime)
        e_ts = pd.Timestamp(row.end_datetime)
        s_floor = s_ts.floor("1h")
        e_floor = e_ts.floor("1h")
        cat = str(row.category).strip()
        title_lower = str(row.title).lower()

        # Sport matches: live dip on [start_floor, end_exact), 2h rebound on [end_exact, end_exact + 2h)
        if cat == "sport":
            t_mask = np.asarray((ts_index >= s_floor) & (ts_index < e_ts), dtype=bool)
        else:
            # General calendar events: hour-floored inclusive overlap
            t_mask = np.asarray((ts_index >= s_floor) & (ts_index <= e_floor), dtype=bool)

        ch_set = _parse_channels(row.channels_concerned)
        c_indices = [ch_to_idx[c] for c in ch_set if c in ch_to_idx]
        b_indices = [
            bank_to_idx[b] for b in bank_ids if _scope_matches_bank(row.scope, bank_regions[b])
        ]
        if not c_indices or not b_indices:
            continue

        impact = IMPACT_MAP.get(str(row.expected_impact).strip(), 1.0)
        conf = float(row.confidence_level)

        if np.any(t_mask):
            t_idx = np.where(t_mask)[0]
            ix = np.ix_(t_idx, b_indices, c_indices)
            feats["cal_event_count"][ix] += 1.0
            feats["cal_max_impact"][ix] = np.maximum(feats["cal_max_impact"][ix], impact)
            feats["cal_weighted_impact"][ix] += impact * conf
            if cat in CAL_CATEGORY_MAP:
                feats[CAL_CATEGORY_MAP[cat]][ix] = 1.0
            if cat == "fête religieuse":
                if "pré-aïd" in title_lower or "pre-aid" in title_lower:
                    feats["evt_is_pre_aid"][ix] = 1.0
                elif "aïd" in title_lower or "aid" in title_lower:
                    feats["evt_is_aid_day"][ix] = 1.0

        # Sport 2h post-match rebound: starts at exact end_datetime for 2 hours [end, end + 2h)
        if cat == "sport":
            reb_mask = np.asarray(
                (ts_index >= e_ts) & (ts_index < e_ts + pd.Timedelta(hours=2)), dtype=bool
            )
            if np.any(reb_mask):
                r_idx = np.where(reb_mask)[0]
                feats["evt_is_sport_rebound_2h"][np.ix_(r_idx, b_indices, c_indices)] = 1.0

        # Holiday eve: 24h before holiday start
        if cat in ("jour férié national", "fête religieuse") and "pré-aïd" not in title_lower:
            eve_mask = np.asarray(
                (ts_index >= s_floor - pd.Timedelta(hours=24)) & (ts_index < s_floor), dtype=bool
            )
            if np.any(eve_mask):
                e_idx = np.where(eve_mask)[0]
                feats["evt_is_holiday_eve_24h"][np.ix_(e_idx, b_indices, c_indices)] = 1.0

    # Declared events (bank + channel matched, hour-floored inclusive overlap)
    for row in dec_df.itertuples(index=False):
        b_id = str(row.bank_id)
        if b_id not in bank_to_idx:
            continue
        if str(row.visibility) == "organisation_uniquement":
            if isolation_mode == "central_public_only":
                continue
            if viewer_bank_id is not None and b_id != viewer_bank_id:
                continue

        s_floor = pd.Timestamp(row.start_datetime).floor("1h")
        e_floor = pd.Timestamp(row.end_datetime).floor("1h")
        t_mask = np.asarray((ts_index >= s_floor) & (ts_index <= e_floor), dtype=bool)
        if not np.any(t_mask):
            continue

        ch_set = _parse_channels(row.channels_concerned)
        c_indices = [ch_to_idx[c] for c in ch_set if c in ch_to_idx]
        if not c_indices:
            continue

        b_idx = [bank_to_idx[b_id]]
        t_idx = np.where(t_mask)[0]
        ix = np.ix_(t_idx, b_idx, c_indices)

        impact = IMPACT_MAP.get(str(row.declared_impact).strip(), 1.0)
        is_pending = 1.0 if str(row.validation_status).strip() == "en_attente" else 0.0
        etype = str(row.event_type).strip()

        feats["dec_event_count"][ix] += 1.0
        feats["dec_max_impact"][ix] = np.maximum(feats["dec_max_impact"][ix], impact)
        if is_pending > 0:
            feats["dec_is_pending"][ix] = 1.0
        if etype in DEC_TYPE_MAP:
            feats[DEC_TYPE_MAP[etype]][ix] = 1.0

    # Empirically verified Ramadan hour regimes:
    # Diurnal dip 09h-14h, Pre-iftar rush 15h-17h, Iftar dip 18h-19h, Nocturnal peak 21h-01h
    hours_vec = ts_index.hour.values[:, None, None]
    ram = feats["evt_is_ramadan"]
    feats["evt_ramadan_diurnal_dip"] = ram * ((hours_vec >= 9) & (hours_vec <= 14)).astype(np.float32)
    feats["evt_ramadan_pre_iftar"] = ram * ((hours_vec >= 15) & (hours_vec <= 17)).astype(np.float32)
    feats["evt_ramadan_iftar_dip"] = ram * ((hours_vec >= 18) & (hours_vec <= 19)).astype(np.float32)
    feats["evt_ramadan_nocturnal"] = ram * ((hours_vec >= 21) | (hours_vec <= 1)).astype(np.float32)
    feats["evt_total_impact"] = feats["cal_max_impact"] + feats["dec_max_impact"]

    t_grid = ts_index.repeat(n_b * n_c)
    b_grid = np.tile(np.repeat(np.array(bank_ids, dtype=object), n_c), n_t)
    c_grid = np.tile(np.array(channels, dtype=object), n_t * n_b)

    data_dict: Dict[str, Any] = {
        "timestamp_hour": t_grid,
        "bank_id": b_grid,
        "channel": c_grid,
    }

    for k, arr in feats.items():
        data_dict[k] = arr.reshape(-1)

    return pd.DataFrame(data_dict)


def describe_active_events_for_rows(
    rows: pd.DataFrame,
    calendar_events: pd.DataFrame,
    declared_events: pd.DataFrame,
    banks: pd.DataFrame,
    isolation_mode: str = "central_public_only",
    viewer_bank_id: Optional[str] = None,
    as_of_time: Optional[pd.Timestamp] = None,
    audit_log_df: Optional[pd.DataFrame] = None,
    include_pending: bool = False,
    exclude_propose: bool = True,
) -> List[str]:
    """Return human-readable event driver strings for alert rows (using hour-floored bounds)."""
    if rows.empty:
        return []

    bank_regions = dict(zip(banks["bank_id"].astype(str), banks["primary_regions"].astype(str)))
    cal_df = filter_calendar_events_as_of(
        calendar_events,
        as_of_time=as_of_time,
        audit_log_df=audit_log_df,
        exclude_propose=exclude_propose,
    )
    dec_df = filter_declared_events_for_scope(
        declared_events,
        isolation_mode=isolation_mode,
        viewer_bank_id=viewer_bank_id,
        as_of_time=as_of_time,
        include_pending=include_pending,
        audit_log_df=audit_log_df,
    )

    descriptions: List[str] = []
    for r in rows.itertuples(index=False):
        ts = pd.Timestamp(r.timestamp_hour)
        b_id = str(r.bank_id)
        ch = str(r.channel)
        drivers: List[str] = []

        for c_row in cal_df.itertuples(index=False):
            s_fl = pd.Timestamp(c_row.start_datetime).floor("1h")
            e_ts = pd.Timestamp(c_row.end_datetime)
            e_fl = e_ts.floor("1h")
            cat = str(c_row.category).strip()
            active = (s_fl <= ts < e_ts) if cat == "sport" else (s_fl <= ts <= e_fl)
            rebound = (cat == "sport") and (e_ts <= ts < e_ts + pd.Timedelta(hours=2))
            if (active or rebound) and (ch in _parse_channels(c_row.channels_concerned)) and _scope_matches_bank(
                c_row.scope, bank_regions.get(b_id, "")
            ):
                tag = "[Cal-Rebond]" if rebound else "[Cal]"
                drivers.append(f"{tag} {c_row.title}")

        for d_row in dec_df.itertuples(index=False):
            s_fl = pd.Timestamp(d_row.start_datetime).floor("1h")
            e_fl = pd.Timestamp(d_row.end_datetime).floor("1h")
            if str(d_row.bank_id) == b_id and (s_fl <= ts <= e_fl):
                if ch in _parse_channels(d_row.channels_concerned):
                    drivers.append(f"[Dec] {d_row.title}")

        descriptions.append(" ; ".join(drivers) if drivers else "Saisonnalité / tendance horaire")
    return descriptions


def fit_residual_event_uplift(
    oof_history_df: pd.DataFrame,
    declared_events: pd.DataFrame,
    origin_ts: pd.Timestamp,
    pred_col: str = "pred_lightgbm",
    audit_log_df: Optional[pd.DataFrame] = None,
    min_occurrences: int = 2,
) -> Dict[tuple[str, str], float]:
    """Fit shrunk log-space residual uplift strictly on < origin_ts OOF model residuals.

    Never fits against raw non-event baselines (which would double-count LightGBM's own `dec_*`
    features). Returns `{}` when no `(event_type, channel)` has >= `min_occurrences` occurrences.
    """
    if oof_history_df.empty:
        return {}

    hist = oof_history_df.copy()
    ts = pd.to_datetime(hist["timestamp_hour"])
    hist = hist.loc[
        (ts < origin_ts)
        & (hist["is_missing_raw"] == 0)
        & hist["tx_count"].notna()
        & hist[pred_col].notna()
    ].copy()
    if hist.empty:
        return {}
    hist["_ts"] = pd.to_datetime(hist["timestamp_hour"])
    hist["_hour"] = hist["_ts"].dt.hour

    dec_pub = filter_declared_events_for_scope(
        declared_events,
        isolation_mode="central_public_only",
        as_of_time=origin_ts,
        include_pending=False,
        audit_log_df=audit_log_df,
    )
    dec_pub = dec_pub.loc[dec_pub["start_datetime"] < origin_ts].copy()
    if dec_pub.empty:
        return {}

    occ_rows: List[Dict[str, Any]] = []
    for er in dec_pub.itertuples(index=False):
        s_fl = pd.Timestamp(er.start_datetime).floor("1h")
        e_fl = min(pd.Timestamp(er.end_datetime).floor("1h"), origin_ts - pd.Timedelta(hours=1))
        chs = [x.strip() for x in str(er.channels_concerned).split(",") if x.strip()]
        etype = str(er.event_type).strip()
        for ch in chs:
            sub = hist.loc[
                (hist["bank_id"].astype(str) == str(er.bank_id))
                & (hist["channel"].astype(str) == ch)
                & (hist["_ts"] >= s_fl)
                & (hist["_ts"] <= e_fl)
            ]
            if etype != "maintenance ou incident planifié":
                sub = sub.loc[(sub["_hour"] >= 8) & (sub["tx_count"] >= 5)]
            if not sub.empty:
                r_med = float(
                    np.median(
                        np.log1p(np.maximum(0.0, sub["tx_count"].to_numpy(dtype=np.float64)))
                        - np.log1p(np.maximum(0.0, sub[pred_col].to_numpy(dtype=np.float64)))
                    )
                )
                occ_rows.append({"event_type": etype, "channel": ch, "u": r_med})

    if not occ_rows:
        return {}

    odf = pd.DataFrame(occ_rows)
    type_counts = odf.groupby("event_type")["u"].count().to_dict()
    type_prior = odf.groupby("event_type")["u"].mean().to_dict()
    table: Dict[tuple[str, str], float] = {}
    for (etype, ch), grp in odf.groupby(["event_type", "channel"]):
        if len(grp) < min_occurrences:
            continue
        prior = float(type_prior[etype]) if type_counts.get(etype, 0) >= min_occurrences else 0.0
        table[(str(etype), str(ch))] = float((grp["u"].sum() + 2.0 * prior) / (len(grp) + 2.0))
    return table


def apply_residual_event_uplift(
    context_df: pd.DataFrame,
    preds_df: pd.DataFrame,
    declared_events: pd.DataFrame,
    uplift_table: Dict[tuple[str, str], float],
    isolation_mode: str = "central_public_only",
    viewer_bank_id: Optional[str] = None,
    as_of_time: Optional[pd.Timestamp] = None,
    include_pending: bool = False,
    audit_log_df: Optional[pd.DataFrame] = None,
) -> pd.DataFrame:
    """Apply residual-only event uplift; returns an exact no-op copy when `uplift_table` is empty."""
    out = preds_df.copy()
    if not uplift_table:
        return out

    dec = filter_declared_events_for_scope(
        declared_events,
        isolation_mode=isolation_mode,
        viewer_bank_id=viewer_bank_id,
        as_of_time=as_of_time,
        include_pending=include_pending,
        audit_log_df=audit_log_df,
    )
    if dec.empty:
        return out

    ts = pd.to_datetime(context_df["timestamp_hour"])
    banks = context_df["bank_id"].astype(str).to_numpy()
    chans = context_df["channel"].astype(str).to_numpy()
    adj = np.zeros(len(context_df), dtype=np.float64)

    for er in dec.itertuples(index=False):
        s_fl = pd.Timestamp(er.start_datetime).floor("1h")
        e_fl = pd.Timestamp(er.end_datetime).floor("1h")
        chs = [x.strip() for x in str(er.channels_concerned).split(",") if x.strip()]
        etype = str(er.event_type).strip()
        for ch in chs:
            u = uplift_table.get((etype, ch), 0.0)
            if u != 0.0:
                m = (banks == str(er.bank_id)) & (chans == ch) & (ts >= s_fl).to_numpy() & (ts <= e_fl).to_numpy()
                adj[m] += u

    nonzero_adj = adj != 0.0
    if not np.any(nonzero_adj):
        return out

    tx_old = out["tx_count_pred"].to_numpy(dtype=np.float64)
    tx_new = tx_old.copy()
    tx_new[nonzero_adj] = np.maximum(
        0.0,
        np.expm1(np.clip(np.log1p(np.maximum(0.0, tx_old[nonzero_adj])) + adj[nonzero_adj], 0.0, 16.0)),
    )
    out["tx_count_pred"] = tx_new

    if "approved_count_pred" in out.columns and "declined_count_pred" in out.columns:
        app_ratio = np.where(
            tx_old > 0,
            np.clip(out["approved_count_pred"].to_numpy(dtype=np.float64) / np.maximum(tx_old, 1e-9), 0.0, 1.0),
            0.95,
        )
        out["approved_count_pred"] = np.where(nonzero_adj, tx_new * app_ratio, out["approved_count_pred"].to_numpy())
        out["declined_count_pred"] = np.where(
            nonzero_adj,
            np.maximum(0.0, tx_new - out["approved_count_pred"].to_numpy()),
            out["declined_count_pred"].to_numpy(),
        )
    return out
