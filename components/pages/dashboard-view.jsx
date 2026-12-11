"use client"

import * as React from "react"
import Link from "next/link"
import {
  Activity,
  TrendingUp,
  BellRing,
  ArrowUpRight,
  CalendarClock,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react"
import { useRole } from "@/components/providers/role-provider"
import { useFintechStore } from "@/store/use-fintech-store"
import {
  normalizeForecastData,
  normalizeAlertsList,
} from "@/lib/api-mappers"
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
import { Skeleton } from "@/components/ui/skeleton"

const numberFormatter = new Intl.NumberFormat("en-US")

export function DashboardView() {
  const { roleConfig } = useRole()
  const setStoreAlerts = useFintechStore((state) => state.setAlerts)

  const [forecastData, setForecastData] = React.useState([])
  const [isForecastLoading, setIsForecastLoading] = React.useState(true)
  const [forecastError, setForecastError] = React.useState(null)

  const [alerts, setAlerts] = React.useState([])
  const [isAlertsLoading, setIsAlertsLoading] = React.useState(true)
  const [alertsError, setAlertsError] = React.useState(null)

  React.useEffect(() => {
    let isMounted = true

    async function fetchForecast() {
      setIsForecastLoading(true)
      setForecastError(null)
      try {
        const res = await fetch("/api/forecast")
        if (!res.ok) {
          throw new Error(`Failed to fetch forecast (${res.status})`)
        }
        const payload = await res.json()
        if (!isMounted) return
        setForecastData(normalizeForecastData(payload))
      } catch (err) {
        if (!isMounted) return
        setForecastError(err?.message || "Unable to load forecast data.")
      } finally {
        if (isMounted) setIsForecastLoading(false)
      }
    }

    fetchForecast()
    return () => {
      isMounted = false
    }
  }, [])

  React.useEffect(() => {
    let isMounted = true

    async function fetchAlerts() {
      setIsAlertsLoading(true)
      setAlertsError(null)
      try {
        const res = await fetch("/api/alerts")
        if (!res.ok) {
          throw new Error(`Failed to fetch alerts (${res.status})`)
        }
        const payload = await res.json()
        if (!isMounted) return
        const normalized = normalizeAlertsList(payload)
        setAlerts(normalized)
        setStoreAlerts(normalized)
      } catch (err) {
        if (!isMounted) return
        setAlertsError(err?.message || "Unable to load alerts.")
      } finally {
        if (isMounted) setIsAlertsLoading(false)
      }
    }

    fetchAlerts()
    return () => {
      isMounted = false
    }
  }, [setStoreAlerts])

  const historicalPoints = React.useMemo(
    () => forecastData.filter((d) => d.historical != null),
    [forecastData]
  )

  const forecastPoints = React.useMemo(
    () => forecastData.filter((d) => d.forecast != null && d.historical == null),
    [forecastData]
  )

  const latestHistorical = React.useMemo(() => {
    if (historicalPoints.length === 0) return null
    return historicalPoints[historicalPoints.length - 1]
  }, [historicalPoints])

  const nextPeak = React.useMemo(() => {
    if (forecastPoints.length === 0) return null
    return forecastPoints.reduce((max, curr) =>
      curr.forecast > max.forecast ? curr : max
    )
  }, [forecastPoints])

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

      {/* 3 KPI Cards Above the Chart */}
      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Latest Observed Volume
            </CardTitle>
            <div className="flex size-8 items-center justify-center rounded-md bg-blue-500/10 text-blue-600 dark:text-blue-400">
              <Activity className="size-4" />
            </div>
          </CardHeader>
          <CardContent>
            {isForecastLoading ? (
              <div className="space-y-2">
                <Skeleton className="h-7 w-28" />
                <Skeleton className="h-3.5 w-40" />
              </div>
            ) : (
              <>
                <div className="flex items-baseline gap-2">
                  <span className="text-2xl font-bold tracking-tight">
                    {latestHistorical
                      ? numberFormatter.format(latestHistorical.historical)
                      : "—"}
                  </span>
                  {latestHistorical && (
                    <Badge variant="secondary" className="text-[11px]">
                      {latestHistorical.date}
                    </Badge>
                  )}
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {historicalPoints.length > 0
                    ? `${historicalPoints.length} historical data points loaded`
                    : "No historical volume records"}
                </p>
              </>
            )}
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
            {isForecastLoading ? (
              <div className="space-y-2">
                <Skeleton className="h-7 w-28" />
                <Skeleton className="h-3.5 w-44" />
              </div>
            ) : (
              <>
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
                  {nextPeak && nextPeak.upper_bound != null
                    ? `Upper bound up to ${numberFormatter.format(nextPeak.upper_bound)} tx`
                    : "No forecast peaks scheduled"}
                </p>
              </>
            )}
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
            {isAlertsLoading ? (
              <div className="space-y-2">
                <Skeleton className="h-7 w-24" />
                <Skeleton className="h-3.5 w-44" />
              </div>
            ) : alertsError ? (
              <p className="text-xs text-destructive">{alertsError}</p>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-baseline gap-2">
                    <span className="text-2xl font-bold tracking-tight">
                      {openAlerts.length}
                    </span>
                    <Badge
                      variant={
                        openAlerts.length > 0 ? "destructive" : "secondary"
                      }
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
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Historical vs Forecast ComposedChart */}
      <HistoricalForecastChart
        data={forecastData}
        scopeLabel={roleConfig.scope}
        loading={isForecastLoading}
        error={forecastError}
      />

      {/* Secondary Grid */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Forecast Windows</CardTitle>
            <CardDescription>
              Projected transaction volume and confidence bounds from the forecast API.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {isForecastLoading ? (
              <div className="divide-y rounded-lg border">
                {[0, 1, 2].map((idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between px-4 py-3"
                  >
                    <div className="space-y-1.5">
                      <Skeleton className="h-4 w-32" />
                      <Skeleton className="h-3 w-44" />
                    </div>
                    <Skeleton className="h-5 w-20" />
                  </div>
                ))}
              </div>
            ) : forecastPoints.length === 0 ? (
              <div className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
                No upcoming forecast intervals returned.
              </div>
            ) : (
              <div className="divide-y rounded-lg border">
                {forecastPoints.map((row) => {
                  const isPeak = nextPeak && row.date === nextPeak.date
                  return (
                    <div
                      key={row.rawTime || row.date}
                      className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div>
                        <p className="text-sm font-medium">{row.date}</p>
                        <p className="text-xs text-muted-foreground">
                          {row.lower_bound != null && row.upper_bound != null
                            ? `Range: ${numberFormatter.format(row.lower_bound)} – ${numberFormatter.format(row.upper_bound)} tx`
                            : "Confidence bounds unavailable"}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <div className="text-right">
                          <p className="text-sm font-semibold">
                            {numberFormatter.format(row.forecast)} tx
                          </p>
                        </div>
                        <Badge variant={isPeak ? "destructive" : "secondary"}>
                          {isPeak ? "Peak" : "Forecast"}
                        </Badge>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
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
