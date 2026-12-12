"""Hardened FastAPI monitoring, drift, retraining, and registry endpoints with RBAC & confinement."""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any, Dict, List, Literal, Optional

import pandas as pd
from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field, field_validator, model_validator

from app.security import (
    AuthenticatedPrincipal,
    SecurityConfig,
    require_role,
    resolve_confined_csv_path,
    validate_safe_version_id,
)
from src.drift import list_alerts, run_drift_detection
from src.model_registry import (
    ensure_champion_seeded,
    get_active_champion_pointer,
    get_champion,
    get_model_version,
    list_model_versions,
    reconcile_registry_and_pointer,
)
from src.monitoring import (
    VALID_BANKS,
    VALID_CHANNELS,
    CsvActualsAdapter,
    MonitoringStore,
    evaluate_forecasts_vs_actuals,
    ingest_actuals_dataframe,
    ingest_forecasts_dataframe,
    parse_timestamp_to_utc,
)
from src.retraining import (
    RetrainingPolicy,
    approve_challenger,
    create_retraining_request,
    evaluate_retraining_recommendation,
    reject_challenger,
    rollback_champion,
    run_isolated_challenger_pipeline,
)


def _check_finite_nonneg(v: Optional[float], field_name: str) -> Optional[float]:
    if v is None:
        return None
    f = float(v)
    if not math.isfinite(f):
        raise ValueError(f"{field_name} must be finite (no NaN or Infinity).")
    if f < 0.0:
        raise ValueError(f"{field_name} must be non-negative (got {f}).")
    return f


class ForecastItemIn(BaseModel):
    created_at: str
    origin_timestamp: Optional[str] = None
    target_timestamp: str
    bank_id: str
    channel: str
    horizon_hours: Optional[int] = Field(default=None, ge=1, le=2400)
    tx_count_pred: float
    tx_count_p10: Optional[float] = None
    tx_count_p50: Optional[float] = None
    tx_count_p90: Optional[float] = None
    approved_count_pred: Optional[float] = None
    declined_count_pred: Optional[float] = None
    amount_dzd_pred: Optional[float] = None

    @field_validator("bank_id")
    @classmethod
    def _val_bank(cls, v: str) -> str:
        s = v.strip()
        if s not in VALID_BANKS:
            raise ValueError(f"Invalid bank_id '{v}'. Expected one of {sorted(VALID_BANKS)}.")
        return s

    @field_validator("channel")
    @classmethod
    def _val_chan(cls, v: str) -> str:
        s = v.strip()
        if s not in VALID_CHANNELS:
            raise ValueError(f"Invalid channel '{v}'. Expected one of {sorted(VALID_CHANNELS)}.")
        return s

    @field_validator(
        "tx_count_pred",
        "tx_count_p10",
        "tx_count_p50",
        "tx_count_p90",
        "approved_count_pred",
        "declined_count_pred",
        "amount_dzd_pred",
    )
    @classmethod
    def _val_num(cls, v: Optional[float], info: Any) -> Optional[float]:
        return _check_finite_nonneg(v, info.field_name)

    @model_validator(mode="after")
    def _val_times_and_bounds(self) -> "ForecastItemIn":
        c_utc = parse_timestamp_to_utc(self.created_at)
        t_utc = parse_timestamp_to_utc(self.target_timestamp)
        if c_utc >= t_utc:
            raise ValueError("created_at must be strictly before target_timestamp.")
        if self.origin_timestamp is not None:
            o_utc = parse_timestamp_to_utc(self.origin_timestamp)
            if o_utc >= t_utc:
                raise ValueError("origin_timestamp must be strictly before target_timestamp.")
        return self


class ForecastsIngestRequest(BaseModel):
    model_version: str = "v1.0.0-champion"
    source_type: Literal["real", "synthetic_demo"] = "real"
    rows: List[ForecastItemIn] = Field(default_factory=list, max_length=25000)


class ActualItemIn(BaseModel):
    target_timestamp: str
    bank_id: str
    channel: str
    tx_count: Optional[float] = None
    approved_count: Optional[float] = None
    declined_count: Optional[float] = None
    amount_dzd: Optional[float] = None
    available_at: Optional[str] = None

    @field_validator("bank_id")
    @classmethod
    def _val_bank(cls, v: str) -> str:
        s = v.strip()
        if s not in VALID_BANKS:
            raise ValueError(f"Invalid bank_id '{v}'. Expected one of {sorted(VALID_BANKS)}.")
        return s

    @field_validator("channel")
    @classmethod
    def _val_chan(cls, v: str) -> str:
        s = v.strip()
        if s not in VALID_CHANNELS:
            raise ValueError(f"Invalid channel '{v}'. Expected one of {sorted(VALID_CHANNELS)}.")
        return s

    @field_validator("tx_count", "approved_count", "declined_count", "amount_dzd")
    @classmethod
    def _val_num(cls, v: Optional[float], info: Any) -> Optional[float]:
        return _check_finite_nonneg(v, info.field_name)

    @model_validator(mode="after")
    def _val_timestamps(self) -> "ActualItemIn":
        t_utc = parse_timestamp_to_utc(self.target_timestamp)
        if self.available_at is not None:
            av_utc = parse_timestamp_to_utc(self.available_at)
            if av_utc < t_utc:
                raise ValueError("available_at cannot precede target_timestamp.")
        return self


class ActualsIngestRequest(BaseModel):
    is_synthetic: bool = False
    source_label: str = Field(default="manual_api", min_length=1, max_length=64)
    csv_path: Optional[str] = None
    rows: List[ActualItemIn] = Field(default_factory=list, max_length=25000)


class EvaluateRequest(BaseModel):
    model_version: str = "v1.0.0-champion"
    data_scope: Literal["real", "synthetic_demo"] = "real"
    as_of_time: Optional[str] = None
    run_drift: bool = True
    evaluation_period: Optional[str] = None


class RetrainingRequestBody(BaseModel):
    reason: str = Field(..., min_length=3, max_length=500)
    min_new_valid_rows: int = Field(default=168, ge=1, le=100000)
    min_holdout_rows: int = Field(default=120, ge=1, le=100000)
    min_holdout_bank_channel_coverage: int = Field(default=5, ge=1, le=25)
    execute_training: bool = False
    allow_baseline_refresh_without_new_rows: bool = False
    models_override: Optional[List[str]] = None
    n_folds_override: Optional[int] = Field(default=None, ge=1, le=12)


class ApprovalBody(BaseModel):
    reason: str = Field(..., min_length=3, max_length=500)


class RejectBody(BaseModel):
    reason: str = Field(..., min_length=3, max_length=500)


class RollbackBody(BaseModel):
    target_version_id: str
    reason: str = Field(..., min_length=3, max_length=500)


def create_monitoring_router(
    store: MonitoringStore,
    security_config: Optional[SecurityConfig] = None,
) -> APIRouter:
    """Create RBAC-protected `/monitoring` APIRouter backed by `MonitoringStore`."""
    ensure_champion_seeded(store)
    reconcile_registry_and_pointer(store)
    router = APIRouter(prefix="/monitoring", tags=["monitoring"])

    @router.get("/summary")
    def monitoring_summary(
        _principal: AuthenticatedPrincipal = require_role("viewer"),
    ) -> Dict[str, Any]:
        reconcile_registry_and_pointer(store)
        champ = get_champion(store)
        pointer = get_active_champion_pointer(store)
        open_alerts = list_alerts(store, status="open", limit=100)

        with store.connect() as conn:
            fcst_counts = {
                r["source_type"]: int(r["cnt"])
                for r in conn.execute("SELECT source_type, COUNT(*) AS cnt FROM forecast_records GROUP BY source_type").fetchall()
            }
            act_counts = {
                ("synthetic_demo" if int(r["is_synthetic"]) == 1 else "real"): int(r["cnt"])
                for r in conn.execute("SELECT is_synthetic, COUNT(*) AS cnt FROM actual_records GROUP BY is_synthetic").fetchall()
            }
            latest_evals: Dict[str, Any] = {}
            for scope in ("real", "synthetic_demo"):
                er = conn.execute(
                    "SELECT eval_id, run_at, model_version, evaluation_period, n_matched_rows, n_missing_actuals, metrics_overall_json FROM evaluation_runs WHERE data_scope = ? ORDER BY run_at DESC LIMIT 1",
                    (scope,),
                ).fetchone()
                if er is not None:
                    latest_evals[scope] = {
                        "eval_id": er["eval_id"],
                        "run_at": er["run_at"],
                        "model_version": er["model_version"],
                        "evaluation_period": er["evaluation_period"],
                        "n_matched_rows": int(er["n_matched_rows"]),
                        "n_missing_actuals": int(er["n_missing_actuals"]),
                        "metrics_overall": json.loads(er["metrics_overall_json"]),
                    }
            latest_drift = conn.execute(
                "SELECT report_id, created_at, data_scope, overall_severity FROM drift_reports ORDER BY created_at DESC LIMIT 1"
            ).fetchone()

        return {
            "data_feed_status": "offline_csv_adapter_only",
            "live_production_feed_connected": False,
            "active_champion": champ,
            "active_pointer": pointer,
            "forecast_record_counts": fcst_counts,
            "actual_record_counts": act_counts,
            "latest_evaluations": latest_evals,
            "latest_drift_report": dict(latest_drift) if latest_drift else None,
            "open_alerts_count": len(open_alerts),
            "open_alerts": open_alerts[:10],
        }

    @router.post("/forecasts/ingest")
    def ingest_forecasts_endpoint(
        body: ForecastsIngestRequest,
        principal: AuthenticatedPrincipal = require_role("operator"),
    ) -> Dict[str, Any]:
        if not body.rows:
            raise HTTPException(status_code=400, detail="Provide at least one forecast row.")
        df = pd.DataFrame([r.model_dump() for r in body.rows])
        try:
            res = ingest_forecasts_dataframe(
                store,
                df=df,
                model_version=body.model_version,
                source_type=body.source_type,
                actor=f"{principal.subject}:{principal.role}",
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        if res["rejected_invalid_time"] > 0 or res["rejected_invalid_data"] > 0:
            raise HTTPException(status_code=400, detail={"message": "Rejected invalid forecast row(s).", **res})
        return {"status": "ok", **res}

    @router.post("/actuals/ingest")
    def ingest_actuals_endpoint(
        body: ActualsIngestRequest,
        principal: AuthenticatedPrincipal = require_role("operator"),
    ) -> Dict[str, Any]:
        load_report: Optional[Dict[str, Any]] = None
        if body.csv_path is not None:
            allow_dir = (
                security_config.allowlisted_ingestion_dir
                if security_config and security_config.allowlisted_ingestion_dir
                else store.paths.ingestion_dir
            )
            safe_csv = resolve_confined_csv_path(body.csv_path, allow_dir)
            adapter = CsvActualsAdapter(safe_csv, source_label=body.source_label)
            try:
                df, load_report = adapter.load_actuals_with_report()
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from exc
            if load_report["rejected_rows"] > 0:
                raise HTTPException(
                    status_code=400,
                    detail={
                        "message": "CSV contains malformed/rejected row(s); ingestion aborted.",
                        "csv_load_report": load_report,
                    },
                )
        elif body.rows:
            df = pd.DataFrame([r.model_dump() for r in body.rows])
        else:
            raise HTTPException(status_code=400, detail="Provide either `csv_path` or `rows`.")

        try:
            res = ingest_actuals_dataframe(
                store,
                df=df,
                is_synthetic=body.is_synthetic,
                default_source=body.source_label,
                actor=f"{principal.subject}:{principal.role}",
                strict=True,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        payload: Dict[str, Any] = {
            "status": "ok",
            "data_scope": "synthetic_demo" if body.is_synthetic else "real",
            **res,
        }
        if load_report is not None:
            payload["csv_load_report"] = load_report
        return payload

    @router.post("/evaluate")
    def evaluate_endpoint(
        body: EvaluateRequest,
        principal: AuthenticatedPrincipal = require_role("operator"),
    ) -> Dict[str, Any]:
        actor = f"{principal.subject}:{principal.role}"
        eval_res = evaluate_forecasts_vs_actuals(
            store,
            model_version=body.model_version,
            data_scope=body.data_scope,
            as_of_time=body.as_of_time,
            evaluation_period=body.evaluation_period,
            persist=True,
            actor=actor,
        )
        drift_res = None
        if body.run_drift:
            ref_path = store.paths.backend_dir / "data" / "raw" / "transactions_hourly_train.csv"
            ref_df = None
            if ref_path.is_file():
                # Read static historical reference directly from protected backend/data/raw
                ref_df = CsvActualsAdapter(ref_path, source_label="reference_train").load_actuals()
            drift_res = run_drift_detection(
                store,
                model_version=body.model_version,
                data_scope=body.data_scope,
                reference_actuals_df=ref_df,
                as_of_time=body.as_of_time,
                actor=actor,
            )
        return {"evaluation": eval_res, "drift": drift_res}

    @router.get("/performance")
    def performance_history(
        data_scope: Literal["real", "synthetic_demo"] = Query("real"),
        model_version: Optional[str] = Query(None),
        limit: int = Query(20, ge=1, le=200),
        _principal: AuthenticatedPrincipal = require_role("viewer"),
    ) -> Dict[str, Any]:
        sql = "SELECT * FROM evaluation_runs WHERE data_scope = ?"
        params: List[Any] = [data_scope]
        if model_version:
            sql += " AND model_version = ?"
            params.append(model_version)
        sql += " ORDER BY run_at DESC LIMIT ?"
        params.append(limit)
        with store.connect() as conn:
            rows = conn.execute(sql, params).fetchall()
        runs = []
        for r in rows:
            runs.append(
                {
                    "eval_id": r["eval_id"],
                    "run_at": r["run_at"],
                    "evaluation_period": r["evaluation_period"],
                    "model_version": r["model_version"],
                    "data_scope": r["data_scope"],
                    "n_matched_rows": int(r["n_matched_rows"]),
                    "n_missing_actuals": int(r["n_missing_actuals"]),
                    "n_zero_actuals": int(r["n_zero_actuals"]),
                    "metrics_overall": json.loads(r["metrics_overall_json"]),
                    "metrics_by_horizon": json.loads(r["metrics_by_horizon_json"]),
                    "metrics_by_bank": json.loads(r["metrics_by_bank_json"]),
                    "metrics_by_channel": json.loads(r["metrics_by_channel_json"]),
                    "secondary_targets": json.loads(r["secondary_targets_json"]),
                }
            )
        return {"data_scope": data_scope, "count": len(runs), "runs": runs}

    @router.get("/drift")
    def drift_reports_endpoint(
        data_scope: Optional[Literal["real", "synthetic_demo"]] = Query(None),
        limit: int = Query(20, ge=1, le=100),
        _principal: AuthenticatedPrincipal = require_role("viewer"),
    ) -> Dict[str, Any]:
        sql = "SELECT * FROM drift_reports"
        params: List[Any] = []
        if data_scope:
            sql += " WHERE data_scope = ?"
            params.append(data_scope)
        sql += " ORDER BY created_at DESC LIMIT ?"
        params.append(limit)
        with store.connect() as conn:
            rows = conn.execute(sql, params).fetchall()
        reports = []
        for r in rows:
            reports.append(
                {
                    "report_id": r["report_id"],
                    "created_at": r["created_at"],
                    "data_scope": r["data_scope"],
                    "reference_window": r["reference_window"],
                    "current_window": r["current_window"],
                    "overall_severity": r["overall_severity"],
                    "feature_drift": json.loads(r["feature_drift_json"]),
                    "volume_drift": json.loads(r["volume_drift_json"]),
                    "performance_drift": json.loads(r["performance_drift_json"]),
                    "data_quality": json.loads(r["data_quality_issues_json"]),
                }
            )
        return {"count": len(reports), "reports": reports}

    @router.get("/alerts")
    def alerts_endpoint(
        status: Optional[str] = Query(None),
        limit: int = Query(100, ge=1, le=500),
        _principal: AuthenticatedPrincipal = require_role("viewer"),
    ) -> Dict[str, Any]:
        items = list_alerts(store, status=status, limit=limit)
        return {"count": len(items), "alerts": items}

    @router.post("/alerts/{alert_id}/acknowledge")
    def acknowledge_alert(
        alert_id: str,
        principal: AuthenticatedPrincipal = require_role("operator"),
    ) -> Dict[str, Any]:
        actor = f"{principal.subject}:{principal.role}"
        with store.connect_immediate() as conn:
            cur = conn.execute("UPDATE alerts SET status = 'acknowledged' WHERE alert_id = ?", (alert_id,))
            if cur.rowcount == 0:
                raise HTTPException(status_code=404, detail=f"Alert '{alert_id}' not found.")
            store.log_audit("alert_acknowledged", actor=actor, entity_id=alert_id, details={}, conn=conn)
        return {"alert_id": alert_id, "status": "acknowledged", "acknowledged_by": actor}

    @router.get("/retraining/recommendation")
    def retraining_recommendation_endpoint(
        min_new_valid_rows: int = Query(168, ge=1, le=100000),
        _principal: AuthenticatedPrincipal = require_role("viewer"),
    ) -> Dict[str, Any]:
        return evaluate_retraining_recommendation(
            store, policy=RetrainingPolicy(min_new_valid_rows=min_new_valid_rows)
        )

    @router.post("/retraining/request")
    def retraining_request_endpoint(
        body: RetrainingRequestBody,
        principal: AuthenticatedPrincipal = require_role("operator"),
    ) -> Dict[str, Any]:
        actor = f"{principal.subject}:{principal.role}"
        policy = RetrainingPolicy(
            min_new_valid_rows=body.min_new_valid_rows,
            min_holdout_rows=body.min_holdout_rows,
            min_holdout_bank_channel_coverage=body.min_holdout_bank_channel_coverage,
        )
        req = create_retraining_request(
            store,
            triggered_by=actor,
            reason=body.reason,
            policy=policy,
            allow_baseline_refresh_without_new_rows=body.allow_baseline_refresh_without_new_rows,
        )
        if body.execute_training and req["data_sufficient"]:
            report = run_isolated_challenger_pipeline(
                store,
                request_id=req["request_id"],
                models_override=body.models_override,
                n_folds_override=body.n_folds_override,
                policy=policy,
                actor=actor,
            )
            req["comparison_report"] = report
            req["status"] = "pending_approval" if report["promotion_eligible"] else "rejected"
            req["challenger_version_id"] = report["challenger_version_id"]
        return req

    @router.get("/retraining/status/{request_id}")
    def retraining_status_endpoint(
        request_id: str,
        _principal: AuthenticatedPrincipal = require_role("viewer"),
    ) -> Dict[str, Any]:
        with store.connect() as conn:
            row = conn.execute("SELECT * FROM retraining_requests WHERE request_id = ?", (request_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail=f"Retraining request '{request_id}' not found.")
        d = dict(row)
        d["data_sufficient"] = bool(d["data_sufficient"])
        d["recommendation"] = json.loads(d.pop("recommendation_json"))
        comp_raw = d.pop("comparison_report_json")
        d["comparison_report"] = json.loads(comp_raw) if comp_raw else None
        return d

    @router.get("/challengers/{version_id}/evaluation")
    def challenger_evaluation_endpoint(
        version_id: str,
        _principal: AuthenticatedPrincipal = require_role("viewer"),
    ) -> Dict[str, Any]:
        safe_vid = validate_safe_version_id(version_id)
        ver = get_model_version(store, safe_vid)
        if ver is None:
            raise HTTPException(status_code=404, detail=f"Model version '{safe_vid}' not found.")
        comp_path = (Path(ver["artifact_path"]).resolve().parent / "comparison_report.json").resolve()
        comp_report = json.loads(comp_path.read_text(encoding="utf-8")) if comp_path.is_file() else None
        return {"model_version": ver, "comparison_report": comp_report}

    @router.get("/registry")
    def registry_endpoint(
        _principal: AuthenticatedPrincipal = require_role("viewer"),
    ) -> Dict[str, Any]:
        reconcile_registry_and_pointer(store)
        return {
            "active_pointer": get_active_champion_pointer(store),
            "champion": get_champion(store),
            "versions": list_model_versions(store),
            "recent_audit_trail": store.list_audit_trail(limit=50),
        }

    @router.post("/registry/{version_id}/approve")
    def approve_endpoint(
        version_id: str,
        body: ApprovalBody,
        principal: AuthenticatedPrincipal = require_role("admin"),
    ) -> Dict[str, Any]:
        safe_vid = validate_safe_version_id(version_id)
        verified_actor = f"{principal.subject}:{principal.role}"
        try:
            return approve_challenger(store, version_id=safe_vid, approved_by=verified_actor, reason=body.reason)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except (ValueError, PermissionError, RuntimeError) as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc

    @router.post("/registry/{version_id}/reject")
    def reject_endpoint(
        version_id: str,
        body: RejectBody,
        principal: AuthenticatedPrincipal = require_role("admin"),
    ) -> Dict[str, Any]:
        safe_vid = validate_safe_version_id(version_id)
        verified_actor = f"{principal.subject}:{principal.role}"
        try:
            return reject_challenger(store, version_id=safe_vid, actor=verified_actor, reason=body.reason)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.post("/registry/rollback")
    def rollback_endpoint(
        body: RollbackBody,
        principal: AuthenticatedPrincipal = require_role("admin"),
    ) -> Dict[str, Any]:
        safe_vid = validate_safe_version_id(body.target_version_id)
        verified_actor = f"{principal.subject}:{principal.role}"
        try:
            return rollback_champion(
                store,
                target_version_id=safe_vid,
                actor=verified_actor,
                reason=body.reason,
            )
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except (ValueError, RuntimeError) as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc

    return router
