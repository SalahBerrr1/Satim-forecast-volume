"use client"

import * as React from "react"
import {
  SlidersHorizontal,
  RotateCcw,
  Sparkles,
  History,
} from "lucide-react"
import { useRole } from "@/components/providers/role-provider"
import { useFintechStore } from "@/store/use-fintech-store"
import { normalizeForecastData } from "@/lib/api-mappers"
import { CapacityWatchCard } from "@/components/dashboard/capacity-watch-card"
import { HistoricalForecastChart } from "@/components/charts/historical-forecast-chart"
import { WhatIfChatBox } from "@/components/simulator/whatif-chat-box"
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Slider } from "@/components/ui/slider"

const numberFormatter = new Intl.NumberFormat("en-US")

export function SimulatorView() {
  const { roleConfig } = useRole()
  const isForecastMode = useFintechStore((state) => state.isForecastMode)
  const setForecastMode = useFintechStore((state) => state.setForecastMode)

  const [forecastData, setForecastData] = React.useState([])
  const [isLoading, setIsLoading] = React.useState(true)
  const [error, setError] = React.useState(null)
  const [spikePercent, setSpikePercent] = React.useState(0)

  React.useEffect(() => {
    let isMounted = true

    async function fetchForecast() {
      try {
        const res = await fetch("/api/forecast")
        if (!res.ok) {
          throw new Error(`Failed to fetch forecast (${res.status})`)
        }
        const payload = await res.json()
        if (!isMounted) return
        setForecastData(normalizeForecastData(payload))
        setError(null)
      } catch (err) {
        if (!isMounted) return
        setError(err?.message || "Unable to load forecast data.")
      } finally {
        if (isMounted) setIsLoading(false)
      }
    }

    fetchForecast()
    return () => {
      isMounted = false
    }
  }, [])

  const simulatedForecastData = React.useMemo(() => {
    const hist = forecastData.filter((d) => d.historical != null)
    const fcst = forecastData
      .filter((d) => d.forecast != null && d.historical == null)
      .slice(0, 24)
    const combined = [...hist, ...fcst]

    if (!isForecastMode || spikePercent <= 0) return combined
    const multiplier = 1 + spikePercent / 100
    return combined.map((point) => {
      if (point.forecast == null || point.historical != null) {
        return point
      }
      return {
        ...point,
        forecast: Math.round(point.forecast * multiplier),
        lower_bound:
          point.lower_bound != null
            ? Math.round(point.lower_bound * multiplier)
            : null,
        upper_bound:
          point.upper_bound != null
            ? Math.round(point.upper_bound * multiplier)
            : null,
      }
    })
  }, [forecastData, isForecastMode, spikePercent])

  const forecastPoints = React.useMemo(
    () =>
      simulatedForecastData.filter(
        (d) => d.forecast != null && d.historical == null
      ),
    [simulatedForecastData]
  )

  const peakVolume = React.useMemo(() => {
    if (forecastPoints.length === 0) return 0
    const peak = forecastPoints.reduce((max, curr) =>
      curr.forecast > max.forecast ? curr : max
    )
    return Math.round(peak.forecast ?? 0)
  }, [forecastPoints])


  return (
    <div className="flex flex-col gap-6">
      {/* Page Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-display text-[38px] leading-[1.05] font-normal tracking-[-0.015em] sm:text-[42px]">
              What-If Simulator
            </h1>
            <Badge variant="secondary">{roleConfig.scope}</Badge>
            <Badge
              variant={isForecastMode ? "default" : "outline"}
              className={
                isForecastMode
                  ? "bg-primary/10 text-primary ring-1 ring-primary/20 hover:bg-primary/10"
                  : undefined
              }
            >
              {isForecastMode ? "Simulation Active" : "Historical Mode"}
            </Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Manual scenario: apply your own percentage to the model forecast to see how an unexpected surge would compare. This is not a model forecast; declared events change forecasts only once approved.
          </p>
        </div>

        <Button
          type="button"
          size="sm"
          variant={isForecastMode ? "secondary" : "default"}
          onClick={() => setForecastMode(!isForecastMode)}
          className={
            !isForecastMode
              ? "gap-1.5 bg-primary text-primary-foreground shadow-glow transition-[filter] hover:brightness-110"
              : "gap-1.5"
          }
        >
          {isForecastMode ? (
            <>
              <History className="size-3.5" />
              Exit Forecast Mode
            </>
          ) : (
            <>
              <Sparkles className="size-3.5" />
              Activate Forecast Mode
            </>
          )}
        </Button>
      </div>

      {/* Natural-language What-If Chat */}
      <WhatIfChatBox />

      {/* Simulator Controls & Synthetic System Health */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="flex flex-col justify-between">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-warning/10 text-warning">
                  <SlidersHorizontal className="size-4" />
                </div>
                <div>
                  <CardTitle className="text-sm font-semibold">
                    What-If Simulator
                  </CardTitle>
                  <p className="text-xs text-muted-foreground">
                    {isForecastMode
                      ? "Drag the slider to inflate projected volume and test server limits"
                      : "Activate Forecast Mode to simulate traffic spikes"}
                  </p>
                </div>
              </div>
              {spikePercent > 0 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => setSpikePercent(0)}
                  className="h-6 gap-1 px-2 text-[11px] text-muted-foreground"
                >
                  <RotateCcw className="size-3" />
                  Reset
                </Button>
              )}
            </div>
          </CardHeader>

          <CardContent className="space-y-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-foreground">
                  Simulate Traffic Spike:{" "}
                  <strong className="font-mono text-warning">
                    +{spikePercent}%
                  </strong>
                </span>
                {isForecastMode && (
                  <span className="font-mono text-xs text-muted-foreground">
                    Simulated Peak: {numberFormatter.format(peakVolume)} tx
                  </span>
                )}
              </div>
              <Slider
                value={[spikePercent]}
                onValueChange={(val) =>
                  setSpikePercent(
                    Array.isArray(val) ? val[0] : Number(val) || 0
                  )
                }
                min={0}
                max={100}
                step={1}
                aria-label="Simulate Traffic Spike percentage"
              />
              <div className="flex justify-between font-mono text-[10px] text-muted-foreground">
                <span>0%</span>
                <span>25%</span>
                <span>50%</span>
                <span>75%</span>
                <span>100%</span>
              </div>
            </div>
          </CardContent>
        </Card>

        <CapacityWatchCard
          peakP90={forecastPoints.reduce((m, p) => Math.max(m, p.upper_bound ?? p.forecast ?? 0), 0)}
          hasForecast={forecastPoints.length > 0}
        />
      </div>

      {/* Live Forecast Impact Preview Chart */}
      <HistoricalForecastChart
        data={
          isForecastMode
            ? simulatedForecastData
            : simulatedForecastData.filter((d) => d.historical != null)
        }
        scopeLabel={roleConfig.scope}
        loading={isLoading}
        error={error}
        isForecastMode={isForecastMode}
        selectedHorizon="24h"
      />
    </div>
  )
}
