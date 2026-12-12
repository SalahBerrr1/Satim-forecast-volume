"use client"

import * as React from "react"
import { AlertTriangle, CheckCircle2, Clock, Sparkles } from "lucide-react"
import { cn } from "@/lib/utils"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"

const slotDayFmt = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "Africa/Algiers",
})

const slotTimeFmt = new Intl.DateTimeFormat("en-US", {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "Africa/Algiers",
})

const algiersDateFmt = new Intl.DateTimeFormat("en-CA", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  timeZone: "Africa/Algiers",
})

export function parseSlotToAlgiersInputs(slot) {
  if (!slot?.start || !slot?.end) return null
  const s = new Date(slot.start)
  const e = new Date(slot.end)
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return null
  return {
    startDate: algiersDateFmt.format(s),
    startTime: slotTimeFmt.format(s),
    endDate: algiersDateFmt.format(e),
    endTime: slotTimeFmt.format(e),
  }
}

function formatSlotWindow(startIso, endIso) {
  const s = new Date(startIso)
  const e = new Date(endIso)
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return "—"
  return `${slotDayFmt.format(s)}–${slotTimeFmt.format(e)}`
}

export function MaintenanceAdvisorPanel({
  bankId,
  channel,
  startIso,
  endIso,
  durationH,
  onSelectSlot,
  readOnly = false,
  className,
}) {
  const requestKey = React.useMemo(() => {
    if (!bankId) return ""
    const qs = new URLSearchParams({ bank_id: bankId })
    if (channel) qs.set("channel", channel)
    if (startIso) qs.set("start", startIso)
    if (endIso) qs.set("end", endIso)
    if (durationH) qs.set("duration_h", String(durationH))
    return `/api/maintenance-advice?${qs.toString()}`
  }, [bankId, channel, startIso, endIso, durationH])

  const [state, setState] = React.useState({ key: "", data: null, error: null })

  React.useEffect(() => {
    if (!requestKey) return
    const controller = new AbortController()
    fetch(requestKey, { cache: "no-store", signal: controller.signal })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(body?.error || `Maintenance advisor unavailable (${res.status})`)
        setState({ key: requestKey, data: body, error: null })
      })
      .catch((err) => {
        if (err?.name === "AbortError") return
        setState({ key: requestKey, data: null, error: err?.message || "Maintenance advisor unavailable" })
      })
    return () => controller.abort()
  }, [requestKey])

  if (!requestKey) return null

  const loading = state.key !== requestKey
  const data = state.key === requestKey ? state.data : null
  const error = state.key === requestKey ? state.error : null

  return (
    <div
      className={cn(
        "space-y-2.5 rounded-lg border bg-muted/25 p-3 text-xs",
        className
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-mono text-[11px] tracking-[0.14em] text-muted-foreground uppercase">
          <Sparkles className="size-3.5 text-primary" />
          <span>Maintenance slot advisor</span>
        </div>
        {data && (
          <Badge variant="outline" className="font-mono text-[10px]">
            {data.bank_id} · {data.channel} · {data.duration_h} h
          </Badge>
        )}
      </div>

      {loading ? (
        <div className="space-y-2">
          <Skeleton className="h-8 w-full rounded-md" />
          <Skeleton className="h-14 w-full rounded-md" />
        </div>
      ) : error ? (
        <p className="text-xs text-muted-foreground">{error}</p>
      ) : !data ? null : (
        <>
          {data.requested?.in_horizon ? (
            data.requested.warning ? (
              <div className="flex items-start gap-2 rounded-md border border-serious/40 bg-serious/10 px-2.5 py-2 text-serious">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                <div className="space-y-0.5">
                  <p className="font-medium leading-snug">{data.requested.warning}</p>
                  <p className="text-[11px] text-foreground/80 tabular-nums">
                    Peak load during slot: {data.requested.max_capacity_pct}% of hourly capacity
                    {data.requested.has_expected_peak ? " · falls on an expected volume peak" : ""}
                  </p>
                </div>
              </div>
            ) : (
              <div className="flex items-start gap-2 rounded-md border border-success/35 bg-success/10 px-2.5 py-2 text-success">
                <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" />
                <p className="leading-snug tabular-nums">
                  Low-impact slot — max {data.requested.max_capacity_pct}% of capacity, no expected volume peaks or overlapping approved events.
                </p>
              </div>
            )
          ) : data.requested?.note ? (
            <p className="text-[11px] text-muted-foreground">{data.requested.note}</p>
          ) : null}

          {Array.isArray(data.suggestions) && data.suggestions.length > 0 ? (
            <div className="space-y-1.5">
              <p className="font-mono text-[10px] tracking-[0.12em] text-muted-foreground uppercase">
                Quieter options in the next 7 days {readOnly ? "" : "(click to fill dates)"}
              </p>
              <div className="grid gap-1.5">
                {data.suggestions.map((slot, idx) => {
                  const pctText =
                    slot.vs_requested_pct != null
                      ? `${slot.vs_requested_pct > 0 ? "+" : ""}${Math.round(slot.vs_requested_pct)}% volume`
                      : null
                  const content = (
                    <>
                      <span className="flex items-center gap-1.5 font-medium text-foreground">
                        <Clock className="size-3 text-primary" />
                        {formatSlotWindow(slot.start, slot.end)}
                      </span>
                      <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                        {pctText ? `${pctText} · ` : ""}
                        {slot.max_capacity_pct}% of capacity
                      </span>
                    </>
                  )
                  return readOnly || !onSelectSlot ? (
                    <div
                      key={`${slot.start}-${idx}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-background/60 px-2.5 py-1.5"
                    >
                      {content}
                    </div>
                  ) : (
                    <Button
                      key={`${slot.start}-${idx}`}
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => onSelectSlot(slot)}
                      className="h-auto w-full flex-wrap justify-between gap-2 px-2.5 py-1.5 text-left text-xs font-normal hover:border-primary/50 hover:bg-primary/5"
                    >
                      {content}
                    </Button>
                  )
                })}
              </div>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              No peak-free alternative windows available in the next 7 days.
            </p>
          )}
        </>
      )}
    </div>
  )
}
