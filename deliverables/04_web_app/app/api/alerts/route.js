import { NextResponse } from "next/server"
import { jsonError, mapAlert, withSession } from "@/lib/server/api"
import { withUser } from "@/lib/server/db"
import { callForecastApi } from "@/lib/server/forecast-api"

// GET: alerts of the user's bank (all banks for the central admin) — RLS policy alerts_read. Alerts are produced by the
// forecasting backend from the saved models; the browser never creates them.
export const GET = withSession(async (session) => {
  const rows = await withUser(session, async (db) =>
    (await db.query("SELECT a.*, b.bank_name FROM alerts a JOIN banks b USING (bank_id) ORDER BY a.created_at DESC, a.alert_id DESC LIMIT 500")).rows)
  return NextResponse.json(rows.map(mapAlert))
})

// POST: create a capacity watch alert (central admin) or trigger backend alert refresh (all authenticated roles under RLS).
export const POST = withSession(async (session, request) => {
  const b = await request.json().catch(() => ({}))
  if (session.role === "central_admin" && b.bank_id && b.peak_hour && b.message) {
    if (!/^BNK_\d{2}$/.test(b.bank_id)) return jsonError(400, "Invalid bank_id")
    const priority = ["low", "medium", "high"].includes(b.priority) ? b.priority : "high"
    const row = await withUser(session, async (db) => {
      const inserted = await db.query(
        `INSERT INTO alerts (bank_id, channel, alert_type, priority, horizon_h, peak_hour, forecast_p50, forecast_p90, message, reason, suggested_action)
         VALUES ($1, 'ALL', 'capacity watch', $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING *, (SELECT bank_name FROM banks WHERE bank_id = $1) AS bank_name`,
        [
          b.bank_id,
          priority,
          Number.isFinite(Number(b.horizon_h)) ? Number(b.horizon_h) : 24,
          b.peak_hour,
          b.forecast_p50 != null ? Number(b.forecast_p50) : null,
          b.forecast_p90 != null ? Number(b.forecast_p90) : null,
          String(b.message).slice(0, 400),
          b.reason ? String(b.reason).slice(0, 400) : "Capacity countdown alert triggered from dashboard",
          b.suggested_action ? String(b.suggested_action).slice(0, 400) : "Review capacity planning with the bank's technical operations team.",
        ]
      )
      return inserted.rows[0]
    })
    return NextResponse.json({ created: true, alert: mapAlert(row) }, { status: 201 })
  }

  try {
    const refresh = await callForecastApi("/alerts/refresh", { method: "POST", timeoutMs: 30000 })
    if (!refresh.ok) return jsonError(503, refresh.data?.detail || "Alert refresh unavailable")
    const rows = await withUser(session, async (db) =>
      (await db.query("SELECT a.*, b.bank_name FROM alerts a JOIN banks b USING (bank_id) ORDER BY a.created_at DESC, a.alert_id DESC LIMIT 500")).rows)
    return NextResponse.json({ refreshed: true, alerts: rows.map(mapAlert) })
  } catch {
    return jsonError(503, "Alert refresh unavailable: the forecasting backend is not reachable")
  }
})

// PATCH { id }: acknowledge an alert of the user's own bank.
export const PATCH = withSession(async (session, request) => {
  const { id } = await request.json().catch(() => ({}))
  if (!id) return jsonError(400, "Alert id is required")
  const row = await withUser(session, async (db) =>
    (await db.query(
      `UPDATE alerts SET status = 'acknowledged', acknowledged_by = $2, acknowledged_at = now()
        WHERE alert_id = $1 RETURNING *`, [id, session.userId])).rows[0])
  if (!row) return jsonError(404, "Alert not found")
  return NextResponse.json(mapAlert(row))
})
