import { NextResponse } from "next/server"
import { jsonError, withSession } from "@/lib/server/api"
import { withUser } from "@/lib/server/db"

// POST /api/brief/send — Central Admin only, explicit operator trigger.
// Sends a sanitized JSON summary (no secrets, no personal data beyond bank names) to MAKE_WEBHOOK_URL.
export const POST = withSession(async (session, request) => {
  if (session.role !== "central_admin") {
    return jsonError(403, "Only Central Admin may send the morning brief")
  }

  const webhookUrl = process.env.MAKE_WEBHOOK_URL
  if (!webhookUrl) {
    return jsonError(400, "Sending is not configured (MAKE_WEBHOOK_URL is empty)")
  }

  const body = await request.json().catch(() => ({}))
  const summary = typeof body?.summary === "string" ? body.summary.slice(0, 1500) : ""
  if (!summary) {
    return jsonError(400, "Brief summary is required")
  }

  const payload = {
    sent_at: new Date().toISOString(),
    scope: "All Member Banks",
    summary,
    counts: {
      tomorrow_peaks: Number(body?.counts?.tomorrow_peaks || 0),
      capacity_crossings: Number(body?.counts?.capacity_crossings || 0),
      open_alerts: Number(body?.counts?.open_alerts || 0),
      anomaly_alerts: Number(body?.counts?.anomaly_alerts || 0),
      pending_approvals: Number(body?.counts?.pending_approvals || 0),
    },
    banks: Array.isArray(body?.banks)
      ? body.banks.slice(0, 10).map((b) => ({
          bank_id: String(b.bank_id || ""),
          bank_name: String(b.bank_name || ""),
          error_pct: b.wape_pct ?? null,
          range_coverage_pct: b.coverage_pct ?? null,
        }))
      : [],
  }

  try {
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10000),
    })
    if (!res.ok) {
      return jsonError(502, `Webhook rejected the brief (${res.status})`)
    }
  } catch {
    return jsonError(502, "Failed to reach configured webhook")
  }

  await withUser(session, async (db) => {
    await db.query(
      `INSERT INTO settings (bank_id, key, value, updated_by)
       VALUES (NULL, 'morning_brief_last_sent', $1::jsonb, $2)
       ON CONFLICT ON CONSTRAINT settings_scope_key
       DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [JSON.stringify({ sent_at: payload.sent_at, counts: payload.counts }), session.userId]
    )
  })

  return NextResponse.json({ sent: true, sent_at: payload.sent_at })
})
