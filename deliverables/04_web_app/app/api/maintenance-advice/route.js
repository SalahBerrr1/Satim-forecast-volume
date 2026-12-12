import { NextResponse } from "next/server"
import { jsonError, withSession } from "@/lib/server/api"
import { callForecastApi } from "@/lib/server/forecast-api"

const CHANNELS = new Set(["GAB", "MOBILE", "ECOMMERCE", "TPE", "GUICHET", "ALL"])

// GET /api/maintenance-advice?bank_id=..&channel=..&start=..&end=..&duration_h=..
// Session required: non-central users may only query their own bank_id (403 on foreign bank_id).
export const GET = withSession(async (session, request) => {
  const { searchParams } = new URL(request.url)
  const isCentral = session.role === "central_admin"
  const requestedBank = searchParams.get("bank_id")

  if (requestedBank && !/^BNK_\d{2}$/.test(requestedBank)) {
    return jsonError(400, "Invalid bank_id")
  }
  if (!isCentral && requestedBank && requestedBank !== session.bankId) {
    return jsonError(403, "You may only request maintenance advice for your own bank")
  }

  const bankId = isCentral ? requestedBank || "BNK_01" : session.bankId
  const rawChannel = searchParams.get("channel")
  const channel = rawChannel ? rawChannel.trim().toUpperCase() : ""
  if (channel && !CHANNELS.has(channel)) {
    return jsonError(400, "Invalid channel")
  }

  const params = new URLSearchParams({ bank_id: bankId })
  if (channel) params.set("channel", channel)
  for (const key of ["start", "end", "duration_h"]) {
    const val = searchParams.get(key)
    if (val) params.set(key, val)
  }

  try {
    const r = await callForecastApi(`/maintenance-advice?${params.toString()}`)
    if (!r.ok) {
      return jsonError(r.status === 404 ? 404 : r.status === 400 ? 400 : 503, r.data?.detail || "Maintenance advisor unavailable")
    }
    return NextResponse.json(r.data)
  } catch {
    return jsonError(503, "Maintenance advisor unavailable: the forecasting backend is not reachable")
  }
})
