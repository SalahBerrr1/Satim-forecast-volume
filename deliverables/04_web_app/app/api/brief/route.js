import { NextResponse } from "next/server"
import { mapAlert, mapDeclared, withSession } from "@/lib/server/api"
import { withUser } from "@/lib/server/db"
import { callForecastApi } from "@/lib/server/forecast-api"

// GET /api/brief
// Aggregates role-scoped daily briefing data using RLS (withUser) and live backend services.
export const GET = withSession(async (session) => {
  const isCentral = session.role === "central_admin"
  const isAdmin = isCentral || session.role === "bank_admin"

  const dbData = await withUser(session, async (db) => {
    const alertRows = (
      await db.query(
        `SELECT a.*, b.bank_name
           FROM alerts a
           JOIN banks b USING (bank_id)
          WHERE a.status = 'open'
          ORDER BY a.created_at DESC, a.alert_id DESC
          LIMIT 200`
      )
    ).rows

    let pendingRows = []
    if (isAdmin) {
      pendingRows = (
        await db.query(
          `SELECT d.*, b.bank_name, u.full_name AS created_by_name
             FROM declared_events d
             LEFT JOIN banks b USING (bank_id)
             LEFT JOIN users u ON u.user_id = d.created_by
            WHERE d.validation_status = 'en_attente'
            ORDER BY d.start_datetime`
        )
      ).rows
    }

    const lastSentRow = (
      await db.query(
        `SELECT value, updated_at FROM settings WHERE bank_id IS NULL AND key = 'morning_brief_last_sent' LIMIT 1`
      )
    ).rows[0]

    return {
      openAlerts: alertRows.map(mapAlert),
      pendingApprovals: pendingRows.map(mapDeclared),
      lastSent: lastSentRow ? { ...lastSentRow.value, updated_at: lastSentRow.updated_at } : null,
    }
  })

  const bankQuery = isCentral ? "" : `?bank_id=${encodeURIComponent(session.bankId)}`
  const [countdownRes, trustRes] = await Promise.allSettled([
    callForecastApi(`/capacity-countdown${bankQuery}`, { timeoutMs: 20000 }),
    callForecastApi(`/trust${bankQuery}`, { timeoutMs: 25000 }),
  ])

  const countdownBanks =
    countdownRes.status === "fulfilled" && countdownRes.value.ok
      ? (countdownRes.value.data?.banks || []).slice(0, isCentral ? 3 : 1)
      : []
  const trustBanks =
    trustRes.status === "fulfilled" && trustRes.value.ok
      ? trustRes.value.data?.banks || []
      : []

  // Tomorrow's expected peaks: open expected-peak alerts within the first 24-48h horizon
  const tomorrowPeaks = dbData.openAlerts.filter(
    (a) => a.alert_type === "expected volume peak" && Number(a.horizon_h) <= 48
  )
  const anomalyAlerts = dbData.openAlerts.filter(
    (a) => a.alert_type === "unexpected drop" || a.alert_type === "unexpected surge"
  )
  const crossingBanks = countdownBanks.filter((b) => Boolean(b.crossing_ts))

  const avgError =
    trustBanks.length > 0
      ? (trustBanks.reduce((acc, b) => acc + Number(b.wape_pct || 0), 0) / trustBanks.length).toFixed(1)
      : null
  const avgCoverage =
    trustBanks.length > 0
      ? Math.round(
          trustBanks.reduce((acc, b) => acc + Number(b.coverage_pct || 0), 0) / trustBanks.length
        )
      : null

  const scopeLabel = isCentral
    ? "the national network"
    : `${session.bankName || session.bankId}`

  const parts = [
    `Morning brief for ${scopeLabel}: ${tomorrowPeaks.length} expected peak alert(s) in the next 48 hours`,
    `${dbData.openAlerts.length} open alert(s) overall (${anomalyAlerts.length} recent anomaly flag(s))`,
    crossingBanks.length > 0
      ? `${crossingBanks.length} bank(s) projected to cross 90% of hourly capacity within 7 days`
      : "no 90% capacity crossings projected in the next 7 days",
  ]
  if (isAdmin) {
    parts.push(`${dbData.pendingApprovals.length} event declaration(s) awaiting approval`)
  }
  if (avgError !== null && avgCoverage !== null) {
    parts.push(`last 7 days forecast accuracy at ${avgError}% error with ${avgCoverage}% inside the forecast range`)
  }
  const summary = parts.join("; ") + "."

  return NextResponse.json({
    generated_at: new Date().toISOString(),
    role: session.role,
    scope: isCentral ? "All Member Banks" : session.bankId,
    summary,
    tomorrow_peaks: tomorrowPeaks,
    capacity_risks: countdownBanks,
    open_alerts: dbData.openAlerts,
    anomaly_alerts: anomalyAlerts,
    pending_approvals: dbData.pendingApprovals,
    trust_scores: trustBanks,
    webhook_configured: Boolean(process.env.MAKE_WEBHOOK_URL),
    can_send_brief: isCentral && Boolean(process.env.MAKE_WEBHOOK_URL),
    last_sent: dbData.lastSent,
  })
})
