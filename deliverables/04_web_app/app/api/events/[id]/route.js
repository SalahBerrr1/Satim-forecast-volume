import { NextResponse } from "next/server"
import { jsonError, mapCalendar, mapDeclared, withSession } from "@/lib/server/api"
import { withUser } from "@/lib/server/db"

// GET one event with its audit trail. An event the user may not see is reported as "not found" (no existence leak).
export const GET = withSession(async (session, _request, { params }) => {
  const { id } = await params
  const result = await withUser(session, async (db) => {
    const dec = await db.query(
      `SELECT d.*, b.bank_name, u.full_name AS created_by_name FROM declared_events d
         LEFT JOIN banks b USING (bank_id) LEFT JOIN users u ON u.user_id = d.created_by WHERE d.declared_event_id = $1`, [id])
    const cal = dec.rows.length ? { rows: [] } : await db.query("SELECT * FROM calendar_events WHERE event_id = $1", [id])
    const event = dec.rows[0] ? mapDeclared(dec.rows[0]) : cal.rows[0] ? mapCalendar(cal.rows[0]) : null
    if (!event) return null
    const audit = await db.query(
      `SELECT a.audit_id, a.action, a.actor_user_id, u.full_name AS actor_name, a.action_timestamp, a.field_changed, a.old_value, a.new_value, a.comment
         FROM event_audit_log a LEFT JOIN users u ON u.user_id = a.actor_user_id
        WHERE a.entity_id = $1 ORDER BY a.action_timestamp, a.audit_id`, [id])
    return { ...event, audit: audit.rows }
  })
  if (!result) return jsonError(404, "Event not found")
  return NextResponse.json(result)
})
