import { NextResponse } from "next/server"
import { jsonError, withSession } from "@/lib/server/api"
import { callForecastApi, forecastBankFor } from "@/lib/server/forecast-api"

// POST { channels, start_datetime, end_datetime, event_type, impact[, bank_id for the central admin] }
// → the forecast with a hypothetical APPROVED declared event vs the current one. Nothing is stored.
export const POST = withSession(async (session, request) => {
  const b = await request.json().catch(() => ({}))
  const body = { ...b, bank_id: forecastBankFor(session, b.bank_id) }
  try {
    const r = await callForecastApi("/whatif", { method: "POST", body, timeoutMs: 30000 })
    if (!r.ok) return jsonError(r.status === 400 || r.status === 422 ? 400 : 503, r.data?.detail ? JSON.stringify(r.data.detail) : "What-if unavailable")
    return NextResponse.json(r.data)
  } catch {
    return jsonError(503, "What-if unavailable: the forecasting backend is not reachable")
  }
})
