"use client"

import * as React from "react"
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import { BarChart3, RefreshCw } from "lucide-react"
import { cn } from "@/lib/utils"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"

const nf = new Intl.NumberFormat("en-US")

const tickFmt = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "2-digit",
  hour: "2-digit",
  hour12: false,
  timeZone: "Africa/Algiers",
})

function formatHourLabel(iso) {
  if (!iso) return ""
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? String(iso) : tickFmt.format(d)
}

function formatAxis(v) {
  if (Math.abs(v) >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`
  if (Math.abs(v) >= 1_000) return `${Number((v / 1_000).toFixed(1))}k`
  return String(Math.round(v))
}

function ReplayTooltip({ active, payload }) {
  if (!active || !payload || payload.length === 0) return null
  const pt = payload[0]?.payload
  if (!pt) return null
  return (
    <div className="min-w-[190px] rounded-lg border bg-popover p-2.5 text-xs text-popover-foreground shadow-md">
      <p className="mb-1.5 border-b pb-1 font-medium text-foreground">
        {formatHourLabel(pt.time)}
      </p>
      <div className="space-y-1 tabular-nums">
        <div className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <span className="size-2 rounded-full bg-chart-1" />
            Actual
          </span>
          <span className="font-mono font-semibold">{nf.format(Math.round(pt.actual))} tx</span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <span className="size-2 rounded-full bg-chart-2" />
            Forecast (with event)
          </span>
          <span className="font-mono font-semibold">{nf.format(Math.round(pt.forecast))} tx</span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <span className="size-2 rounded-full bg-chart-5" />
            Baseline (no event)
          </span>
          <span className="font-mono">{nf.format(Math.round(pt.baseline))} tx</span>
        </div>
      </div>
    </div>
  )
}

export function isReplayEligible(event) {
  if (!event) return false
  const isDeclared =
    event.kind === "declared" || String(event.id || "").startsWith("DEC_")
  const isApproved = String(event.status || "").toLowerCase() === "approved"
  if (!isDeclared || !isApproved) return false
  const endStr =
    event.rawEndTime || (event.endDate ? `${event.endDate}T23:59:59+01:00` : "")
  const endMs = Date.parse(endStr)
  return !Number.isNaN(endMs) && endMs <= Date.now()
}

export function EventImpactReplay({ event }) {
  const eligible = isReplayEligible(event)
  const [retryKey, setRetryKey] = React.useState(0)
  const requestKey = eligible && event?.id ? `${event.id}|${retryKey}` : ""
  const [result, setResult] = React.useState({
    key: "",
    error: null,
    data: null,
  })

  React.useEffect(() => {
    if (!requestKey || !event?.id) return
    const controller = new AbortController()

    fetch(`/api/events/${encodeURIComponent(event.id)}/replay`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}))
        if (!res.ok) {
          throw new Error(body?.error || `Event replay unavailable (${res.status})`)
        }
        setResult({ key: requestKey, error: null, data: body })
      })
      .catch((err) => {
        if (err?.name === "AbortError") return
        setResult({
          key: requestKey,
          error: err?.message || "Unable to load event replay.",
          data: null,
        })
      })

    return () => controller.abort()
  }, [requestKey, event?.id])

  const state = React.useMemo(
    () => ({
      loading: Boolean(requestKey && result.key !== requestKey),
      error: result.key === requestKey ? result.error : null,
      data: result.key === requestKey ? result.data : null,
    }),
    [requestKey, result]
  )

  if (!eligible) return null

  return (
    <div className="space-y-3 rounded-lg border bg-card p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BarChart3 className="size-4 text-primary" />
          <h4 className="font-display text-base font-normal tracking-tight">
            Event impact replay
          </h4>
        </div>
        {state.data?.available && (
          <Badge variant="outline" className="font-mono text-[10px]">
            {state.data.hours_count} h · {(state.data.channels || []).join(", ")}
          </Badge>
        )}
      </div>

      {state.loading ? (
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-2">
            <Skeleton className="h-14 w-full rounded-md" />
            <Skeleton className="h-14 w-full rounded-md" />
            <Skeleton className="h-14 w-full rounded-md" />
          </div>
          <Skeleton className="h-36 w-full rounded-md" />
        </div>
      ) : state.error ? (
        <div className="flex items-center justify-between gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-xs">
          <span className="text-destructive">{state.error}</span>
          <Button
            type="button"
            size="xs"
            variant="outline"
            className="gap-1"
            onClick={() => setRetryKey((k) => k + 1)}
          >
            <RefreshCw className="size-3" />
            Retry
          </Button>
        </div>
      ) : !state.data?.available ? (
        <p className="rounded-md border border-dashed px-3 py-4 text-center text-xs text-muted-foreground">
          {state.data?.reason ||
            "Replay available once actual volumes for this period are loaded."}
        </p>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <div className="rounded-md border bg-muted/25 px-3 py-2">
              <p className="font-mono text-[10px] tracking-[0.14em] text-muted-foreground uppercase">
                Actual extra
              </p>
              <p
                className={cn(
                  "mt-0.5 text-base font-semibold tabular-nums",
                  state.data.actual_extra >= 0 ? "text-foreground" : "text-muted-foreground"
                )}
              >
                {state.data.actual_extra >= 0 ? "+" : ""}
                {nf.format(Math.round(state.data.actual_extra))} tx
              </p>
            </div>

            <div className="rounded-md border bg-muted/25 px-3 py-2">
              <p className="font-mono text-[10px] tracking-[0.14em] text-muted-foreground uppercase">
                Predicted extra
              </p>
              <p className="mt-0.5 text-base font-semibold text-primary tabular-nums">
                {state.data.predicted_extra >= 0 ? "+" : ""}
                {nf.format(Math.round(state.data.predicted_extra))} tx
              </p>
            </div>

            <div className="rounded-md border bg-muted/25 px-3 py-2">
              <p className="font-mono text-[10px] tracking-[0.14em] text-muted-foreground uppercase">
                Forecast error
              </p>
              <p className="mt-0.5 text-base font-semibold tabular-nums">
                {state.data.error_pct != null
                  ? `${state.data.error_pct >= 0 ? "+" : ""}${state.data.error_pct.toFixed(1)}%`
                  : "—"}
              </p>
            </div>
          </div>

          <div className="h-[175px] w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart
                data={state.data.hours}
                margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  vertical={false}
                  stroke="var(--chart-grid)"
                />
                <XAxis
                  dataKey="time"
                  tickFormatter={formatHourLabel}
                  minTickGap={30}
                  tickLine={false}
                  axisLine={false}
                  fontSize={10}
                  className="fill-muted-foreground"
                />
                <YAxis
                  tickFormatter={formatAxis}
                  tickLine={false}
                  axisLine={false}
                  width={42}
                  fontSize={10}
                  className="fill-muted-foreground"
                />
                <Tooltip content={<ReplayTooltip />} />
                <Line
                  type="monotone"
                  dataKey="actual"
                  name="Actual"
                  stroke="var(--chart-1)"
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="forecast"
                  name="Forecast"
                  stroke="var(--chart-2)"
                  strokeWidth={2}
                  strokeDasharray="5 3"
                  dot={false}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="baseline"
                  name="Baseline"
                  stroke="var(--chart-5)"
                  strokeWidth={1.75}
                  strokeDasharray="2 3"
                  dot={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-3.5 bg-chart-1" />
              Actual
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-3.5 border-t-2 border-dashed border-chart-2" />
              Forecast (with event)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-3.5 border-t-2 border-dotted border-chart-5" />
              Baseline (without event)
            </span>
          </div>
        </>
      )}
    </div>
  )
}
