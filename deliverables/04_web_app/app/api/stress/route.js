import { NextResponse } from "next/server"
import { jsonError, withSession } from "@/lib/server/api"
import { callForecastApi } from "@/lib/server/forecast-api"

// GET /api/stress[?bank_id=BNK_01]
// Central admin sees all 5 banks across 168h; bank staff see ONLY their own bank.
export const GET = withSession(async (session, request) => {
  const url = new URL(request.url)
  const requested = url.searchParams.get("bank_id")
  let path = "/stress"
  if (session.role === "central_admin") {
    if (requested && /^BNK_\d{2}$/.test(requested)) {
      path = `/stress?bank_id=${encodeURIComponent(requested)}`
    }
  } else {
    path = `/stress?bank_id=${encodeURIComponent(session.bankId)}`
  }

  try {
    const r = await callForecastApi(path, { timeoutMs: 30000 })
    if (!r.ok) {
      return jsonError(
        r.status === 404 ? 404 : 503,
        r.data?.detail || "Stress map unavailable"
      )
    }
    return NextResponse.json(r.data)
  } catch {
    return jsonError(
      503,
      "Stress map unavailable: the forecasting backend is not reachable"
    )
  }
})
