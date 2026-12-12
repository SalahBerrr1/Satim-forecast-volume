import "server-only"
import { NextResponse, connection } from "next/server"
import { getSession } from "@/lib/server/session"

export function jsonError(status, error) {
  return NextResponse.json({ error }, { status })
}

/** Wrap a route handler: requires a valid session, passes it as the first argument, maps errors to JSON. */
export function withSession(handler) {
  return async (request, context) => {
    await connection() // per-user data: always run at request time, never prerendered at build (Cache Components)
    let session
    try {
      session = await getSession()
    } catch (error) {
      console.error("session lookup failed:", error.message)
      return jsonError(503, "Database unavailable")
    }
    if (!session) return jsonError(401, "Not signed in")
    try {
      return await handler(session, request, context)
    } catch (error) {
      if (error?.code === "42501") return jsonError(403, "Not allowed")            // insufficient_privilege / RLS violation
      if (error?.code === "23514" || error?.code === "22P02" || error?.code === "23502") return jsonError(400, "Invalid data")
      console.error("API error:", error)
      return jsonError(500, "Server error")
    }
  }
}

// ---- mapping database rows to the shape the UI already consumes (lib/api-mappers.js) ----------------------------
const IMPACT = { faible: "low", moyen: "medium", "élevé": "high" }
const IMPACT_IN = { low: "faible", medium: "moyen", high: "élevé" }
const STATUS = { "approuvé": "approved", "rejeté": "rejected", en_attente: "pending", "confirmé": "confirmed", "estimé": "estimated", "proposé": "proposed" }

export const toDbImpact = (v) => IMPACT_IN[String(v || "").toLowerCase()] || (["faible", "moyen", "élevé"].includes(v) ? v : null)

export function mapDeclared(r) {
  return {
    id: r.declared_event_id, kind: "declared", title: r.title, category: r.event_type, event_type: r.event_type,
    start_time: r.start_datetime, end_time: r.end_datetime, impact: IMPACT[r.declared_impact] || r.declared_impact,
    status: STATUS[r.validation_status] || r.validation_status, validation_status: r.validation_status,
    visibility: r.visibility, channels: r.channels_concerned, description: r.description,
    bank_id: r.bank_id, bank_name: r.bank_name ?? null, created_by: r.created_by, created_by_name: r.created_by_name ?? null,
    declared_at: r.declared_at, validated_by: r.validated_by, validated_at: r.validated_at,
  }
}

export function mapCalendar(r) {
  return {
    id: r.event_id, kind: "calendar", title: r.title, category: r.category, start_time: r.start_datetime, end_time: r.end_datetime,
    impact: IMPACT[r.expected_impact] || r.expected_impact, status: STATUS[r.validation_status] || r.validation_status,
    validation_status: r.validation_status, scope: r.scope, channels: r.channels_concerned, description: r.description,
    source: r.source, confidence: r.confidence_level != null ? Number(r.confidence_level) : null, bank_id: null, bank_name: null,
  }
}

const ALERT_TITLE = {
  "capacity watch": "Capacity watch",
  "unexpected drop": "Unexpected drop — possible outage",
  "unexpected surge": "Unexpected surge",
}

export function mapAlert(r) {
  return {
    id: String(r.alert_id), title: ALERT_TITLE[r.alert_type] || "Expected volume peak",
    alert_type: r.alert_type, severity: r.priority, message: r.message, reason: r.reason, suggested_action: r.suggested_action,
    bank_id: r.bank_id, bank_name: r.bank_name ?? null, channel: r.channel, horizon_h: r.horizon_h, peak_hour: r.peak_hour,
    forecast_p50: r.forecast_p50 != null ? Number(r.forecast_p50) : null, forecast_p90: r.forecast_p90 != null ? Number(r.forecast_p90) : null,
    normal_level: r.normal_level != null ? Number(r.normal_level) : null, peak_probability: r.peak_probability != null ? Number(r.peak_probability) : null,
    incident_scope: r.incident_scope ?? null, incident_end: r.incident_end ?? null,
    created_at: r.created_at, status: r.status, is_acknowledged: r.status === "acknowledged",
    acknowledged_by: r.acknowledged_by, acknowledged_at: r.acknowledged_at,
  }
}
