"use client"

import * as React from "react"
import {
  Sparkles,
  TrendingUp,
  Activity,
  CalendarClock,
  AlertTriangle,
  ShieldCheck,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { getRiskLevel } from "@/lib/risk-classification"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"

const numberFormatter = new Intl.NumberFormat("en-US")

// Volume-based decision support only. Without a comparison with bank capacity (capacity_tx_per_hour) the forecast is
// an "expected volume peak", never an infrastructure overload — so no server/scaling advice is given here.
function resolveInstantAction(peakVolume, averageVolume) {
  const ratio = averageVolume > 0 ? peakVolume / averageVolume : 0
  if (ratio >= 1.3) {
    return {
      action: "Brief the operations team and review the expected volume peak",
      headline: "Expected volume peak: prepare the operations team",
      isWarning: true,
    }
  }
  return {
    action: "No expected volume peak in this window",
    headline: "No expected volume peak in this window",
    isWarning: false,
  }
}

function buildFallbackExplanation({
  action,
  peakVolume,
  averageVolume,
  eventName,
}) {
  const peakStr = numberFormatter.format(peakVolume)
  const avgStr = numberFormatter.format(averageVolume)
  const driver = eventName || "normal seasonality"
  return `Predicted peak volume is expected to reach ${peakStr} tx, compared to the historical average of ${avgStr} tx, primarily driven by ${driver}. Suggested verification: ${action}.`
}

function calculateConfidenceFromForecast(forecastPoints) {
  const next24h = (Array.isArray(forecastPoints) ? forecastPoints : [])
    .slice(0, 24)
    .filter(
      (p) =>
        p &&
        typeof p.forecast === "number" &&
        p.forecast > 0 &&
        typeof p.upper_bound === "number" &&
        typeof p.lower_bound === "number"
    )

  if (next24h.length === 0) {
    return {
      label: "High Confidence",
      percent: 85,
      badgeClass:
        "border-emerald-500/35 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
      barClass: "bg-emerald-500",
      textClass: "text-emerald-700 dark:text-emerald-300",
    }
  }

  const totalRatio = next24h.reduce(
    (sum, p) => sum + (p.upper_bound - p.lower_bound) / p.forecast,
    0
  )
  const avgBandWidthPct = (totalRatio / next24h.length) * 100
  const percent = Math.max(0, Math.min(100, Math.round(100 - avgBandWidthPct)))

  if (avgBandWidthPct < 20) {
    return {
      label: "High Confidence",
      percent,
      badgeClass:
        "border-emerald-500/35 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
      barClass: "bg-emerald-500",
      textClass: "text-emerald-700 dark:text-emerald-300",
    }
  }

  if (avgBandWidthPct <= 40) {
    return {
      label: "Medium Confidence",
      percent,
      badgeClass:
        "border-yellow-500/40 bg-yellow-500/15 text-yellow-800 dark:text-yellow-300",
      barClass: "bg-yellow-500",
      textClass: "text-yellow-700 dark:text-yellow-300",
    }
  }

  return {
    label: "Low Confidence",
    percent,
    badgeClass:
      "border-destructive/40 bg-destructive/15 text-destructive",
    barClass: "bg-destructive",
    textClass: "text-destructive",
  }
}

export function AiCopilotBanner({
  peakVolume = 0,
  averageVolume = 0,
  eventName = "Normal Seasonality",
  eventImpact = "High",
  forecastPoints = [],
}) {
  const [explanation, setExplanation] = React.useState(null)
  const [isLoading, setIsLoading] = React.useState(true)

  const confidence = React.useMemo(
    () => calculateConfidenceFromForecast(forecastPoints),
    [forecastPoints]
  )

  const risk = React.useMemo(
    () => getRiskLevel(peakVolume, averageVolume),
    [peakVolume, averageVolume]
  )

  const { action, headline, isWarning } = React.useMemo(
    () => resolveInstantAction(peakVolume, averageVolume),
    [peakVolume, averageVolume]
  )

  const pctVsAverage = React.useMemo(() => {
    if (!averageVolume || averageVolume <= 0) return 0
    return Math.round(((peakVolume - averageVolume) / averageVolume) * 100)
  }, [peakVolume, averageVolume])

  const formattedPct =
    pctVsAverage >= 0 ? `+${pctVsAverage}%` : `${pctVsAverage}%`

  React.useEffect(() => {
    const controller = new AbortController()
    let isActive = true

    async function fetchExplanation() {
      try {
        const res = await fetch("/api/recommendation", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            action,
            peakVolume,
            averageVolume,
            eventName,
          }),
        })

        const payload = await res.json().catch(() => ({}))
        if (!res.ok || !payload?.explanation) {
          throw new Error(payload?.error || "Failed to fetch recommendation")
        }

        if (isActive) {
          setExplanation(payload.explanation)
        }
      } catch (err) {
        if (err?.name === "AbortError") return
        if (isActive) {
          setExplanation(
            buildFallbackExplanation({
              action,
              peakVolume,
              averageVolume,
              eventName,
            })
          )
        }
      } finally {
        if (isActive && !controller.signal.aborted) {
          setIsLoading(false)
        }
      }
    }

    fetchExplanation()

    return () => {
      isActive = false
      controller.abort()
    }
  }, [action, peakVolume, averageVolume, eventName])

  return (
    <Card className="overflow-hidden border border-primary/25 bg-gradient-to-r from-primary/10 via-background to-background shadow-md">
      <CardHeader className="pb-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex size-9 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-xs">
              <Sparkles className="size-4.5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle className="text-lg font-semibold tracking-tight">
                  AI Copilot Recommendation
                </CardTitle>
                <Badge
                  variant="outline"
                  className={cn("text-xs font-medium", confidence.badgeClass)}
                >
                  {confidence.label}
                </Badge>
                <div
                  className="inline-flex items-center gap-1.5"
                  title={`Model confidence: ${confidence.percent}%`}
                >
                  <div
                    role="progressbar"
                    aria-label="AI Confidence"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={confidence.percent}
                    className="h-1.5 w-16 overflow-hidden rounded-full bg-muted"
                  >
                    <div
                      className={cn(
                        "h-full rounded-full transition-all duration-500",
                        confidence.barClass
                      )}
                      style={{ width: `${confidence.percent}%` }}
                    />
                  </div>
                  <span
                    className={cn(
                      "font-mono text-xs font-semibold",
                      confidence.textClass
                    )}
                  >
                    {confidence.percent}%
                  </span>
                </div>
              </div>
              <CardDescription className="mt-0.5 text-xs">
                Real-time capacity advisory synthesized from forecast telemetry and scheduled events.
              </CardDescription>
            </div>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-5">
        {/* The Stats Grid (The 'Why') */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {/* Box 1: Predicted Peak */}
          <div className="rounded-lg border bg-card/80 p-4 shadow-2xs">
            <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
              <span>Predicted Peak</span>
              <TrendingUp className="size-3.5 text-orange-500" />
            </div>
            <p className="mt-2 font-mono text-2xl font-bold tracking-tight text-foreground">
              {numberFormatter.format(peakVolume)} tx
            </p>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <span
                className={cn(
                  "text-xs font-semibold",
                  pctVsAverage > 0
                    ? "text-red-600 dark:text-red-400"
                    : "text-emerald-600 dark:text-emerald-400"
                )}
              >
                {formattedPct} vs Average
              </span>
              <Badge
                variant="outline"
                className={cn("text-[10px] font-semibold", risk.badgeClass)}
              >
                {risk.level} Risk
              </Badge>
            </div>
          </div>

          {/* Box 2: Historical Average */}
          <div className="rounded-lg border bg-card/80 p-4 shadow-2xs">
            <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
              <span>Historical Average</span>
              <Activity className="size-3.5 text-blue-500" />
            </div>
            <p className="mt-2 font-mono text-2xl font-bold tracking-tight text-foreground">
              {numberFormatter.format(averageVolume)} tx
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Observed baseline throughput per window
            </p>
          </div>

          {/* Box 3: Primary Driver */}
          <div className="rounded-lg border bg-card/80 p-4 shadow-2xs">
            <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
              <span>Primary Driver</span>
              <CalendarClock className="size-3.5 text-primary" />
            </div>
            <p
              className="mt-2 truncate text-lg font-bold tracking-tight text-foreground"
              title={eventName}
            >
              {eventName}
            </p>
            <div className="mt-1.5">
              <Badge
                variant={
                  eventImpact === "High"
                    ? "destructive"
                    : eventImpact === "Medium"
                      ? "secondary"
                      : "outline"
                }
                className="text-[11px]"
              >
                {eventImpact} Impact
              </Badge>
            </div>
          </div>
        </div>

        {/* The AI Explanation (The 'How') */}
        <div className="rounded-lg border bg-muted/40 p-4">
          <p className="mb-1.5 text-xs font-bold tracking-wide text-foreground uppercase">
            AI Analysis:
          </p>
          {isLoading ? (
            <div className="space-y-2 pt-0.5">
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-5/6" />
            </div>
          ) : (
            <p className="text-sm leading-relaxed text-foreground/90">
              <strong className={cn("font-semibold", risk.text)}>
                Classification: {risk.level} Risk.
              </strong>{" "}
              {explanation}
            </p>
          )}
        </div>
      </CardContent>

      {/* Decision-support advisory (volume only; capacity is compared in the capacity watch) */}
      <CardFooter className="pt-0 pb-5">
        <div
          role="alert"
          className={cn(
            "flex w-full items-start gap-3 rounded-lg border px-4 py-3.5",
            isWarning
              ? "border-orange-500/45 bg-orange-500/10 dark:border-orange-400/40 dark:bg-orange-500/15"
              : "border-emerald-500/40 bg-emerald-500/10 dark:border-emerald-400/35 dark:bg-emerald-500/15"
          )}
        >
          <div
            className={cn(
              "mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md",
              isWarning
                ? "bg-orange-500/20 text-orange-700 dark:text-orange-300"
                : "bg-emerald-500/20 text-emerald-700 dark:text-emerald-300"
            )}
          >
            {isWarning ? (
              <AlertTriangle className="size-4" />
            ) : (
              <ShieldCheck className="size-4" />
            )}
          </div>
          <div className="space-y-0.5">
            <p
              className={cn(
                "text-base font-bold tracking-tight",
                isWarning
                  ? "text-orange-900 dark:text-orange-200"
                  : "text-emerald-900 dark:text-emerald-200"
              )}
            >
              {headline}
            </p>
            <p className="text-xs text-muted-foreground">
              Decision support only: a person confirms every action
            </p>
          </div>
        </div>
      </CardFooter>
    </Card>
  )
}
