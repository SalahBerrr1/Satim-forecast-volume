import { NextResponse } from "next/server"
import { jsonError, withSession } from "@/lib/server/api"
import { callForecastApi } from "@/lib/server/forecast-api"

// GET /api/explain/global
// Proxies the precomputed global explainability summary (no bank-private data; session required).
export const GET = withSession(async () => {
  try {
    const r = await callForecastApi("/explain/global")
    if (!r.ok) {
      return jsonError(
        r.status === 404 ? 404 : 503,
        r.data?.detail || "Global explanations unavailable"
      )
    }
    return NextResponse.json(r.data)
  } catch {
    return jsonError(
      503,
      "Global explanations unavailable: the forecasting backend is not reachable"
    )
  }
})
