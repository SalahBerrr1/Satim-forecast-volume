import { NextResponse } from "next/server"
import { jsonError, withSession } from "@/lib/server/api"
import { withUser } from "@/lib/server/db"
import { callForecastApi } from "@/lib/server/forecast-api"

// POST /api/capacity-countdown/notify — Central Admin only, explicit operator trigger.
// Sends a sanitized JSON capacity countdown summary to MAKE_WEBHOOK_URL (never auto-sent, no secrets).
export const POST = withSession(async (session) => {
  if (session.role !== "central_admin") {
    return jsonError(403, "Only Central Admin may notify on-call")
  }

  const webhookUrl = process.env.MAKE_WEBHOOK_URL
  if (!webhookUrl) {
    return jsonError(400, "On-call notification is not configured (MAKE_WEBHOOK_URL is empty)")
  }

  let countdownData
  try {
    const r = await callForecastApi("/capacity-countdown")
    if (!r.ok) {
      return jsonError(503, r.data?.detail || "Capacity countdown unavailable")
    }
    countdownData = r.data
  } catch {
    return jsonError(503, "Capacity countdown unavailable: the forecasting backend is not reachable")
  }

  const allBanks = Array.isArray(countdownData?.banks) ? countdownData.banks : []
  const flagged = allBanks.filter((b) => b.alert_triggered || b.crossing_ts)
  const payload = {
    event: "capacity_countdown_oncall",
    sent_at: new Date().toISOString(),
    lead_time_hours: countdownData?.lead_time_hours ?? 48,
    threshold_share: countdownData?.threshold_share ?? 0.9,
    banks_at_risk_count: flagged.length,
    banks: flagged.slice(0, 5).map((b) => ({
      bank_id: String(b.bank_id),
      bank_name: String(b.bank_name),
      crossing_ts: b.crossing_ts,
      hours_until_crossing: b.hours_until_crossing,
      crossing_p50: b.crossing_p50,
      capacity_tx_per_hour: b.capacity_tx_per_hour,
      likelihood: b.likelihood,
    })),
  }

  try {
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10000),
    })
    if (!res.ok) {
      return jsonError(502, `Webhook rejected on-call notification (${res.status})`)
    }
  } catch {
    return jsonError(502, "Failed to reach configured webhook")
  }

  await withUser(session, async (db) => {
    await db.query(
      `INSERT INTO settings (bank_id, key, value, updated_by)
       VALUES (NULL, 'capacity_oncall_last_notified', $1::jsonb, $2)
       ON CONFLICT ON CONSTRAINT settings_scope_key
       DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [JSON.stringify({ sent_at: payload.sent_at, banks_count: flagged.length }), session.userId]
    )
  })

  return NextResponse.json({
    notified: true,
    sent_at: payload.sent_at,
    banks_count: flagged.length,
  })
})
