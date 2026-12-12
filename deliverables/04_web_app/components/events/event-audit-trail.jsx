"use client"

import * as React from "react"
import { History } from "lucide-react"
import { Badge } from "@/components/ui/badge"

const ACTION_VARIANT = { CREATE: "outline", UPDATE: "secondary", APPROVE: "default", REJECT: "destructive" }
const fmt = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Algiers" })

/** Audit trail of one event, read from /api/events/[id] (written by a database trigger — it cannot be skipped).
 *  Render with key={eventId} so a new event starts from a fresh loading state. */
export function EventAuditTrail({ eventId }) {
  const [state, setState] = React.useState({ loading: true, rows: [], error: null })

  React.useEffect(() => {
    if (!eventId) return
    let alive = true
    fetch(`/api/events/${encodeURIComponent(eventId)}`, { cache: "no-store" })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(body?.error || `Audit trail unavailable (${res.status})`)
        if (alive) setState({ loading: false, rows: body.audit || [], error: null })
      })
      .catch((err) => alive && setState({ loading: false, rows: [], error: err.message }))
    return () => {
      alive = false
    }
  }, [eventId])

  return (
    <div className="grid gap-2">
      <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
        <History className="size-3.5" /> Audit trail
      </div>
      {state.loading ? (
        <p className="text-xs text-muted-foreground">Loading…</p>
      ) : state.error ? (
        <p className="text-xs text-destructive">{state.error}</p>
      ) : state.rows.length === 0 ? (
        <p className="text-xs text-muted-foreground">No recorded change.</p>
      ) : (
        <ol className="grid max-h-48 gap-1.5 overflow-y-auto pr-1">
          {state.rows.map((r) => (
            <li key={r.audit_id} className="rounded-md border px-2.5 py-1.5 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant={ACTION_VARIANT[r.action] || "outline"}>{r.action}</Badge>
                <span className="font-medium">{r.actor_name || r.actor_user_id}</span>
                <span className="text-muted-foreground">{r.action_timestamp ? fmt.format(new Date(r.action_timestamp)) : ""}</span>
              </div>
              {r.field_changed && (
                <div className="mt-0.5 text-muted-foreground">
                  {r.field_changed}: <span className="line-through">{r.old_value ?? "—"}</span> → <strong className="text-foreground">{r.new_value ?? "—"}</strong>
                </div>
              )}
              {r.comment && <div className="mt-0.5 italic text-muted-foreground">“{r.comment}”</div>}
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
