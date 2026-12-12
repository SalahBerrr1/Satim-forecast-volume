"""Clearly labeled synthetic demonstration generator (NEVER mixed into real evaluations)."""

from __future__ import annotations

from pathlib import Path
from typing import Optional, Tuple

import numpy as np
import pandas as pd


def generate_synthetic_demo_dataset(
    output_dir: Optional[Path | str] = None,
    n_hours: int = 168,
    seed: int = 2026,
    inject_drift: bool = True,
) -> Tuple[pd.DataFrame, pd.DataFrame]:
    """Generate a clearly labeled synthetic forecast + actual demonstration pair (`is_synthetic=True`).

    Produces 168 hourly observations across 5 banks × 5 channels = 4,200 rows, including:
    - GUICHET closed-hour zeros (Fri/Sat, <08h, >=16h)
    - Controlled missing telemetry (`NaN`)
    - Delayed actual arrival timestamps (`available_at`)
    - Optional volume/error shift on the final 48h when `inject_drift=True`
    """
    rng = np.random.default_rng(seed)
    origin = pd.Timestamp("2026-12-01T00:00:00+01:00")
    timestamps = [origin + pd.Timedelta(hours=h) for h in range(1, n_hours + 1)]

    banks = ["BNK_01", "BNK_02", "BNK_03", "BNK_04", "BNK_05"]
    bank_mult = {"BNK_01": 1.0, "BNK_02": 0.85, "BNK_03": 1.4, "BNK_04": 0.75, "BNK_05": 0.65}
    channels = ["ECOMMERCE", "GAB", "GUICHET", "MOBILE", "TPE"]
    chan_base = {"ECOMMERCE": 550.0, "GAB": 1800.0, "GUICHET": 85.0, "MOBILE": 950.0, "TPE": 220.0}

    fcst_rows = []
    act_rows = []

    for h_idx, ts in enumerate(timestamps, start=1):
        diurnal = 0.45 + 0.75 * max(0.0, float(np.sin((ts.hour - 6) * np.pi / 16.0)))
        drift_mult = 1.42 if (inject_drift and h_idx > (n_hours - 48)) else 1.0

        for b in banks:
            for c in channels:
                is_closed_guichet = c == "GUICHET" and (
                    ts.day_of_week in (4, 5) or ts.hour < 8 or ts.hour >= 16
                )
                if is_closed_guichet:
                    pred = 0.0
                    p10, p50, p90 = 0.0, 0.0, 0.0
                    actual = 0.0
                else:
                    pred = round(float(chan_base[c] * bank_mult[b] * diurnal), 2)
                    p50 = pred
                    p10 = round(max(0.0, pred * 0.82), 2)
                    p90 = round(pred * 1.18, 2)
                    noise = float(rng.normal(1.0, 0.06))
                    actual = round(max(0.0, pred * drift_mult * noise), 2)

                # Inject occasional missing telemetry (~1% outside GUICHET)
                if not is_closed_guichet and float(rng.random()) < 0.01:
                    actual_out = np.nan
                    app_out = np.nan
                    dec_out = np.nan
                    amt_out = np.nan
                else:
                    actual_out = actual
                    app_rate = 0.94 if c != "ECOMMERCE" else 0.91
                    app_out = round(actual_out * app_rate, 2)
                    dec_out = round(max(0.0, actual_out - app_out), 2)
                    amt_out = round(actual_out * 2400.0, 2)

                fcst_rows.append(
                    {
                        "created_at": origin.strftime("%Y-%m-%dT%H:%M:%S+01:00"),
                        "origin_timestamp": origin.strftime("%Y-%m-%dT%H:%M:%S+01:00"),
                        "target_timestamp": ts.strftime("%Y-%m-%dT%H:%M:%S+01:00"),
                        "bank_id": b,
                        "channel": c,
                        "horizon_hours": h_idx,
                        "tx_count_pred": pred,
                        "tx_count_p10": p10,
                        "tx_count_p50": p50,
                        "tx_count_p90": p90,
                        "approved_count_pred": round(pred * 0.94, 2),
                        "declined_count_pred": round(pred * 0.06, 2),
                        "amount_dzd_pred": round(pred * 2400.0, 2),
                    }
                )
                act_rows.append(
                    {
                        "target_timestamp": ts.strftime("%Y-%m-%dT%H:%M:%S+01:00"),
                        "bank_id": b,
                        "channel": c,
                        "tx_count": actual_out,
                        "approved_count": app_out,
                        "declined_count": dec_out,
                        "amount_dzd": amt_out,
                        "available_at": (ts + pd.Timedelta(hours=2)).strftime("%Y-%m-%dT%H:%M:%S+01:00"),
                        "is_synthetic": True,
                        "source": "synthetic_demo",
                    }
                )

    fcst_df = pd.DataFrame(fcst_rows)
    act_df = pd.DataFrame(act_rows)
    if output_dir is not None:
        out_p = Path(output_dir)
        out_p.mkdir(parents=True, exist_ok=True)
        fcst_df.to_csv(out_p / "synthetic_demo_forecasts.csv", index=False)
        act_df.to_csv(out_p / "synthetic_demo_actuals.csv", index=False)
    return fcst_df, act_df
