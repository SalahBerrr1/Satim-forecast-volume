import { NextResponse } from "next/server"
import { jsonError, mapCalendar, mapDeclared, toDbImpact, withSession } from "@/lib/server/api"
import { withUser } from "@/lib/server/db"

// GET: the national calendar + the declared events this user may see (PostgreSQL RLS decides; no route returns all rows).
export const GET = withSession(async (session) => {
  const data = await withUser(session, async (db) => {
    const cal = await db.query("SELECT * FROM calendar_events ORDER BY start_datetime")
    const dec = await db.query(
      `SELECT d.*, b.bank_name, u.full_name AS created_by_name
         FROM declared_events d LEFT JOIN banks b USING (bank_id) LEFT JOIN users u ON u.user_id = d.created_by
        ORDER BY d.start_datetime`
    )
    return [...cal.rows.map(mapCalendar), ...dec.rows.map(mapDeclared)]
  })
  return NextResponse.json(data)
})

const CHANNELS = ["TPE", "GAB", "ECOMMERCE", "MOBILE", "GUICHET"]
const VISIBILITY = ["publié_immédiatement", "soumis_validation", "organisation_uniquement"]

// POST: declare an event for the user's own bank. It is always created "en_attente" and changes no forecast until validated.
export const POST = withSession(async (session, request) => {
  const b = await request.json().catch(() => ({}))
  const bankId = session.role === "central_admin" ? b.bank_id : session.bankId
  if (session.role === "central_admin" && !b.bank_id) return createCalendarEvent(session, b)
  const start = b.start_datetime || b.start_time, end = b.end_datetime || b.end_time || start
  const channels = (Array.isArray(b.channels) ? b.channels : String(b.channels || b.channels_concerned || "").split(","))
    .map((c) => String(c).trim().toUpperCase()).filter((c) => CHANNELS.includes(c))
  const impact = toDbImpact(b.impact)
  const visibility = VISIBILITY.includes(b.visibility) ? b.visibility : "soumis_validation"
  if (!bankId || !b.title || !start || !impact || channels.length === 0) {
    return jsonError(400, "title, start time, impact, at least one channel (and bank_id for the central admin) are required")
  }
  const row = await withUser(session, async (db) => {
    const { rows } = await db.query(
      `INSERT INTO declared_events (bank_id, created_by, title, event_type, start_datetime, end_datetime, channels_concerned,
                                    declared_impact, description, visibility)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
      [bankId, session.userId, String(b.title).slice(0, 200), String(b.category || b.event_type || "promotion commerçant").slice(0, 80),
       start, end, channels.join(","), impact, b.description ? String(b.description).slice(0, 2000) : null, visibility]
    )
    return rows[0]
  }, { comment: "declared from the web app" })
  return NextResponse.json(mapDeclared(row), { status: 201 })
})

// The central admin has no bank: an event they add goes to the national calendar (RLS: only the central admin may write it).
async function createCalendarEvent(session, b) {
  const start = b.start_datetime || b.start_time, end = b.end_datetime || b.end_time || start
  const channels = (Array.isArray(b.channels) ? b.channels : String(b.channels || "").split(","))
    .map((c) => String(c).trim().toUpperCase()).filter((c) => CHANNELS.includes(c))
  const impact = toDbImpact(b.impact)
  if (!b.title || !start || !impact || channels.length === 0) return jsonError(400, "title, start time, impact and at least one channel are required")
  const row = await withUser(session, async (db) => {
    const { rows } = await db.query(
      `INSERT INTO calendar_events (event_id, title, category, start_datetime, end_datetime, scope, channels_concerned, expected_impact,
                                    description, source, validation_status, confidence_level, responsible_user)
       SELECT 'CAL_' || lpad((coalesce(max(substring(event_id from 5)::int), 0) + 1)::text, 4, '0'), $1, $2, $3, $4, 'national', $5, $6, $7,
              'Central admin (web app)', 'confirmé', 1.0, $8 FROM calendar_events RETURNING *`,
      [String(b.title).slice(0, 200), String(b.category || "échéance administrative ou financière").slice(0, 80), start, end,
       channels.join(","), impact, b.description ? String(b.description).slice(0, 2000) : null, session.userId])
    return rows[0]
  }, { comment: "added to the national calendar from the web app" })
  return NextResponse.json(mapCalendar(row), { status: 201 })
}
