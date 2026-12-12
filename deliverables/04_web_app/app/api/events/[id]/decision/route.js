import { NextResponse } from "next/server"
import { jsonError, mapDeclared, withSession } from "@/lib/server/api"
import { withUser } from "@/lib/server/db"
import { refreshAlerts } from "@/lib/server/forecast-api"

// POST { decision: "approve" | "reject", comment } — validation rights are enforced by PostgreSQL RLS (policy dec_validate):
// the bank admin validates organisation_uniquement events of their own bank, the central admin validates the others.
// The audit trigger records APPROVE / REJECT with the actor and the comment.
export const POST = withSession(async (session, request, { params }) => {
  const { id } = await params
  const body = await request.json().catch(() => ({}))
  const next = body.decision === "approve" ? "approuvé" : body.decision === "reject" ? "rejeté" : null
  if (!next) return jsonError(400, "decision must be 'approve' or 'reject'")
  if (!["bank_admin", "central_admin"].includes(session.role)) return jsonError(403, "Only administrators can validate events")
  const comment = body.comment ? String(body.comment).slice(0, 500) : `${next} from the approvals page`
  const row = await withUser(session, async (db) => {
    const { rows } = await db.query(
      `UPDATE declared_events SET validation_status = $2, validated_by = $3, validated_at = now()
        WHERE declared_event_id = $1 AND validation_status = 'en_attente' RETURNING *`, [id, next, session.userId])
    return rows[0]
  }, { comment })
  if (!row) return jsonError(404, "No pending event you are allowed to validate with this id")
  await refreshAlerts() // an approved event now changes the forecast → regenerate the alerts
  return NextResponse.json(mapDeclared(row))
})
