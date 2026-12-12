"use client"

import * as React from "react"
import { BellPlus, BellRing, CheckCircle2, Gauge, Info, Loader2, Send, ShieldCheck } from "lucide-react"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { useRole } from "@/components/providers/role-provider"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Skeleton } from "@/components/ui/skeleton"

const nf = new Intl.NumberFormat("en-US")

const crossingFmt = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "Africa/Algiers",
})

function formatCrossingStamp(ts) {
  if (!ts) return ""
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return ""
  return crossingFmt.format(d).replace(",", "")
}

export function formatCountdownLabel(bank, nowMs, fetchedAtMs) {
  if (!bank?.crossing_ts || bank.hours_until_crossing == null) return null
  const targetMs = Date.parse(bank.crossing_ts)
  let remainingMs
  if (!Number.isNaN(targetMs) && targetMs > nowMs) {
    remainingMs = targetMs - nowMs
  } else {
    const elapsed = Math.max(0, nowMs - fetchedAtMs)
    remainingMs = Math.max(0, bank.hours_until_crossing * 3_600_000 - elapsed)
  }
  const totalMinutes = Math.max(0, Math.round(remainingMs / 60_000))
  const hours = Math.floor(totalMinutes / 60)
  const mins = totalMinutes % 60
  if (mins === 0) return `${hours} h`
  return `${hours} h ${String(mins).padStart(2, "0")} m`
}

const LIKELIHOOD_STYLE = {
  high: "border-destructive/30 bg-destructive/10 text-destructive",
  medium: "border-warning/40 bg-warning/10 text-warning",
  low: "border-success/30 bg-success/10 text-success",
}

const LIKELIHOOD_LABEL = {
  high: "High",
  medium: "Medium",
  low: "Low",
}

/**
 * Capacity countdown — reuses the live 168 h forecast to show when each bank crosses 90% of capacity_tx_per_hour,
 * along with the share of upper-scenario hours crossing that threshold (Low / Medium / High likelihood).
 */
export function CapacityCountdownCard({ onAlertCreated }) {
  const { role } = useRole()
  const isCentral = role === "Central Admin"

  const [data, setData] = React.useState(null)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState(null)
  const [creatingFor, setCreatingFor] = React.useState(null)
  const [createdIds, setCreatedIds] = React.useState(() => new Set())
  const [notifyOpen, setNotifyOpen] = React.useState(false)
  const [notifying, setNotifying] = React.useState(false)
  const [nowMs, setNowMs] = React.useState(() => Date.now())
  const [fetchedAtMs, setFetchedAtMs] = React.useState(() => Date.now())

  React.useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 60_000)
    return () => clearInterval(id)
  }, [])

  React.useEffect(() => {
    const controller = new AbortController()
    fetch("/api/capacity-countdown", {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}))
        if (!res.ok) {
          throw new Error(body?.error || `Capacity countdown unavailable (${res.status})`)
        }
        const tsNow = Date.now()
        setFetchedAtMs(tsNow)
        setNowMs(tsNow)
        setData(body)
        setError(null)
      })
      .catch((err) => {
        if (err?.name === "AbortError") return
        setError(err?.message || "Capacity countdown unavailable")
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [])

  const handleCreateAlert = async (bank) => {
    if (!bank || creatingFor === bank.bank_id) return
    setCreatingFor(bank.bank_id)
    try {
      const countdown = formatCountdownLabel(bank, nowMs, fetchedAtMs)
      const crossingStamp = formatCrossingStamp(bank.crossing_ts)
      const message = bank.crossing_ts
        ? `Capacity countdown — ${bank.bank_id} reaches 90% of capacity in ${countdown} (${crossingStamp}): ${nf.format(Math.round(bank.crossing_p50))} of ${nf.format(Math.round(bank.capacity_tx_per_hour))} tx/h`
        : `Capacity watch sync — ${bank.bank_id}: peak upper scenario reaches ${Math.round((bank.peak_p90_share || 0) * 100)}% of capacity`

      const res = await fetch("/api/alerts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bank_id: bank.bank_id,
          peak_hour: bank.crossing_ts || bank.peak_ts,
          horizon_h: bank.hours_until_crossing ?? 24,
          forecast_p50: bank.crossing_p50 ?? bank.peak_p50,
          forecast_p90: bank.peak_p90,
          priority: bank.crossing_ts ? "high" : "medium",
          message,
          reason: `${bank.p90_crossing_hours} of ${bank.total_hours} forecast hours exceed 90% of hourly capacity in the upper scenario (${bank.likelihood} likelihood).`,
        }),
      })

      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(body?.error || `Could not create alert (${res.status})`)
      }

      setCreatedIds((prev) => new Set(prev).add(bank.bank_id))
      if (body.created) {
        toast.success(`Capacity alert created for ${bank.bank_id}`)
      } else {
        toast.success(`Alerts refreshed for ${bank.bank_id}`, {
          description: "Open alerts have been updated from the latest forecast.",
        })
      }
      onAlertCreated?.()
    } catch (err) {
      toast.error("Could not create capacity alert", {
        description: err?.message || "Please try again.",
      })
    } finally {
      setCreatingFor(null)
    }
  }

  const handleConfirmNotify = async () => {
    if (!isCentral || notifying) return
    setNotifying(true)
    try {
      const res = await fetch("/api/capacity-countdown/notify", { method: "POST" })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body?.error || `Notification failed (${res.status})`)
      toast.success("On-call notification sent", {
        description: `Sent capacity summary for ${body.banks_count ?? 0} bank(s).`,
      })
      setData((prev) =>
        prev ? { ...prev, last_notified: { sent_at: body.sent_at, banks_count: body.banks_count } } : prev
      )
      setNotifyOpen(false)
    } catch (err) {
      toast.error("Could not notify on-call", {
        description: err?.message || "Please try again.",
      })
    } finally {
      setNotifying(false)
    }
  }

  const banks = Array.isArray(data?.banks) ? data.banks : []
  const crossingBanks = banks.filter((b) => Boolean(b.crossing_ts) || Boolean(b.alert_triggered))

  return (
    <Card className="ui-lift">
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 pb-3">
        <div className="flex items-start gap-2.5">
          <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
            <Gauge className="size-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <CardTitle className="font-display text-lg font-normal tracking-tight">
                Capacity countdown
              </CardTitle>
              <Popover>
                <PopoverTrigger
                  render={
                    <button
                      type="button"
                      aria-label="How capacity likelihood is computed"
                      className="inline-flex size-5 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    />
                  }
                >
                  <Info className="size-3.5" />
                </PopoverTrigger>
                <PopoverContent side="bottom" align="start" className="w-80 text-xs leading-relaxed">
                  <p className="font-semibold text-foreground">How this is computed</p>
                  <p className="mt-1 text-muted-foreground">
                    The countdown marks the first hour in the 7-day forecast where expected bank-wide traffic reaches 90% of hourly capacity.
                  </p>
                  <p className="mt-1.5 text-muted-foreground">
                    The likelihood label (Low, Medium, High) reflects the share of 7-day hours where the upper forecast range crosses 90% of capacity — it is a horizon-share indicator, not a statistical probability.
                  </p>
                </PopoverContent>
              </Popover>
            </div>
            <CardDescription className="text-xs">
              {isCentral
                ? "Top 3 banks closest to 90% of hourly capacity across the next 7 days"
                : "Time until bank-wide traffic reaches 90% of your hourly capacity"}
            </CardDescription>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-[11px] tracking-[0.16em] text-muted-foreground uppercase">
            Threshold · 90% ({data?.lead_time_hours ?? 48} h lead)
          </span>
          {isCentral && data && (
            data.webhook_configured ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => setNotifyOpen(true)}
                className="gap-1.5"
              >
                <Send className="size-3" />
                Notify on-call
              </Button>
            ) : (
              <span className="text-[11px] text-muted-foreground">
                On-call webhook not configured
              </span>
            )
          )}
        </div>
      </CardHeader>

      <CardContent>
        {loading ? (
          <div className="grid gap-3 md:grid-cols-3">
            <Skeleton className="h-24 w-full rounded-lg" />
          </div>
        ) : error ? (
          <div className="rounded-lg border border-dashed px-4 py-5 text-xs text-muted-foreground">
            {error}
          </div>
        ) : banks.length === 0 ? (
          <div className="rounded-lg border border-dashed px-4 py-5 text-xs text-muted-foreground">
            Not enough data yet to compute capacity countdown.
          </div>
        ) : (
          <div
            className={cn(
              "grid gap-3",
              banks.length > 1 ? "grid-cols-1 md:grid-cols-3" : "grid-cols-1"
            )}
          >
            {banks.map((bank) => {
              const hasCrossing = Boolean(bank.crossing_ts)
              const countdown = formatCountdownLabel(
                bank,
                nowMs,
                fetchedAtMs
              )
              const crossingStamp = formatCrossingStamp(bank.crossing_ts)
              const likelihoodKey = bank.likelihood || "low"
              const p90SharePct = Math.round((bank.p90_crossing_share || 0) * 100)
              const isAlertDone = createdIds.has(bank.bank_id)

              return (
                <div
                  key={bank.bank_id}
                  className={cn(
                    "flex flex-col justify-between gap-3 rounded-xl border p-3.5",
                    hasCrossing
                      ? "border-serious/35 bg-serious/5"
                      : "border-border bg-muted/25"
                  )}
                >
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-foreground">
                        {bank.bank_id} · {bank.bank_name}
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {bank.has_open_alert || bank.alert_triggered || isAlertDone ? (
                          <Badge
                            variant="outline"
                            className="gap-1 border-serious/40 bg-serious/10 text-[10px] font-medium text-serious"
                          >
                            <BellRing className="size-2.5" />
                            Alert active
                          </Badge>
                        ) : (
                          <Badge
                            variant="outline"
                            className="gap-1 text-[10px] font-medium text-muted-foreground"
                          >
                            <ShieldCheck className="size-2.5" />
                            Monitoring
                          </Badge>
                        )}
                        <Badge
                          variant="outline"
                          className={cn(
                            "text-[10px] font-medium",
                            LIKELIHOOD_STYLE[likelihoodKey] || LIKELIHOOD_STYLE.low
                          )}
                        >
                          {LIKELIHOOD_LABEL[likelihoodKey] || "Low"} likelihood ({p90SharePct}% of hrs)
                        </Badge>
                      </div>
                    </div>

                    {hasCrossing ? (
                      <p className="text-sm font-medium text-foreground tabular-nums">
                        {bank.bank_id} reaches 90% of capacity in{" "}
                        <span className="font-mono font-semibold text-serious">
                          {countdown}
                        </span>{" "}
                        — {crossingStamp}
                      </p>
                    ) : (
                      <p className="text-sm font-medium text-success">
                        No capacity risk in the next 7 days
                      </p>
                    )}

                    <p className="text-xs text-muted-foreground tabular-nums">
                      Capacity {nf.format(Math.round(bank.capacity_tx_per_hour))} tx/h
                      {" · "}Peak expected {Math.round((bank.peak_p50_share || 0) * 100)}%
                      {" · "}Upper range {Math.round((bank.peak_p90_share || 0) * 100)}%
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-2 border-t pt-2.5">
                    <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                      {bank.p90_crossing_hours}/{bank.total_hours} h above 90% (upper)
                    </span>
                    <Button
                      type="button"
                      size="xs"
                      variant={hasCrossing ? "default" : "outline"}
                      disabled={creatingFor === bank.bank_id}
                      onClick={() => handleCreateAlert(bank)}
                      className="gap-1.5"
                    >
                      {creatingFor === bank.bank_id ? (
                        <Loader2 className="size-3 animate-spin" />
                      ) : isAlertDone ? (
                        <CheckCircle2 className="size-3" />
                      ) : (
                        <BellPlus className="size-3" />
                      )}
                      {isAlertDone ? "Alert synced" : "Create alert"}
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
        {isCentral && data?.last_notified?.sent_at && (
          <p className="mt-2.5 text-[11px] text-muted-foreground">
            Last on-call dispatch: {formatCrossingStamp(data.last_notified.sent_at)}
          </p>
        )}
      </CardContent>

      <Dialog open={notifyOpen} onOpenChange={setNotifyOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="font-display text-xl font-normal">
              Notify SATIM on-call
            </DialogTitle>
            <DialogDescription className="text-xs">
              Send a short JSON capacity countdown summary to the configured webhook? No credentials or personal data are included.
            </DialogDescription>
          </DialogHeader>
          <div className="rounded-md border bg-muted/25 p-3 text-xs text-muted-foreground tabular-nums">
            {crossingBanks.length > 0
              ? `${crossingBanks.length} bank(s) flagged within the ${data?.lead_time_hours ?? 48} h lead window or 7-day horizon.`
              : "No banks currently cross 90% of capacity in the next 7 days; sending will report 0 banks at risk."}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={notifying}
              onClick={() => setNotifyOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={notifying}
              onClick={handleConfirmNotify}
              className="gap-1.5"
            >
              {notifying && <Loader2 className="size-3.5 animate-spin" />}
              Send notification
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  )
}

export function CapacityWatchCard(props) {
  return <CapacityCountdownCard {...props} />
}
