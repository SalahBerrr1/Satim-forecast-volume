import { NextResponse } from "next/server"
import { jsonError, withSession } from "@/lib/server/api"
import { withUser } from "@/lib/server/db"
import { callForecastApi } from "@/lib/server/forecast-api"

const CHANNELS = new Set(["GAB", "MOBILE", "ECOMMERCE", "TPE", "GUICHET", "ALL"])

// GET /api/outage-impact?incident_id=..  OR  ?bank_id=..&start=..&end=..(&channel=..)
// Enforces RLS via PostgreSQL when resolving incident_id and returns 403 if non-central requests another bank.
export const GET = withSession(async (session, request) => {
  const { searchParams } = new URL(request.url)
  const isCentral = session.role === "central_admin"
  const incidentId = searchParams.get("incident_id")
  const requestedBank = searchParams.get("bank_id")
  const start = searchParams.get("start")
  const end = searchParams.get("end")
  const rawChannel = searchParams.get("channel")
  const channel = rawChannel ? rawChannel.trim().toUpperCase() : ""

  if (channel && !CHANNELS.has(channel)) {
    return jsonError(400, "Invalid channel")
  }

  let qs
  if (incidentId) {
    if (!/^\d+$/.test(incidentId)) {
      return jsonError(400, "Invalid incident_id")
    }
    const alert = await withUser(session, async (db) => {
      const res = await db.query(
        "SELECT alert_id, bank_id, channel, peak_hour, incident_end FROM alerts WHERE alert_id = $1",
        [Number(incidentId)]
      )
      return res.rows[0] || null
    })
    if (!alert) {
      return jsonError(404, "Incident not found")
    }
    const startTs = new Date(alert.peak_hour)
    const endTs = alert.incident_end
      ? new Date(alert.incident_end)
      : new Date(startTs.getTime() + 3_600_000)
    qs = new URLSearchParams({
      bank_id: alert.bank_id,
      start: startTs.toISOString(),
      end: endTs.toISOString(),
    })
    if (alert.channel) qs.set("channel", alert.channel)
  } else {
    if (requestedBank && !/^BNK_\d{2}$/.test(requestedBank)) {
      return jsonError(400, "Invalid bank_id")
    }
    if (!isCentral && requestedBank && requestedBank !== session.bankId) {
      return jsonError(403, "You may only view outage impact reports for your own bank")
    }
    const bankId = isCentral ? requestedBank || "BNK_01" : session.bankId
    if (!start || !end) {
      return jsonError(400, "Provide incident_id, or bank_id with start and end")
    }
    qs = new URLSearchParams({ bank_id: bankId, start, end })
    if (channel) qs.set("channel", channel)
  }

  try {
    const r = await callForecastApi(`/outage-impact?${qs.toString()}`)
    if (!r.ok) {
      return jsonError(
        r.status === 404 ? 404 : r.status === 400 ? 400 : 503,
        r.data?.detail || "Outage impact report unavailable"
      )
    }
    return NextResponse.json(r.data)
  } catch {
    return jsonError(503, "Outage impact report unavailable: the forecasting backend is not reachable")
  }
})
