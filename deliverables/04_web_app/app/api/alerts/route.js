import { NextResponse } from "next/server"
import { jsonError, mapAlert, withSession } from "@/lib/server/api"
import { withUser } from "@/lib/server/db"

// GET: alerts of the user's bank (all banks for the central admin) — RLS policy alerts_read. Alerts are produced by the
// forecasting backend from the saved models; the browser never creates them.
export const GET = withSession(async (session) => {
  const rows = await withUser(session, async (db) =>
    (await db.query("SELECT a.*, b.bank_name FROM alerts a JOIN banks b USING (bank_id) ORDER BY a.created_at DESC, a.alert_id DESC LIMIT 500")).rows)
  return NextResponse.json(rows.map(mapAlert))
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
