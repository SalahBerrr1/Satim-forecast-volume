import { NextResponse } from "next/server"
import { jsonError, withSession } from "@/lib/server/api"
import { callForecastApi } from "@/lib/server/forecast-api"

// GET /api/trust[?bank_id=BNK_01]
// Central admin sees all banks (or a chosen bank); bank roles only ever see their own bank.
export const GET = withSession(async (session, request) => {
  const url = new URL(request.url)
  const requested = url.searchParams.get("bank_id")
  let path = "/trust"
  if (session.role === "central_admin") {
    if (requested && /^BNK_\d{2}$/.test(requested)) {
      path = `/trust?bank_id=${encodeURIComponent(requested)}`
    }
  } else {
    path = `/trust?bank_id=${encodeURIComponent(session.bankId)}`
  }

  try {
    const r = await callForecastApi(path, { timeoutMs: 30000 })
    if (!r.ok) {
      return jsonError(
        r.status === 404 ? 404 : 503,
        r.data?.detail || "Trust score unavailable"
      )
    }
    return NextResponse.json(r.data)
  } catch {
    return jsonError(
      503,
      "Trust score unavailable: the forecasting backend is not reachable"
    )
  }
})
