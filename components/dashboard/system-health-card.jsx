"use client"

import * as React from "react"
import { Server, AlertTriangle } from "lucide-react"
import { cn } from "@/lib/utils"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"

function HealthProgressBar({ value, indicatorClassName, label }) {
  const clamped = Math.max(0, Math.min(100, value))
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={clamped}
      className="h-2.5 w-full overflow-hidden rounded-full bg-muted"
    >
      <div
        className={cn(
          "h-full rounded-full transition-all duration-500 ease-out",
          indicatorClassName
        )}
        style={{ width: `${clamped}%` }}
      />
    </div>
  )
}

function getHealthMetrics(maxVolume) {
  if (maxVolume > 2000) {
    return {
      statusLabel: "Critical",
      statusVariant: "destructive",
      cpuPercent: 90,
      cpuBarClass: "bg-destructive",
      cpuTextClass: "text-destructive",
      latencyPercent: 90,
      latencyText: "450 ms",
      latencyBarClass: "bg-destructive",
      latencyTextClass: "text-destructive",
      showWarning: true,
    }
  }

  if (maxVolume < 1500) {
    return {
      statusLabel: "Healthy",
      statusVariant: "secondary",
      cpuPercent: 30,
      cpuBarClass: "bg-emerald-500",
      cpuTextClass: "text-emerald-600 dark:text-emerald-400",
      latencyPercent: 20,
      latencyText: "50 ms",
      latencyBarClass: "bg-emerald-500",
      latencyTextClass: "text-emerald-600 dark:text-emerald-400",
      showWarning: false,
    }
  }

  return {
    statusLabel: "Elevated",
    statusVariant: "outline",
    cpuPercent: 60,
    cpuBarClass: "bg-yellow-500",
    cpuTextClass: "text-yellow-600 dark:text-yellow-400",
    latencyPercent: 50,
    latencyText: "200 ms",
    latencyBarClass: "bg-yellow-500",
    latencyTextClass: "text-yellow-600 dark:text-yellow-400",
    showWarning: false,
  }
}

export function SystemHealthCard({ maxVolume = 0, isForecastMode = false }) {
  const metrics = React.useMemo(
    () => getHealthMetrics(maxVolume),
    [maxVolume]
  )

  return (
    <Card className="flex flex-col justify-between">
      <CardHeader className="flex flex-row items-start justify-between gap-2 pb-3">
        <div className="flex items-center gap-2.5">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
            <Server className="size-4" />
          </div>
          <div>
            <CardTitle className="text-sm font-semibold">
              System Health (Synthetic)
            </CardTitle>
            <CardDescription className="text-xs">
              Projected infrastructure load from peak forecast volume
            </CardDescription>
          </div>
        </div>

        <Badge
          variant={isForecastMode ? metrics.statusVariant : "outline"}
          className="text-[11px]"
        >
          {isForecastMode ? metrics.statusLabel : "Awaiting Forecast"}
        </Badge>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="relative space-y-4">
          {/* Progress Bars */}
          <div
            className={cn(
              "space-y-3.5 transition-opacity duration-300",
              !isForecastMode && "opacity-10 select-none"
            )}
          >
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-foreground">CPU Usage</span>
                <span
                  className={cn(
                    "font-mono font-semibold",
                    isForecastMode ? metrics.cpuTextClass : "text-muted-foreground"
                  )}
                >
                  {isForecastMode ? `${metrics.cpuPercent}%` : "—"}
                </span>
              </div>
              <HealthProgressBar
                label="CPU Usage"
                value={isForecastMode ? metrics.cpuPercent : 30}
                indicatorClassName={
                  isForecastMode ? metrics.cpuBarClass : "bg-muted-foreground"
                }
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-foreground">
                  Server Latency
                </span>
                <span
                  className={cn(
                    "font-mono font-semibold",
                    isForecastMode
                      ? metrics.latencyTextClass
                      : "text-muted-foreground"
                  )}
                >
                  {isForecastMode ? metrics.latencyText : "—"}
                </span>
              </div>
              <HealthProgressBar
                label="Server Latency"
                value={isForecastMode ? metrics.latencyPercent : 20}
                indicatorClassName={
                  isForecastMode
                    ? metrics.latencyBarClass
                    : "bg-muted-foreground"
                }
              />
            </div>
          </div>

          {/* Awaiting Forecast Overlay when isForecastMode is false */}
          {!isForecastMode && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <span className="rounded-md border bg-background/90 px-3 py-1.5 text-xs font-medium text-muted-foreground shadow-2xs">
                Awaiting Forecast
              </span>
            </div>
          )}
        </div>

        {/* Critical Degradation Alert when maxVolume > 2000 */}
        {isForecastMode && metrics.showWarning && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-destructive/50 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <p className="leading-relaxed font-medium">
              Warning: Transaction volume will exceed safe infrastructure
              limits. Server degradation imminent.
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
