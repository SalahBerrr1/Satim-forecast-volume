"use client"

import * as React from "react"
import { Sparkles, History } from "lucide-react"
import { useRole } from "@/components/providers/role-provider"
import { useFintechStore } from "@/store/use-fintech-store"
import { EventImpactDonutChart } from "@/components/charts/event-impact-donut-chart"
import { BankVolumeBarChart } from "@/components/charts/bank-volume-bar-chart"
import { AlertsTriggeredAreaChart } from "@/components/charts/alerts-triggered-area-chart"
import { HistoricalHourlyHeatmap } from "@/components/charts/historical-hourly-heatmap"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"

export function AnalyticsView() {
  const { roleConfig } = useRole()
  const isForecastMode = useFintechStore((state) => state.isForecastMode)
  const toggleForecastMode = useFintechStore(
    (state) => state.toggleForecastMode
  )

  return (
    <div className="flex flex-col gap-6">
      {/* Page Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-display text-[38px] leading-[1.05] font-normal tracking-[-0.015em] sm:text-[42px]">Analytics</h1>
            <Badge variant="secondary">{roleConfig.scope}</Badge>
            <Badge
              variant={isForecastMode ? "default" : "outline"}
              className={
                isForecastMode
                  ? "bg-primary/10 text-primary ring-1 ring-primary/20 hover:bg-primary/10"
                  : undefined
              }
            >
              {isForecastMode ? "Anticipative Mode" : "Historical Mode"}
            </Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Deep-dive event category impact, bank volume comparisons, alert trends, and hourly density.
          </p>
        </div>

        <Button
          type="button"
          size="sm"
          variant={isForecastMode ? "secondary" : "default"}
          onClick={toggleForecastMode}
          className={
            !isForecastMode
              ? "gap-1.5 bg-primary text-primary-foreground shadow-glow transition-[filter] hover:brightness-110"
              : "gap-1.5"
          }
        >
          {isForecastMode ? (
            <>
              <History className="size-3.5" />
              Switch to Historical
            </>
          ) : (
            <>
              <Sparkles className="size-3.5" />
              Enable Forecast Overlay
            </>
          )}
        </Button>
      </div>

      {/* Secondary Analytics Grid */}
      <div id="pdf-secondary-charts" className="flex flex-col gap-6">
        {/* Row 1: Events by Category Donut & Grouped Volume by Bank Bar Chart */}
        <div className="grid gap-6 lg:grid-cols-2">
          <EventImpactDonutChart isForecastMode={isForecastMode} />
          <BankVolumeBarChart
            title="Volume by Bank"
            isForecastMode={isForecastMode}
          />
        </div>

        {/* Row 2: Alerts 14-Day Timeline & Historical Hourly Density Heatmap */}
        <div
          className={`grid gap-6 ${
            isForecastMode ? "grid-cols-1 lg:grid-cols-2" : "grid-cols-1"
          }`}
        >
          <AlertsTriggeredAreaChart isForecastMode={isForecastMode} />
          <HistoricalHourlyHeatmap isForecastMode={isForecastMode} />
        </div>
      </div>
    </div>
  )
}
