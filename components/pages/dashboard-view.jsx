"use client"

import * as React from "react"
import Link from "next/link"
import {
  Target,
  TrendingUp,
  BellRing,
  ArrowUpRight,
  CalendarClock,
  ShieldCheck,
  SlidersHorizontal,
  RotateCcw,
} from "lucide-react"
import { toast } from "sonner"
import { useRole } from "@/components/providers/role-provider"
import { useFintechStore } from "@/store/use-fintech-store"
import { HistoricalForecastChart } from "@/components/charts/historical-forecast-chart"
import { AiAssistantSheet } from "@/components/dashboard/ai-assistant-sheet"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"

const numberFormatter = new Intl.NumberFormat("en-US")

const ROLE_MAPE_SUMMARY = {
  "Central Admin": {
    mape: "1.6%",
    mapeDelta: "-0.3% vs prior 7d (24 banks)",
  },
  "Bank Admin": {
    mape: "2.1%",
    mapeDelta: "-0.2% vs prior 7d (institution)",
  },
  "Bank User": {
    mape: "2.1%",
    mapeDelta: "Rolling 7-day validation score",
  },
}

const FORECAST_WINDOWS = [
  {
    window: "08:00 – 11:00",
    channel: "RTGS Settlement",
    projected: "42,800 tx",
    variance: "+2.3%",
    status: "Normal",
  },
  {
    window: "11:00 – 14:00",
    channel: "Instant Payments",
    projected: "68,400 tx",
    variance: "+11.8%",
    status: "Elevated",
  },
  {
    window: "14:00 – 17:00",
    channel: "ACH Batch Clearing",
    projected: "51,200 tx",
    variance: "+4.9%",
    status: "Normal",
  },
  {
    window: "17:00 – 20:00",
    channel: "Card Network Settlement",
    projected: "24,000 tx",
    variance: "-1.2%",
    status: "Low Risk",
  },
]

export function DashboardView() {
  const { role, roleConfig } = useRole()
  const forecastData = useFintechStore((state) => state.forecastData)
  const alerts = useFintechStore((state) => state.alerts)
  const lastRecalculatedEvent = useFintechStore(
    (state) => state.lastRecalculatedEvent
  )
  const resetForecast = useFintechStore((state) => state.resetForecast)

  const kpi = ROLE_MAPE_SUMMARY[role] || ROLE_MAPE_SUMMARY["Central Admin"]

  const nextPeak = React.useMemo(() => {
    const forecastPoints = forecastData.filter(
      (d) => d.forecast != null && d.historical == null
    )
    if (forecastPoints.length === 0) return null
    return forecastPoints.reduce((max, curr) =>
      curr.forecast > max.forecast ? curr : max
    )
  }, [forecastData])

  const openAlerts = React.useMemo(
    () => alerts.filter((a) => !a.acknowledged),
    [alerts]
  )
  const highAlertsCount = openAlerts.filter((a) => a.severity === "High").length
  const mediumAlertsCount = openAlerts.filter(
    (a) => a.severity === "Medium"
  ).length

  return (
    <div className="flex flex-col gap-6">
      {/* Header Banner */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-2xl font-semibold tracking-tight">
              Volume Forecast Overview
            </h2>
            <Badge variant="secondary">{roleConfig.label}</Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {roleConfig.institution} — {roleConfig.description}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Link href="/events">
            <Button variant="outline" size="sm" className="gap-1.5">
              <CalendarClock className="size-3.5" />
              View Events
            </Button>
          </Link>
          <Link href="/alerts">
            <Button size="sm" className="gap-1.5">
              <BellRing className="size-3.5" />
              Review Alerts
            </Button>
          </Link>
        </div>
      </div>

      {/* Live Forecast Recalculation Banner */}
      {lastRecalculatedEvent && (
        <div className="flex flex-col gap-2 rounded-lg border border-orange-500/40 bg-orange-500/10 px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2 text-foreground">
            <TrendingUp className="size-4 shrink-0 text-orange-600 dark:text-orange-400" />
            <span>
              Forecast recalculated (<strong>+20%</strong>) for high-impact
              event: <strong>{lastRecalculatedEvent}</strong>.
            </span>
          </div>
          <Button
            variant="outline"
            size="xs"
            className="w-fit gap-1.5"
            onClick={() => {
              resetForecast()
              toast.info("Forecast reset to baseline mock data")
            }}
          >
            <RotateCcw className="size-3" />
            Reset Baseline
          </Button>
        </div>
      )}

      {/* 3 Required KPI Cards Above the Chart */}
      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Forecast Accuracy (MAPE)
            </CardTitle>
            <div className="flex size-8 items-center justify-center rounded-md bg-blue-500/10 text-blue-600 dark:text-blue-400">
              <Target className="size-4" />
            </div>
          </CardHeader>
          <CardContent>
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-bold tracking-tight">
                {kpi.mape}
              </span>
              <Badge variant="secondary" className="text-[11px]">
                On Target
              </Badge>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {kpi.mapeDelta}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Next Expected Peak
            </CardTitle>
            <div className="flex size-8 items-center justify-center rounded-md bg-orange-500/10 text-orange-600 dark:text-orange-400">
              <TrendingUp className="size-4" />
            </div>
          </CardHeader>
          <CardContent>
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-bold tracking-tight">
                {nextPeak ? numberFormatter.format(nextPeak.forecast) : "—"}
              </span>
              {nextPeak && (
                <Badge variant="outline" className="text-[11px]">
                  {nextPeak.date}
                </Badge>
              )}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {nextPeak
                ? `Upper bound up to ${numberFormatter.format(nextPeak.upper_bound)} tx`
                : "No forecast peaks scheduled"}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Active Alerts
            </CardTitle>
            <div className="flex size-8 items-center justify-center rounded-md bg-destructive/10 text-destructive">
              <BellRing className="size-4" />
            </div>
          </CardHeader>
          <CardContent>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-bold tracking-tight">
                  {openAlerts.length}
                </span>
                <Badge
                  variant={openAlerts.length > 0 ? "destructive" : "secondary"}
                  className="text-[11px]"
                >
                  {openAlerts.length > 0 ? "Action Needed" : "All Clear"}
                </Badge>
              </div>
              <Link
                href="/alerts"
                className="inline-flex items-center gap-0.5 text-xs font-medium text-primary hover:underline"
              >
                Inspect
                <ArrowUpRight className="size-3.5" />
              </Link>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {highAlertsCount} High, {mediumAlertsCount} Medium unacknowledged
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Historical vs Forecast ComposedChart */}
      <HistoricalForecastChart
        data={forecastData}
        scopeLabel={roleConfig.scope}
      />

      {/* Secondary Grid */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Intraday Forecast Windows</CardTitle>
            <CardDescription>
              Projected transaction volume breakdown across today&apos;s clearing rails.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="divide-y rounded-lg border">
              {FORECAST_WINDOWS.map((row) => (
                <div
                  key={row.window}
                  className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <p className="text-sm font-medium">{row.channel}</p>
                    <p className="text-xs text-muted-foreground">
                      Window: {row.window}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="text-right">
                      <p className="text-sm font-semibold">{row.projected}</p>
                      <p className="text-xs text-muted-foreground">
                        {row.variance}
                      </p>
                    </div>
                    <Badge
                      variant={
                        row.status === "Elevated" ? "destructive" : "secondary"
                      }
                    >
                      {row.status}
                    </Badge>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ShieldCheck className="size-4 text-primary" />
              Active Role Scope
            </CardTitle>
            <CardDescription>
              Use the Topbar Role Switcher to preview permissions.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="rounded-lg border bg-muted/40 p-3">
              <p className="text-xs font-medium text-muted-foreground">
                Current Persona
              </p>
              <p className="mt-0.5 text-sm font-semibold">{roleConfig.label}</p>
              <p className="text-xs text-muted-foreground">
                Scope: {roleConfig.scope}
              </p>
            </div>

            <ul className="space-y-2 text-xs text-muted-foreground">
              {roleConfig.permissions.map((perm) => (
                <li key={perm} className="flex items-start gap-2">
                  <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-primary" />
                  <span>{perm}</span>
                </li>
              ))}
            </ul>

            <Link href="/settings" className="mt-auto">
              <Button variant="outline" size="sm" className="w-full gap-1.5">
                <SlidersHorizontal className="size-3.5" />
                Open Role Settings
                <ArrowUpRight className="ml-auto size-3.5" />
              </Button>
            </Link>
          </CardContent>
        </Card>
      </div>

      {/* Floating AI Assistant Button + Slide-out Chat Sheet */}
      <AiAssistantSheet />
    </div>
  )
}
