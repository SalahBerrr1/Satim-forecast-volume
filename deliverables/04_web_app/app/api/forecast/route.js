import { NextResponse } from "next/server"
import { withSession } from "@/lib/server/api"

// The forecasting backend endpoint (/forecast) is not connected yet. No fallback or invented numbers:
// the UI shows an explicit "forecast unavailable" state until the backend answers.
export const GET = withSession(async () =>
  NextResponse.json({ error: "Forecast unavailable: the forecasting backend is not connected yet", historical: [], forecast: [] }, { status: 503 }))
