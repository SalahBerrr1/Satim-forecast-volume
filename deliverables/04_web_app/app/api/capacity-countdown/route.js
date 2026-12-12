import { NextResponse } from "next/server"
import { jsonError, withSession } from "@/lib/server/api"
import { withUser } from "@/lib/server/db"
import { callForecastApi } from "@/lib/server/forecast-api"

// GET: capacity countdown from the existing 168 h forecast + open capacity alert state.
// Central admin gets the top 3 banks closest to 90% of capacity; bank staff get only their own bank.
export const GET = withSession(async (session) => {
  const isCentral = session.role === "central_admin"
  const path = isCentral
    ? "/capacity-countdown"
    : `/capacity-countdown?bank_id=${encodeURIComponent(session.bankId)}`
  try {
    const [r, dbState] = await Promise.all([
      callForecastApi(path),
      withUser(session, async (db) => {
        const alertRows = (
          await db.query(
            "SELECT DISTINCT bank_id FROM alerts WHERE alert_type = 'capacity watch' AND status = 'open'"
          )
        ).rows
        let lastNotified = null
        if (isCentral) {
          const s = (
            await db.query(
              "SELECT value, updated_at FROM settings WHERE bank_id IS NULL AND key = 'capacity_oncall_last_notified'"
            )
          ).rows[0]
          lastNotified = s ? { ...s.value, updated_at: s.updated_at } : null
        }
        return {
          openAlertBanks: new Set(alertRows.map((x) => x.bank_id)),
          lastNotified,
        }
      }),
    ])
    if (!r.ok) return jsonError(r.status === 404 ? 404 : 503, r.data?.detail || "Capacity countdown unavailable")
    const banksRaw = Array.isArray(r.data?.banks) ? r.data.banks : []
    const visibleBanks = isCentral ? banksRaw.slice(0, 3) : banksRaw
    const banks = visibleBanks.map((b) => ({
      ...b,
      has_open_alert: dbState.openAlertBanks.has(b.bank_id),
    }))
    return NextResponse.json({
      origin: r.data?.origin ?? null,
      threshold_share: r.data?.threshold_share ?? 0.9,
      lead_time_hours: r.data?.lead_time_hours ?? 48,
      webhook_configured: isCentral ? Boolean(process.env.MAKE_WEBHOOK_URL) : false,
      last_notified: dbState.lastNotified,
      banks,
    })
  } catch {
    return jsonError(503, "Capacity countdown unavailable: the forecasting backend is not reachable")
  }
})
