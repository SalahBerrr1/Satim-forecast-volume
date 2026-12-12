"use client"

import * as React from "react"
import Link from "next/link"
import {
  Activity,
  TrendingUp,
  OctagonAlert,
  LogOut,
  Radio,
  Gauge,
  BellRing,
  ShieldCheck,
} from "lucide-react"
import { cn } from "@/lib/utils"
import {
  normalizeForecastData,
  normalizeAlertsList,
} from "@/lib/api-mappers"
import { formatCountdownLabel } from "@/components/dashboard/capacity-watch-card"
import { Button } from "@/components/ui/button"

const numberFormatter = new Intl.NumberFormat("en-US")
const crossingFormatter = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "Africa/Algiers",
})
const timeFormatter = new Intl.DateTimeFormat("en-US", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
})

const REFRESH_INTERVAL_MS = 30_000

export default function OpsWallPage() {
  const [currentVolume, setCurrentVolume] = React.useState(null)
  const [currentVolumeTime, setCurrentVolumeTime] = React.useState(null)
  const [peakVolume, setPeakVolume] = React.useState(null)
  const [peakTime, setPeakTime] = React.useState(null)
  const [criticalAlertsCount, setCriticalAlertsCount] = React.useState(0)
  const [capacityBanks, setCapacityBanks] = React.useState([])
  const [nowMs, setNowMs] = React.useState(() => Date.now())
  const [fetchedAtMs, setFetchedAtMs] = React.useState(() => Date.now())
  const [lastUpdated, setLastUpdated] = React.useState(null)
  const [isLoading, setIsLoading] = React.useState(true)

  React.useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 60_000)
    return () => clearInterval(id)
  }, [])

  React.useEffect(() => {
    let isMounted = true

    async function fetchTelemetry() {
      try {
        const [forecastRes, alertsRes, capacityRes] = await Promise.all([
          fetch("/api/forecast", { cache: "no-store" }),
          fetch("/api/alerts", { cache: "no-store" }),
          fetch("/api/capacity-countdown", { cache: "no-store" }),
        ])

        if (!isMounted) return

        if (forecastRes.ok) {
          const forecastPayload = await forecastRes.json()
          const normalized = normalizeForecastData(forecastPayload)

          const historicalPoints = normalized.filter(
            (d) => d.historical != null
          )
          const forecastPoints = normalized.filter(
            (d) => d.forecast != null && d.historical == null
          )

          if (historicalPoints.length > 0) {
            const latest = historicalPoints[historicalPoints.length - 1]
            setCurrentVolume(latest.historical)
            setCurrentVolumeTime(latest.date)
          }

          if (forecastPoints.length > 0) {
            const peak = forecastPoints.reduce((max, curr) =>
              curr.forecast > max.forecast ? curr : max
            )
            setPeakVolume(peak.forecast)
            setPeakTime(peak.date)
          }
        }

        if (alertsRes.ok) {
          const alertsPayload = await alertsRes.json()
          const normalizedAlerts = normalizeAlertsList(alertsPayload)
          const highOpenCount = normalizedAlerts.filter(
            (a) => a.severity === "High" && !a.acknowledged
          ).length
          setCriticalAlertsCount(highOpenCount)
        }

        if (capacityRes.ok) {
          const capPayload = await capacityRes.json()
          const tsNow = Date.now()
          setFetchedAtMs(tsNow)
          setNowMs(tsNow)
          setCapacityBanks(Array.isArray(capPayload?.banks) ? capPayload.banks : [])
        }

        setLastUpdated(timeFormatter.format(new Date()))
      } catch {
        // Keep last known telemetry values on transient error
      } finally {
        if (isMounted) setIsLoading(false)
      }
    }

    fetchTelemetry()
    const intervalId = setInterval(fetchTelemetry, REFRESH_INTERVAL_MS)

    return () => {
      isMounted = false
      clearInterval(intervalId)
    }
  }, [])

  const hasCriticalAlerts = criticalAlertsCount > 0

  return (
    <div className="relative flex min-h-screen w-full flex-col justify-between overflow-hidden bg-neutral-950 text-neutral-50 select-none">
      {/* Subtle dark red pulse background when high severity alerts are active */}
      {hasCriticalAlerts && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-0 animate-pulse bg-destructive/60"
        />
      )}

      {/* Top Status Bar */}
      <header className="relative z-10 flex items-center justify-between border-b border-white/10 px-6 py-4 md:px-10">
        <div className="flex items-center gap-3">
          <span
            className={cn(
              "inline-flex size-3 rounded-full",
              hasCriticalAlerts
                ? "animate-ping bg-destructive"
                : "animate-pulse bg-success"
            )}
          />
          <div className="flex items-center gap-2 text-sm font-semibold tracking-widest text-neutral-200 uppercase">
            <Radio className="size-4 text-info" />
            <span>SATIM Operations Room</span>
          </div>
          {lastUpdated && (
            <span className="hidden font-mono text-xs text-neutral-400 sm:inline">
              • Live sync {lastUpdated} (30s)
            </span>
          )}
        </div>

        <Link href="/">
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5 border-white/15 bg-white/5 text-neutral-100 hover:bg-white/15 hover:text-white"
          >
            <LogOut className="size-3.5" />
            Exit Ops Mode
          </Button>
        </Link>
      </header>

      {/* Center Massive Telemetry Metrics */}
      <main className="relative z-10 mx-auto flex w-full max-w-7xl flex-1 flex-col justify-center gap-6 px-6 py-10 md:px-10">
        <div className="grid w-full grid-cols-1 gap-8 lg:grid-cols-3">
          {/* Metric 1: Current Volume */}
          <div className="flex flex-col justify-between rounded-2xl border border-white/10 bg-white/[0.03] p-8 backdrop-blur-sm">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold tracking-widest text-info uppercase">
                Current Volume
              </span>
              <Activity className="size-6 text-info" />
            </div>

            <div className="my-8">
              <p className="font-mono text-6xl font-bold tracking-tight text-white sm:text-7xl xl:text-8xl">
                {isLoading
                  ? "—"
                  : currentVolume != null
                    ? numberFormatter.format(currentVolume)
                    : "0"}
              </p>
              <p className="mt-2 font-mono text-sm text-neutral-400">
                transactions / window
              </p>
            </div>

            <p className="text-xs tracking-wide text-neutral-400 uppercase">
              {currentVolumeTime
                ? `Observed at ${currentVolumeTime}`
                : "Awaiting telemetry"}
            </p>
          </div>

          {/* Metric 2: Next Expected Peak */}
          <div className="flex flex-col justify-between rounded-2xl border border-warning/25 bg-warning/[0.04] p-8 backdrop-blur-sm">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold tracking-widest text-warning uppercase">
                Next Expected Peak
              </span>
              <TrendingUp className="size-6 text-warning" />
            </div>

            <div className="my-8">
              <p className="font-mono text-6xl font-bold tracking-tight text-warning sm:text-7xl xl:text-8xl">
                {isLoading
                  ? "—"
                  : peakVolume != null
                    ? numberFormatter.format(peakVolume)
                    : "0"}
              </p>
              <p className="mt-2 font-mono text-sm text-neutral-400">
                projected peak tx
              </p>
            </div>

            <p className="text-xs tracking-wide text-warning/80 uppercase">
              {peakTime ? `Expected at ${peakTime}` : "No forecast peak"}
            </p>
          </div>

          {/* Metric 3: Active Critical Alerts */}
          <div
            className={cn(
              "flex flex-col justify-between rounded-2xl border p-8 backdrop-blur-sm transition-colors",
              hasCriticalAlerts
                ? "border-destructive/60 bg-destructive/40 shadow-[0_0_50px_-12px_rgba(239,68,68,0.45)]"
                : "border-success/25 bg-success/[0.04]"
            )}
          >
            <div className="flex items-center justify-between">
              <span
                className={cn(
                  "text-sm font-semibold tracking-widest uppercase",
                  hasCriticalAlerts ? "text-destructive" : "text-success"
                )}
              >
                Active Critical Alerts
              </span>
              <OctagonAlert
                className={cn(
                  "size-6",
                  hasCriticalAlerts ? "text-destructive" : "text-success"
                )}
              />
            </div>

            <div className="my-8">
              <p
                className={cn(
                  "font-mono text-6xl font-bold tracking-tight sm:text-7xl xl:text-8xl",
                  hasCriticalAlerts ? "text-destructive" : "text-success"
                )}
              >
                {isLoading ? "—" : criticalAlertsCount}
              </p>
              <p className="mt-2 font-mono text-sm text-neutral-400">
                high severity unacknowledged
              </p>
            </div>

            <p
              className={cn(
                "text-xs font-semibold tracking-wide uppercase",
                hasCriticalAlerts ? "text-destructive" : "text-success/80"
              )}
            >
              {hasCriticalAlerts
                ? "Immediate operator attention required"
                : "All rails nominal"}
            </p>
          </div>
        </div>

        {/* Capacity Countdown Bar */}
        <section
          aria-label="Capacity countdown"
          className="rounded-2xl border border-white/10 bg-white/[0.03] p-6 backdrop-blur-sm"
        >
          <div className="mb-4 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold tracking-widest text-neutral-300 uppercase">
              <Gauge className="size-4 text-primary" />
              <span>Capacity Countdown (90% threshold)</span>
            </div>
            <span className="font-mono text-xs text-neutral-400">
              7-DAY HORIZON
            </span>
          </div>

          {isLoading ? (
            <p className="font-mono text-sm text-neutral-400">Loading capacity countdown...</p>
          ) : capacityBanks.length === 0 ? (
            <p className="font-mono text-sm text-neutral-400">Not enough data yet.</p>
          ) : (
            <div
              className={cn(
                "grid gap-4",
                capacityBanks.length > 1 ? "grid-cols-1 md:grid-cols-3" : "grid-cols-1"
              )}
            >
              {capacityBanks.map((bank) => {
                const countdown = formatCountdownLabel(
                  bank,
                  nowMs,
                  fetchedAtMs
                )
                const stamp = bank.crossing_ts
                  ? crossingFormatter.format(new Date(bank.crossing_ts)).replace(",", "")
                  : ""
                return (
                  <div
                    key={bank.bank_id}
                    className={cn(
                      "rounded-xl border px-4 py-3",
                      bank.crossing_ts
                        ? "border-serious/40 bg-serious/10"
                        : "border-white/10 bg-white/[0.02]"
                    )}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-white">
                        {bank.bank_id} · {bank.bank_name}
                      </span>
                      <div className="flex items-center gap-2">
                        {bank.has_open_alert || bank.alert_triggered ? (
                          <span className="inline-flex items-center gap-1 rounded border border-serious/40 bg-serious/15 px-1.5 py-0.5 font-mono text-[10px] text-serious uppercase">
                            <BellRing className="size-2.5" />
                            Alert active
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded border border-white/15 bg-white/5 px-1.5 py-0.5 font-mono text-[10px] text-neutral-300 uppercase">
                            <ShieldCheck className="size-2.5" />
                            Monitoring
                          </span>
                        )}
                        <span className="font-mono text-[11px] text-neutral-400 uppercase">
                          {bank.likelihood} likelihood
                        </span>
                      </div>
                    </div>
                    <p className="mt-1.5 text-sm font-medium text-neutral-100 tabular-nums">
                      {bank.crossing_ts
                        ? `${bank.bank_id} reaches 90% in ${countdown} — ${stamp}`
                        : "No capacity risk in the next 7 days"}
                    </p>
                  </div>
                )
              })}
            </div>
          )}
        </section>
      </main>

      {/* Bottom Subtle Status Footer */}
      <footer className="relative z-10 flex items-center justify-between border-t border-white/10 px-6 py-3 text-xs text-neutral-500 md:px-10">
        <span>SATIM National Clearing &amp; Forecasting Wall</span>
        <span className="font-mono">AUTO-REFRESH: 30S</span>
      </footer>
    </div>
  )
}
