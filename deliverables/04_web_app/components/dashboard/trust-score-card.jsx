"use client"

import * as React from "react"
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  Info,
  Minus,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { useRole } from "@/components/providers/role-provider"
import { Badge } from "@/components/ui/badge"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Skeleton } from "@/components/ui/skeleton"

export const TRUST_BADGE_STYLE = {
  Good: {
    icon: CheckCircle2,
    badgeClass: "border-success/30 bg-success/10 text-success",
  },
  Fair: {
    icon: Eye,
    badgeClass: "border-warning/40 bg-warning/10 text-warning",
  },
  Watch: {
    icon: AlertTriangle,
    badgeClass: "border-serious/35 bg-serious/10 text-serious",
  },
}

const TREND_META = {
  better: {
    icon: TrendingDown,
    label: "Improving vs prior 7 days",
    className: "text-success",
  },
  worse: {
    icon: TrendingUp,
    label: "Higher error vs prior 7 days",
    className: "text-serious",
  },
  stable: {
    icon: Minus,
    label: "Steady vs prior 7 days",
    className: "text-muted-foreground",
  },
}

export function TrustScoreCard() {
  const { role } = useRole()
  const isCentral = role === "Central Admin"
  const [result, setResult] = React.useState({
    loading: true,
    error: null,
    data: null,
  })

  React.useEffect(() => {
    const controller = new AbortController()
    fetch("/api/trust", { cache: "no-store", signal: controller.signal })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}))
        if (!res.ok) {
          throw new Error(body?.error || `Trust score unavailable (${res.status})`)
        }
        setResult({ loading: false, error: null, data: body })
      })
      .catch((err) => {
        if (err?.name === "AbortError") return
        setResult({
          loading: false,
          error: err?.message || "Trust score unavailable.",
          data: null,
        })
      })
    return () => controller.abort()
  }, [])

  const banks = Array.isArray(result.data?.banks) ? result.data.banks : []

  return (
    <Card className="ui-lift">
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 pb-3">
        <div className="flex items-start gap-2.5">
          <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
            <ShieldCheck className="size-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <CardTitle className="font-display text-lg font-normal tracking-tight">
                Forecast trust score
              </CardTitle>
              <Popover>
                <PopoverTrigger
                  render={
                    <button
                      type="button"
                      aria-label="How trust score is computed"
                      className="inline-flex size-5 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    />
                  }
                >
                  <Info className="size-3.5" />
                </PopoverTrigger>
                <PopoverContent side="bottom" align="start" className="w-80 space-y-2 text-xs leading-relaxed">
                  <p className="font-semibold text-foreground">
                    How forecast accuracy is measured
                  </p>
                  <p className="text-muted-foreground">
                    <strong>Error (%):</strong> average difference between the 24-hour forecast and actual hourly transactions over the last 7 days of history, divided by total volume.
                  </p>
                  <p className="text-muted-foreground">
                    <strong>Inside the forecast range (%):</strong> share of hours where actual traffic landed between the lower and upper forecast bounds (target ~80%).
                  </p>
                  <div className="border-t pt-2 text-[11px] text-muted-foreground">
                    <p className="font-medium text-foreground">Thresholds:</p>
                    <p>• Good: error ≤ 12% and range ≥ 75%</p>
                    <p>• Fair: error ≤ 18% and range ≥ 65%</p>
                    <p>• Watch: above 18% error or below 65% range</p>
                  </div>
                </PopoverContent>
              </Popover>
            </div>
            <CardDescription className="text-xs">
              {isCentral
                ? "Rolling 7-day forecast check per member bank (compared with the previous 7 days)"
                : "Rolling 7-day check comparing 24-hour forecasts against actual volume"}
            </CardDescription>
          </div>
        </div>
        <span className="font-mono text-[11px] tracking-[0.16em] text-muted-foreground uppercase">
          Last 7 days
        </span>
      </CardHeader>

      <CardContent>
        {result.loading ? (
          <div className="grid gap-3 md:grid-cols-3">
            <Skeleton className="h-20 w-full rounded-lg" />
          </div>
        ) : result.error ? (
          <p className="rounded-lg border border-dashed px-4 py-4 text-xs text-muted-foreground">
            {result.error}
          </p>
        ) : banks.length === 0 ? (
          <p className="rounded-lg border border-dashed px-4 py-4 text-xs text-muted-foreground">
            Not enough historical data yet.
          </p>
        ) : (
          <div
            className={cn(
              "grid gap-3",
              banks.length > 1
                ? "grid-cols-1 md:grid-cols-2 lg:grid-cols-3"
                : "grid-cols-1"
            )}
          >
            {banks.map((b) => {
              const style = TRUST_BADGE_STYLE[b.label] || TRUST_BADGE_STYLE.Fair
              const StatusIcon = style.icon
              const trendMeta = TREND_META[b.trend] || TREND_META.stable
              const TrendIcon = trendMeta.icon

              return (
                <div
                  key={b.bank_id}
                  className="flex flex-col justify-between gap-2 rounded-xl border bg-muted/20 p-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-foreground">
                      {b.bank_id} · {b.bank_name}
                    </span>
                    <Badge
                      variant="outline"
                      className={cn("gap-1 text-[10px] font-medium", style.badgeClass)}
                    >
                      <StatusIcon className="size-3" />
                      {b.label}
                    </Badge>
                  </div>

                  <p className="text-sm font-medium text-foreground tabular-nums">
                    Last 7 days:{" "}
                    <span className="font-mono font-semibold">
                      {Number(b.wape_pct).toFixed(1)}% error
                    </span>{" "}
                    ·{" "}
                    <span className="font-mono font-semibold">
                      {Math.round(Number(b.coverage_pct))}% inside the forecast range
                    </span>
                  </p>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span
                      className={cn(
                        "inline-flex items-center gap-1 font-medium",
                        trendMeta.className
                      )}
                    >
                      <TrendIcon className="size-3.5" />
                      {trendMeta.label}
                    </span>
                    {b.prev_wape_pct != null && (
                      <span className="font-mono text-[11px] tabular-nums">
                        Prior 7d: {Number(b.prev_wape_pct).toFixed(1)}% error
                      </span>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
