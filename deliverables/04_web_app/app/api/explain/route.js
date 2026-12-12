import { NextResponse } from "next/server"
import { jsonError, withSession } from "@/lib/server/api"
import { callForecastApi, forecastBankFor } from "@/lib/server/forecast-api"

const CHANNELS = ["GAB", "MOBILE", "ECOMMERCE", "TPE", "GUICHET"]

// GET ?ts=...&channel=MOBILE[&bank_id=BNK_02 for central admin]
// Proxies to the live forecasting API /explain (per-feature contributions grouped into plain-language factors).
export const GET = withSession(async (session, request) => {
  const url = new URL(request.url)
  const ts = url.searchParams.get("ts")
  if (!ts) return jsonError(400, "ts query parameter is required")
  const rawChannel = url.searchParams.get("channel") || "MOBILE"
  if (!CHANNELS.includes(rawChannel)) return jsonError(400, "Invalid channel")
  const bank = forecastBankFor(session, url.searchParams.get("bank_id"))
  try {
    const r = await callForecastApi(
      `/explain?bank_id=${encodeURIComponent(bank)}&ts=${encodeURIComponent(ts)}&channel=${encodeURIComponent(rawChannel)}`
    )
    if (!r.ok) {
      const status = r.status === 404 ? 404 : r.status === 400 || r.status === 422 ? 400 : 503
      return jsonError(status, r.data?.detail ? String(r.data.detail) : "Explanation unavailable")
    }
    return NextResponse.json(r.data)
  } catch {
    return jsonError(503, "Explanation unavailable: the forecasting backend is not reachable")
  }
})
