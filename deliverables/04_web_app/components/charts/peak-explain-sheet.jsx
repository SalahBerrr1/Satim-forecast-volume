"use client"

import * as React from "react"
import { motion, useReducedMotion } from "motion/react"
import { ArrowDownRight, ArrowUpRight, CalendarClock, RefreshCw, Sparkles } from "lucide-react"
import { cn } from "@/lib/utils"
import { Eyebrow } from "@/components/brand/motion-text"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"

const nf = new Intl.NumberFormat("en-US")
const EASE = [0.22, 1, 0.36, 1]

const hourFmt = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "Africa/Algiers",
})

function formatTimestamp(ts) {
  if (!ts) return "Selected hour"
  const d = new Date(ts)
  return Number.isNaN(d.getTime()) ? String(ts) : hourFmt.format(d)
}

export function PeakExplainSheet({
  open,
  onOpenChange,
  ts,
  bankId,
  channel = "MOBILE",
}) {
  const reduceMotion = useReducedMotion()
  const [retryKey, setRetryKey] = React.useState(0)
  const requestKey = open && ts ? `${ts}|${bankId || ""}|${channel}|${retryKey}` : ""
  const [result, setResult] = React.useState({
    key: "",
    error: null,
    data: null,
  })

  React.useEffect(() => {
    if (!requestKey) return
    const controller = new AbortController()

    const params = new URLSearchParams({ ts, channel })
    if (bankId) params.set("bank_id", bankId)

    fetch(`/api/explain?${params.toString()}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}))
        if (!res.ok) {
          throw new Error(body?.error || `Explanation unavailable (${res.status})`)
        }
        setResult({ key: requestKey, error: null, data: body })
      })
      .catch((err) => {
        if (err?.name === "AbortError") return
        setResult({
          key: requestKey,
          error: err?.message || "Unable to explain this hour right now.",
          data: null,
        })
      })

    return () => controller.abort()
  }, [requestKey, ts, bankId, channel])

  const state = React.useMemo(
    () => ({
      loading: Boolean(requestKey && result.key !== requestKey),
      error: result.key === requestKey ? result.error : null,
      data: result.key === requestKey ? result.data : null,
    }),
    [requestKey, result]
  )

  const factors = React.useMemo(
    () => (Array.isArray(state.data?.factors) ? state.data.factors : []),
    [state.data]
  )
  const maxAbsEffect = React.useMemo(() => {
    if (factors.length === 0) return 1
    return Math.max(
      1,
      ...factors.map((f) => Math.abs(Number(f.effect_pct) || 0))
    )
  }, [factors])

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-md">
        <SheetHeader className="border-b pb-4">
          <Eyebrow className="mb-1.5">Peak Explanation · {channel}</Eyebrow>
          <SheetTitle className="font-display text-2xl font-normal tracking-tight">
            Why this peak?
          </SheetTitle>
          <SheetDescription className="font-mono text-xs tabular-nums">
            {formatTimestamp(ts)}
            {state.data?.bank_id ? ` · ${state.data.bank_id}` : bankId ? ` · ${bankId}` : ""}
          </SheetDescription>
        </SheetHeader>

        <div className="flex flex-1 flex-col gap-5 p-4">
          {state.loading ? (
            <div className="space-y-4">
              <Skeleton className="h-16 w-full rounded-lg" />
              <div className="space-y-3">
                <Skeleton className="h-10 w-full rounded-md" />
                <Skeleton className="h-10 w-full rounded-md" />
                <Skeleton className="h-10 w-full rounded-md" />
                <Skeleton className="h-10 w-full rounded-md" />
              </div>
              <Skeleton className="h-20 w-full rounded-lg" />
            </div>
          ) : state.error ? (
            <div className="flex flex-col items-start gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm">
              <p className="font-medium text-destructive">Explanation unavailable</p>
              <p className="text-xs text-muted-foreground">{state.error}</p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="gap-1.5"
                onClick={() => setRetryKey((k) => k + 1)}
              >
                <RefreshCw className="size-3.5" />
                Try again
              </Button>
            </div>
          ) : !state.data || factors.length === 0 ? (
            <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
              Not enough data yet to explain this hour.
            </div>
          ) : (
            <motion.div
              initial={reduceMotion ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4, ease: EASE }}
              className="flex flex-col gap-5"
            >
              {/* Plain-language summary */}
              <div className="rounded-xl border border-primary/20 bg-primary/5 p-4">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-mono text-[11px] tracking-[0.18em] text-primary uppercase">
                    <Sparkles className="size-3.5" />
                    Summary
                  </span>
                  {state.data.expected_peak && (
                    <Badge variant="destructive" className="text-[11px]">
                      Expected volume peak
                    </Badge>
                  )}
                </div>
                <p className="text-sm leading-relaxed font-medium text-foreground">
                  {state.data.summary}
                </p>
              </div>

              {/* Factor contributions */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-mono text-[11px] tracking-[0.2em] text-muted-foreground uppercase">
                    Main drivers
                  </h3>
                  <span className="text-[11px] text-muted-foreground">
                    Relative to baseline
                  </span>
                </div>

                <div className="space-y-2.5">
                  {factors.map((item, idx) => {
                    const effect = Number(item.effect_pct) || 0
                    const isUp = item.direction === "up"
                    const widthPct = Math.max(
                      6,
                      Math.min(100, (Math.abs(effect) / maxAbsEffect) * 100)
                    )
                    const sign = effect >= 0 ? "+" : ""

                    return (
                      <div
                        key={item.factor}
                        className="rounded-lg border bg-card p-3"
                      >
                        <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
                          <span className="font-medium text-foreground">
                            {item.factor}
                          </span>
                          <span
                            className={cn(
                              "inline-flex items-center gap-0.5 font-mono font-semibold tabular-nums",
                              isUp ? "text-serious" : "text-success"
                            )}
                          >
                            {isUp ? (
                              <ArrowUpRight className="size-3.5" />
                            ) : (
                              <ArrowDownRight className="size-3.5" />
                            )}
                            {sign}
                            {effect.toFixed(1)}%
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                          <motion.div
                            initial={reduceMotion ? { width: `${widthPct}%` } : { width: 0 }}
                            animate={{ width: `${widthPct}%` }}
                            transition={{
                              duration: 0.4,
                              delay: reduceMotion ? 0 : idx * 0.04,
                              ease: EASE,
                            }}
                            className={cn(
                              "h-full rounded-full",
                              isUp ? "bg-serious" : "bg-success"
                            )}
                          />
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>

              {/* Expected volume & interval */}
              <div className="grid grid-cols-2 gap-3 rounded-xl border bg-muted/30 p-3.5 text-xs">
                <div>
                  <p className="font-mono text-[10px] tracking-[0.16em] text-muted-foreground uppercase">
                    Expected volume
                  </p>
                  <p className="mt-1 text-lg font-semibold text-foreground tabular-nums">
                    {nf.format(Math.round(state.data.volume))} tx/h
                  </p>
                </div>
                <div>
                  <p className="font-mono text-[10px] tracking-[0.16em] text-muted-foreground uppercase">
                    Typical level
                  </p>
                  <p className="mt-1 text-lg font-semibold text-muted-foreground tabular-nums">
                    {nf.format(Math.round(state.data.normal))} tx/h
                  </p>
                </div>
                <div className="col-span-2 border-t pt-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">Expected range (80% interval)</span>
                    <span className="font-mono font-medium text-foreground tabular-nums">
                      {nf.format(Math.round(state.data.lower_bound))} –{" "}
                      {nf.format(Math.round(state.data.upper_bound))} tx/h
                    </span>
                  </div>
                </div>
              </div>

              {/* Active events */}
              {Array.isArray(state.data.active_events) &&
                state.data.active_events.length > 0 && (
                  <div className="space-y-2 rounded-lg border bg-card p-3.5 text-xs">
                    <div className="flex items-center gap-1.5 font-mono text-[10px] tracking-[0.16em] text-muted-foreground uppercase">
                      <CalendarClock className="size-3.5 text-primary" />
                      Active events during this hour
                    </div>
                    <ul className="space-y-1 text-foreground">
                      {state.data.active_events.map((title) => (
                        <li key={title} className="leading-snug">
                          • {title}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
            </motion.div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
