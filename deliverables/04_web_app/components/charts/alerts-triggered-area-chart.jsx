"use client"

import * as React from "react"
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
} from "recharts"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"

const TODAY_LABEL = "Dec 11"

// Continuous 14-day timeline: Last 7 days (Historical) + Next 7 days (Forecast)
const ALERTS_TIMELINE_DATA = [
  { day: "Dec 05", historicalHigh: 2, historicalMedium: 5, forecastHigh: null, forecastMedium: null },
  { day: "Dec 06", historicalHigh: 1, historicalMedium: 4, forecastHigh: null, forecastMedium: null },
  { day: "Dec 07", historicalHigh: 3, historicalMedium: 6, forecastHigh: null, forecastMedium: null },
  { day: "Dec 08", historicalHigh: 4, historicalMedium: 7, forecastHigh: null, forecastMedium: null },
  { day: "Dec 09", historicalHigh: 2, historicalMedium: 5, forecastHigh: null, forecastMedium: null },
  { day: "Dec 10", historicalHigh: 5, historicalMedium: 8, forecastHigh: null, forecastMedium: null },
  // Today (handoff anchor connecting solid historical areas to dashed forecast areas)
  { day: TODAY_LABEL, historicalHigh: 3, historicalMedium: 6, forecastHigh: 3, forecastMedium: 6 },
  { day: "Dec 12", historicalHigh: null, historicalMedium: null, forecastHigh: 4, forecastMedium: 7 },
  { day: "Dec 13", historicalHigh: null, historicalMedium: null, forecastHigh: 5, forecastMedium: 9 },
  { day: "Dec 14", historicalHigh: null, historicalMedium: null, forecastHigh: 8, forecastMedium: 12 },
  { day: "Dec 15", historicalHigh: null, historicalMedium: null, forecastHigh: 12, forecastMedium: 15 },
  { day: "Dec 16", historicalHigh: null, historicalMedium: null, forecastHigh: 10, forecastMedium: 13 },
  { day: "Dec 17", historicalHigh: null, historicalMedium: null, forecastHigh: 7, forecastMedium: 10 },
  { day: "Dec 18", historicalHigh: null, historicalMedium: null, forecastHigh: 9, forecastMedium: 11 },
]

function CustomTooltip({ active, payload, label, isForecastMode }) {
  if (!active || !payload || payload.length === 0) return null

  const point = payload[0]?.payload
  if (!point) return null

  const isHistorical = point.historicalHigh != null && point.forecastHigh == null
  const isToday = point.historicalHigh != null && point.forecastHigh != null

  if (!isForecastMode && point.historicalHigh == null) return null

  const highValue = isForecastMode
    ? (point.historicalHigh ?? point.forecastHigh)
    : point.historicalHigh
  const mediumValue = isForecastMode
    ? (point.historicalMedium ?? point.forecastMedium)
    : point.historicalMedium

  return (
    <div className="min-w-[185px] rounded-lg border bg-popover p-3 text-xs text-popover-foreground shadow-md">
      <div className="mb-1.5 flex items-center justify-between border-b pb-1">
        <span className="font-semibold text-foreground">{label}</span>
        <span className="text-[11px] text-muted-foreground">
          {isToday ? "Today" : isHistorical ? "Historical" : "Forecast"}
        </span>
      </div>
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <span className="size-2 rounded-full bg-destructive" />
            High Severity
          </span>
          <span className="font-mono font-semibold text-foreground">
            {highValue}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <span className="size-2 rounded-full bg-warning" />
            Medium Severity
          </span>
          <span className="font-mono font-semibold text-foreground">
            {mediumValue}
          </span>
        </div>
      </div>
    </div>
  )
}

export function AlertsTriggeredAreaChart({
  data = ALERTS_TIMELINE_DATA,
  title = "Alerts Triggered & Predicted (14-Day Timeline)",
  description,
  isForecastMode = false,
}) {
  const histHighId = React.useId()
  const histMedId = React.useId()
  const fcstHighId = React.useId()
  const fcstMedId = React.useId()

  const resolvedDescription =
    description ||
    (isForecastMode
      ? "Historical alerts from the last 7 days (solid) and forecasted alerts for the next 7 days (dashed)."
      : "Historical alerts from the last 7 days. Click Generate Forecast to reveal predicted alerts.")

  const chartData = React.useMemo(
    () => (isForecastMode ? data : data.slice(0, 7)),
    [data, isForecastMode]
  )

  return (
    <Card className="flex flex-col">
      <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <CardTitle>{title}</CardTitle>
          <CardDescription className="mt-1">{resolvedDescription}</CardDescription>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-xs bg-destructive" />
            High
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-xs bg-warning" />
            Medium
          </span>
          {isForecastMode && (
            <span className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-3.5 border-t-2 border-dashed border-muted-foreground" />
              Forecast
            </span>
          )}
        </div>
      </CardHeader>

      <CardContent className="flex-1">
        <div className="w-full min-w-0">
          <ResponsiveContainer width="100%" height={300}>
            <AreaChart
              data={chartData}
              margin={{ top: 14, right: 12, left: 0, bottom: 4 }}
            >
              <defs>
                <linearGradient id={histHighId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="var(--destructive)" stopOpacity={0.5} />
                  <stop offset="95%" stopColor="var(--destructive)" stopOpacity={0.08} />
                </linearGradient>
                <linearGradient id={histMedId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="var(--warning)" stopOpacity={0.45} />
                  <stop offset="95%" stopColor="var(--warning)" stopOpacity={0.08} />
                </linearGradient>
                <linearGradient id={fcstHighId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="var(--destructive)" stopOpacity={0.22} />
                  <stop offset="95%" stopColor="var(--destructive)" stopOpacity={0.02} />
                </linearGradient>
                <linearGradient id={fcstMedId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="var(--warning)" stopOpacity={0.2} />
                  <stop offset="95%" stopColor="var(--warning)" stopOpacity={0.02} />
                </linearGradient>
              </defs>

              <CartesianGrid
                strokeDasharray="3 3"
                vertical={false}
                className="stroke-border"
              />

              <XAxis
                dataKey="day"
                tickLine={false}
                axisLine={false}
                tickMargin={8}
                fontSize={11}
                className="fill-muted-foreground"
              />

              <YAxis
                allowDecimals={false}
                tickLine={false}
                axisLine={false}
                tickMargin={8}
                width={32}
                fontSize={12}
                className="fill-muted-foreground"
              />

              <Tooltip content={<CustomTooltip isForecastMode={isForecastMode} />} />

              {isForecastMode && (
                <ReferenceLine
                  x={TODAY_LABEL}
                  stroke="var(--chart-grid)"
                  strokeDasharray="4 4"
                  label={{
                    value: "Today",
                    position: "insideTopRight",
                    fill: "var(--muted-foreground)",
                    fontSize: 11,
                  }}
                />
              )}

              {/* Historical Areas (always visible, solid stroke & stronger fill) */}
              <Area
                type="monotone"
                dataKey="historicalMedium"
                name="Historical Medium"
                stroke="var(--warning)"
                strokeWidth={2}
                fill={`url(#${histMedId})`}
                fillOpacity={1}
                isAnimationActive={false}
              />

              <Area
                type="monotone"
                dataKey="historicalHigh"
                name="Historical High"
                stroke="var(--destructive)"
                strokeWidth={2}
                fill={`url(#${histHighId})`}
                fillOpacity={1}
                isAnimationActive={false}
              />

              {/* Forecast Areas (ONLY rendered when isForecastMode is true) */}
              {isForecastMode && (
                <Area
                  type="monotone"
                  dataKey="forecastMedium"
                  name="Forecast Medium"
                  stroke="var(--warning)"
                  strokeWidth={2}
                  strokeDasharray="5 5"
                  fill={`url(#${fcstMedId})`}
                  fillOpacity={1}
                  isAnimationActive={true}
                  animationDuration={650}
                />
              )}

              {isForecastMode && (
                <Area
                  type="monotone"
                  dataKey="forecastHigh"
                  name="Forecast High"
                  stroke="var(--destructive)"
                  strokeWidth={2}
                  strokeDasharray="5 5"
                  fill={`url(#${fcstHighId})`}
                  fillOpacity={1}
                  isAnimationActive={true}
                  animationDuration={650}
                />
              )}
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </CardContent>
    </Card>
  )
}
