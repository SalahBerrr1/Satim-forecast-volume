"use client"

import * as React from "react"
import { CheckCircle2, XCircle, Building2, CalendarDays, Clock, Radio, EyeOff } from "lucide-react"
import { toast } from "sonner"
import { useRole } from "@/components/providers/role-provider"
import { EventAuditTrail } from "@/components/events/event-audit-trail"
import { MaintenanceAdvisorPanel } from "@/components/events/maintenance-advisor-panel"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"

const fmt = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Algiers" })
const when = (v) => (v ? fmt.format(new Date(v)) : "—")
const STATUS_VARIANT = { pending: "default", approved: "secondary", rejected: "destructive" }

/**
 * Real approvals queue. Rules (enforced by PostgreSQL RLS, mirrored here only to hide buttons):
 * the bank admin validates organisation_uniquement events of their own bank; the central admin validates the others.
 * A pending or rejected event never changes a forecast.
 */
export function ApprovalsView() {
  const { roleKey, roleConfig, userProfile } = useRole()
  const [events, setEvents] = React.useState([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState(null)
  const [reload, setReload] = React.useState(0)
  const [busy, setBusy] = React.useState(null)
  const [openAudit, setOpenAudit] = React.useState(null)

  React.useEffect(() => {
    let alive = true
    fetch("/api/events", { cache: "no-store" })
      .then(async (res) => {
        const body = await res.json().catch(() => [])
        if (!res.ok) throw new Error(body?.error || `Unable to load events (${res.status})`)
        if (!alive) return
        setEvents((Array.isArray(body) ? body : []).filter((e) => e.kind === "declared"))
        setError(null)
      })
      .catch((err) => alive && setError(err.message))
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
  }, [reload])

  const canValidate = React.useCallback(
    (e) =>
      e.validation_status === "en_attente" &&
      ((roleKey === "bank_admin" && e.bank_id === userProfile?.bankId && e.visibility === "organisation_uniquement") ||
        (roleKey === "central_admin" && e.visibility !== "organisation_uniquement")),
    [roleKey, userProfile]
  )

  const decide = async (e, decision) => {
    setBusy(e.id)
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(e.id)}/decision`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision, comment: `${decision === "approve" ? "Approved" : "Rejected"} by ${roleConfig.label}` }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body?.error || `Decision failed (${res.status})`)
      toast.success(`${decision === "approve" ? "Approved" : "Rejected"} "${e.title}"`, { description: "Recorded in the audit trail" })
      setReload((r) => r + 1)
    } catch (err) {
      toast.error("Decision not recorded", { description: err.message })
    } finally {
      setBusy(null)
    }
  }

  const queue = events.filter(canValidate)
  const others = events.filter((e) => !canValidate(e)).slice(-12).reverse()

  if (loading) return <Skeleton className="h-40 w-full rounded-xl" />
  if (error) return <Card className="border-destructive/40"><CardContent className="py-8 text-sm text-destructive">{error}</CardContent></Card>

  const renderCard = (e, actionable) => (
    <Card key={e.id}>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs text-muted-foreground">{e.id}</span>
          <Badge variant="outline">{e.category}</Badge>
          <Badge variant={STATUS_VARIANT[e.status] || "outline"}>{e.status}</Badge>
          <Badge variant="outline" className="gap-1">
            {e.visibility === "organisation_uniquement" ? <EyeOff className="size-3" /> : <Radio className="size-3" />}
            {e.visibility === "organisation_uniquement" ? "bank only" : "network"}
          </Badge>
          <Badge variant="outline">impact {e.impact}</Badge>
        </div>
        <CardTitle className="text-base">{e.title}</CardTitle>
        {e.description && <CardDescription>{e.description}</CardDescription>}
      </CardHeader>
      <CardContent className="grid gap-3 text-xs text-muted-foreground">
        <div className="flex flex-wrap gap-x-4 gap-y-1.5">
          <span className="inline-flex items-center gap-1.5"><Building2 className="size-3.5" />{e.bank_name || e.bank_id} · {e.created_by_name || e.created_by}</span>
          <span className="inline-flex items-center gap-1.5"><CalendarDays className="size-3.5" />{when(e.start_time)} → {when(e.end_time)}</span>
          <span className="inline-flex items-center gap-1.5"><Clock className="size-3.5" />declared {when(e.declared_at)}</span>
          <span>channels: {e.channels}</span>
        </div>
        {actionable && e.category === "maintenance ou incident planifié" && e.bank_id && (
          <MaintenanceAdvisorPanel
            bankId={e.bank_id}
            channel={String(e.channels || "").split(",").filter(Boolean).length === 1 ? String(e.channels).trim() : "ALL"}
            startIso={e.start_time}
            endIso={e.end_time}
            readOnly
          />
        )}
        {openAudit === e.id && <EventAuditTrail key={e.id} eventId={e.id} />}
      </CardContent>
      <CardFooter className="justify-between gap-2">
        <Button size="sm" variant="ghost" onClick={() => setOpenAudit(openAudit === e.id ? null : e.id)}>
          {openAudit === e.id ? "Hide audit trail" : "Audit trail"}
        </Button>
        {actionable ? (
          <div className="flex gap-2">
            <Button size="sm" variant="outline" className="gap-1.5" disabled={busy === e.id} onClick={() => decide(e, "reject")}>
              <XCircle className="size-3.5" /> Reject
            </Button>
            <Button size="sm" className="gap-1.5" disabled={busy === e.id} onClick={() => decide(e, "approve")}>
              <CheckCircle2 className="size-3.5" /> Approve
            </Button>
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">
            {e.status === "pending" ? "Awaiting the authorised validator" : `${e.status}${e.validated_by ? ` by ${e.validated_by}` : ""}`}
          </span>
        )}
      </CardFooter>
    </Card>
  )

  return (
    <div className="flex flex-col gap-6">
      <div>
        <div className="flex items-center gap-2">
          <h1 className="font-display text-[38px] leading-[1.05] font-normal tracking-[-0.015em] sm:text-[42px]">Approvals</h1>
          <Badge variant={queue.length > 0 ? "default" : "secondary"}>{queue.length} to validate</Badge>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          {roleKey === "central_admin"
            ? "Declarations visible to the network wait for the central admin. Bank-only declarations are validated by each bank's admin."
            : "Bank-only declarations of your bank wait for you. Network declarations are validated by the central admin."}{" "}
          A pending or rejected event never changes a forecast.
        </p>
      </div>
      {queue.length === 0 ? (
        <Card className="border-dashed"><CardContent className="py-8 text-center text-sm text-muted-foreground">Nothing waiting for your validation.</CardContent></Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">{queue.map((e) => renderCard(e, true))}</div>
      )}
      {others.length > 0 && (
        <div className="grid gap-3">
          <h3 className="text-sm font-semibold text-muted-foreground">Recent declarations you can see</h3>
          <div className="grid gap-4 md:grid-cols-2">{others.map((e) => renderCard(e, false))}</div>
        </div>
      )}
    </div>
  )
}
