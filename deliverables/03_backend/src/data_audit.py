"""Lightweight, dependency-free data audit module for Transaction Forecast datasets."""

from __future__ import annotations

import csv
import json
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from .config import ProjectPaths, REQUIRED_RAW_FILES, build_paths


def _read_csv_rows(path: Path) -> Tuple[List[str], List[Dict[str, str]]]:
    with open(path, mode="r", encoding="utf-8", newline="") as fh:
        reader = csv.DictReader(fh)
        fieldnames = list(reader.fieldnames or [])
        rows = list(reader)
    return fieldnames, rows


def run_data_audit(
    paths: Optional[ProjectPaths] = None,
    save_report: bool = True,
) -> Dict[str, Any]:
    """Run a comprehensive integrity, schema, duplicate, and governance audit on all raw CSVs."""
    resolved = paths or build_paths()
    missing_files = [
        fname for fname in REQUIRED_RAW_FILES if not resolved.raw_file(fname).is_file()
    ]
    if missing_files:
        raise FileNotFoundError(
            f"Missing required raw CSV files in {resolved.data_raw_dir}: {missing_files}"
        )

    # 1. Banks audit
    bank_cols, bank_rows = _read_csv_rows(resolved.raw_file("banks.csv"))
    banks_by_id = {r["bank_id"]: r for r in bank_rows}

    # 2. Users audit
    user_cols, user_rows = _read_csv_rows(resolved.raw_file("users.csv"))
    user_roles = dict(Counter(r["role"] for r in user_rows))

    # 3. Calendar events audit
    cal_cols, cal_rows = _read_csv_rows(resolved.raw_file("calendar_events.csv"))
    cal_summary = {
        "row_count": len(cal_rows),
        "columns": cal_cols,
        "categories": dict(Counter(r["category"] for r in cal_rows)),
        "validation_status": dict(Counter(r["validation_status"] for r in cal_rows)),
        "expected_impact": dict(Counter(r["expected_impact"] for r in cal_rows)),
        "scopes": dict(Counter(r["scope"] for r in cal_rows)),
        "min_start": min(r["start_datetime"] for r in cal_rows),
        "max_end": max(r["end_datetime"] for r in cal_rows),
        "nov_2026_count": sum(
            1
            for r in cal_rows
            if "2026-11" in r["start_datetime"] or "2026-11" in r["end_datetime"]
        ),
    }

    # 4. Declared events audit
    dec_cols, dec_rows = _read_csv_rows(resolved.raw_file("declared_events.csv"))
    dec_summary = {
        "row_count": len(dec_rows),
        "columns": dec_cols,
        "event_types": dict(Counter(r["event_type"] for r in dec_rows)),
        "visibility": dict(Counter(r["visibility"] for r in dec_rows)),
        "validation_status": dict(Counter(r["validation_status"] for r in dec_rows)),
        "declared_impact": dict(Counter(r["declared_impact"] for r in dec_rows)),
        "banks": dict(Counter(r["bank_id"] for r in dec_rows)),
        "nov_2026_count": sum(
            1
            for r in dec_rows
            if "2026-11" in r["start_datetime"] or "2026-11" in r["end_datetime"]
        ),
    }

    # 5. Event audit log
    aud_cols, aud_rows = _read_csv_rows(resolved.raw_file("event_audit_log.csv"))
    aud_summary = {
        "row_count": len(aud_rows),
        "columns": aud_cols,
        "entity_types": dict(Counter(r["entity_type"] for r in aud_rows)),
        "actions": dict(Counter(r["action"] for r in aud_rows)),
    }

    # 6. Peak labels audit
    pk_cols, pk_rows = _read_csv_rows(resolved.raw_file("peak_labels_train.csv"))
    pk_summary = {
        "row_count": len(pk_rows),
        "columns": pk_cols,
        "label_types": dict(Counter(r["label_type"] for r in pk_rows)),
        "channels": dict(Counter(r["channel"] for r in pk_rows)),
        "unlinked_count": sum(1 for r in pk_rows if not r["linked_event_id"]),
    }

    # 7. Transactions hourly audit (streaming pass for low memory)
    tx_path = resolved.raw_file("transactions_hourly_train.csv")
    seen_keys: Dict[Tuple[str, str, str, str], Tuple[str, str, str, str]] = {}
    exact_duplicates = 0
    conflicting_duplicates = 0
    null_counts: Counter[str] = Counter()
    zero_tx_count = 0
    count_mismatch = 0
    negative_values = 0
    amount_inconsistency = 0
    combo_ts: Dict[Tuple[str, str, str], set] = defaultdict(set)
    combo_min_max: Dict[Tuple[str, str, str], List[str]] = {}
    channel_tx_sum: Counter[str] = Counter()
    channel_valid_rows: Counter[str] = Counter()
    channel_approved_sum: Counter[str] = Counter()
    channel_amount_sum: defaultdict[str, float] = defaultdict(float)

    total_rows = 0
    tx_cols: List[str] = []
    min_ts: Optional[str] = None
    max_ts: Optional[str] = None

    with open(tx_path, mode="r", encoding="utf-8", newline="") as fh:
        reader = csv.DictReader(fh)
        tx_cols = list(reader.fieldnames or [])
        for row in reader:
            total_rows += 1
            ts = row["timestamp_hour"]
            if min_ts is None or ts < min_ts:
                min_ts = ts
            if max_ts is None or ts > max_ts:
                max_ts = ts

            key = (ts, row["bank_id"], row["channel"], row["tx_type"])
            val = (
                row["tx_count"],
                row["approved_count"],
                row["declined_count"],
                row["amount_dzd"],
            )
            if key in seen_keys:
                if seen_keys[key] == val:
                    exact_duplicates += 1
                else:
                    conflicting_duplicates += 1
            else:
                seen_keys[key] = val

            combo = (row["bank_id"], row["channel"], row["tx_type"])
            combo_ts[combo].add(ts)
            if combo not in combo_min_max:
                combo_min_max[combo] = [ts, ts]
            else:
                if ts < combo_min_max[combo][0]:
                    combo_min_max[combo][0] = ts
                if ts > combo_min_max[combo][1]:
                    combo_min_max[combo][1] = ts

            for col_name, cell_val in row.items():
                if cell_val == "" or cell_val is None:
                    null_counts[col_name] += 1

            if row["tx_count"] != "":
                tc = int(row["tx_count"])
                ac = int(row["approved_count"])
                dc = int(row["declined_count"])
                amt = float(row["amount_dzd"])
                if ac + dc != tc:
                    count_mismatch += 1
                if tc < 0 or ac < 0 or dc < 0 or amt < 0:
                    negative_values += 1
                if (ac == 0 and amt > 0) or (ac > 0 and amt == 0):
                    amount_inconsistency += 1
                if tc == 0:
                    zero_tx_count += 1
                ch = row["channel"]
                channel_tx_sum[ch] += tc
                channel_approved_sum[ch] += ac
                channel_amount_sum[ch] += amt
                channel_valid_rows[ch] += 1

    # Check hourly continuity inside each series's active window
    series_continuity_gaps: List[Dict[str, Any]] = []
    partial_launch_series: List[Dict[str, Any]] = []
    for combo, (c_min, c_max) in sorted(combo_min_max.items()):
        t0 = datetime.fromisoformat(c_min)
        t1 = datetime.fromisoformat(c_max)
        expected_hours = int((t1 - t0).total_seconds() // 3600) + 1
        actual_hours = len(combo_ts[combo])
        if actual_hours != expected_hours:
            series_continuity_gaps.append(
                {
                    "series": list(combo),
                    "expected_hours": expected_hours,
                    "actual_hours": actual_hours,
                }
            )
        launch_col = f"launch_{combo[1]}"
        launch_dt = banks_by_id.get(combo[0], {}).get(launch_col, "")
        if c_min > "2025-01-01T00:00:00+01:00":
            partial_launch_series.append(
                {
                    "series": list(combo),
                    "first_observed": c_min,
                    "bank_launch_date": launch_dt,
                    "unique_hours": actual_hours,
                }
            )

    channel_stats = {}
    for ch in sorted(channel_valid_rows):
        n_valid = channel_valid_rows[ch]
        tot_tx = channel_tx_sum[ch]
        tot_app = channel_approved_sum[ch]
        tot_amt = channel_amount_sum[ch]
        channel_stats[ch] = {
            "valid_rows": n_valid,
            "mean_tx_count": round(tot_tx / n_valid, 2) if n_valid else 0.0,
            "approval_rate": round(tot_app / tot_tx, 4) if tot_tx else 0.0,
            "mean_approved_ticket_dzd": round(tot_amt / tot_app, 2) if tot_app else 0.0,
        }

    report: Dict[str, Any] = {
        "data_raw_dir": str(resolved.data_raw_dir),
        "banks": {"row_count": len(bank_rows), "columns": bank_cols, "bank_ids": sorted(banks_by_id)},
        "users": {"row_count": len(user_rows), "columns": user_cols, "roles": user_roles},
        "calendar_events": cal_summary,
        "declared_events": dec_summary,
        "event_audit_log": aud_summary,
        "peak_labels_train": pk_summary,
        "transactions_hourly_train": {
            "total_rows": total_rows,
            "unique_series_hour_keys": len(seen_keys),
            "exact_duplicate_rows": exact_duplicates,
            "conflicting_duplicate_rows": conflicting_duplicates,
            "columns": tx_cols,
            "min_timestamp": min_ts,
            "max_timestamp": max_ts,
            "series_count": len(combo_min_max),
            "null_counts": dict(null_counts),
            "zero_tx_rows": zero_tx_count,
            "approved_plus_declined_mismatch": count_mismatch,
            "negative_value_rows": negative_values,
            "amount_inconsistency_rows": amount_inconsistency,
            "series_continuity_gaps": series_continuity_gaps,
            "partial_launch_series": partial_launch_series,
            "channel_stats": channel_stats,
        },
    }

    if save_report:
        resolved.ensure_output_dirs()
        json_path = resolved.reports_dir / "data_audit_report.json"
        md_path = resolved.reports_dir / "data_audit_report.md"
        with open(json_path, "w", encoding="utf-8") as fh:
            json.dump(report, fh, indent=2, ensure_ascii=False)
        md_path.write_text(format_audit_markdown(report), encoding="utf-8")

    return report


def format_audit_markdown(report: Dict[str, Any]) -> str:
    """Format the audit dictionary into a clean Markdown report."""
    tx = report["transactions_hourly_train"]
    lines = [
        "# Data Audit Report — Transaction Forecast DevFest Alger 2026",
        "",
        f"- **Dataset Directory**: `{report['data_raw_dir']}`",
        f"- **Banks**: {report['banks']['row_count']} ({', '.join(report['banks']['bank_ids'])})",
        f"- **Users**: {report['users']['row_count']} | Roles: `{report['users']['roles']}`",
        f"- **Transactions Rows**: {tx['total_rows']:,} raw -> {tx['unique_series_hour_keys']:,} unique `(timestamp_hour, bank_id, channel, tx_type)`",
        f"- **Exact Duplicates**: {tx['exact_duplicate_rows']:,} | **Conflicting Duplicates**: {tx['conflicting_duplicate_rows']}",
        f"- **Time Span**: `{tx['min_timestamp']}` -> `{tx['max_timestamp']}`",
        f"- **Active Series Count**: {tx['series_count']} `(bank_id, channel, tx_type)` combinations",
        f"- **Missing Value Rows**: `{tx['null_counts']}`",
        f"- **Accounting Integrity**: `approved + declined != tx_count`: {tx['approved_plus_declined_mismatch']}, negatives: {tx['negative_value_rows']}, amount mismatch: {tx['amount_inconsistency_rows']}",
        f"- **Continuity Gaps Inside Active Windows**: {len(tx['series_continuity_gaps'])}",
        "",
        "## Channel Summary",
        "",
        "| Channel | Valid Rows | Mean Tx/Hour | Approval Rate | Mean Ticket (DZD) |",
        "| --- | ---: | ---: | ---: | ---: |",
    ]
    for ch, st in tx["channel_stats"].items():
        lines.append(
            f"| {ch} | {st['valid_rows']:,} | {st['mean_tx_count']:.2f} | "
            f"{st['approval_rate']:.4f} | {st['mean_approved_ticket_dzd']:,.2f} |"
        )

    lines.extend(
        [
            "",
            "## Events & Peak Labels Summary",
            f"- **Calendar Events**: {report['calendar_events']['row_count']} (Nov 2026: {report['calendar_events']['nov_2026_count']})",
            f"- **Declared Events**: {report['declared_events']['row_count']} (Nov 2026: {report['declared_events']['nov_2026_count']}) | Status: `{report['declared_events']['validation_status']}` | Visibility: `{report['declared_events']['visibility']}`",
            f"- **Audit Log Entries**: {report['event_audit_log']['row_count']} | Actions: `{report['event_audit_log']['actions']}`",
            f"- **Peak Labels (Train)**: {report['peak_labels_train']['row_count']} | Types: `{report['peak_labels_train']['label_types']}`",
        ]
    )
    return "\n".join(lines) + "\n"
