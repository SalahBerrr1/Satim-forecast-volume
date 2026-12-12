import { NextResponse } from "next/server"
import { jsonError, withSession } from "@/lib/server/api"
import { withUser } from "@/lib/server/db"
import { callForecastApi } from "@/lib/server/forecast-api"

// GET /api/events/[id]/replay
// Compares actual hourly volume vs with-event forecast vs without-event baseline over the event window.
// Strictly scoped: a bank only sees replays of its own events; central admin sees all.
export const GET = withSession(async (session, _request, { params }) => {
  const { id } = await params
  if (!id || !/^DEC_\d{4,}$/.test(id)) {
    return jsonError(404, "Event not found")
  }

  const row = await withUser(session, async (db) => {
    const res = await db.query(
      `SELECT declared_event_id, bank_id, validation_status, start_datetime, end_datetime
         FROM declared_events
        WHERE declared_event_id = $1`,
      [id]
    )
    return res.rows[0] || null
  })

  if (!row || (session.role !== "central_admin" && row.bank_id !== session.bankId)) {
    return jsonError(404, "Event not found")
  }

  if (row.validation_status !== "approuvé") {
    return NextResponse.json({
      event_id: id,
      bank_id: row.bank_id,
      available: false,
      reason: "Replay is only available for approved events",
    })
  }

  if (new Date(row.end_datetime) > new Date()) {
    return NextResponse.json({
      event_id: id,
      bank_id: row.bank_id,
      available: false,
      reason: "Replay is only available after the event has ended",
    })
  }

  try {
    const r = await callForecastApi(`/events/${encodeURIComponent(id)}/replay`, { timeoutMs: 30000 })
    if (!r.ok) {
      const status = r.status === 404 ? 404 : r.status === 400 ? 400 : 503
      return jsonError(status, r.data?.detail || "Event replay unavailable")
    }
    return NextResponse.json(r.data)
  } catch {
    return jsonError(503, "Event replay unavailable: the forecasting backend is not reachable")
  }
})
