import { NextResponse } from "next/server"
import { jsonError, withSession } from "@/lib/server/api"
import { callForecastApi, forecastBankFor } from "@/lib/server/forecast-api"

const CHANNELS = ["GAB", "MOBILE", "ECOMMERCE", "TPE", "GUICHET"]

// GET ?channel=MOBILE[&bank_id=BNK_02 for the central admin] → next 168 h from the saved models (P10/P50/P90, peak flag).
// No fallback numbers: if the forecasting API is down the UI shows "forecast unavailable".
export const GET = withSession(async (session, request) => {
  const url = new URL(request.url)
  const channel = CHANNELS.includes(url.searchParams.get("channel")) ? url.searchParams.get("channel") : "MOBILE"
  const bank = forecastBankFor(session, url.searchParams.get("bank_id"))
  try {
    const r = await callForecastApi(`/forecast?bank_id=${encodeURIComponent(bank)}&channel=${channel}`)
    if (!r.ok) return jsonError(r.status === 404 ? 404 : 503, r.data?.detail || "Forecast unavailable")
    return NextResponse.json(r.data)
  } catch {
    return NextResponse.json({ error: "Forecast unavailable: the forecasting backend is not reachable", historical: [], forecast: [] }, { status: 503 })
  }
})
