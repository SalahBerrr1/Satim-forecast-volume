"use client"

import * as React from "react"
import {
  ResponsiveContainer,
  ComposedChart,
  Area,
  Line,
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
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"

const numberFormatter = new Intl.NumberFormat("en-US")

const hourMinFmt = new Intl.DateTimeFormat("en-US", {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
})

const monthDayFmt = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "2-digit",
})

function formatTickByHorizon(rawValue, horizon) {
  if (!rawValue) return ""
  const parsed = new Date(rawValue)
  if (Number.isNaN(parsed.getTime())) return String(rawValue)
  if (horizon === "1h" || horizon === "24h") return hourMinFmt.format(parsed)
  return monthDayFmt.format(parsed)
}

function formatAxisVolume(value) {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
  if (value >= 1_000) return `${Math.round(value / 1_000)}k`
  return String(value)
}

function CustomTooltip({ active, payload, label }) {
  if (!active || !payload || payload.length === 0) return null

  const point = payload[0]?.payload
  if (!point) return null

  const hasHistorical = point.historical != null
  const hasForecast = point.forecast != null
  const hasBounds =
    point.lower_bound != null &&
    point.upper_bound != null &&
    point.lower_bound !== point.upper_bound

  return (
    <div className="min-w-[210px] rounded-lg border bg-popover p-3 text-xs text-popover-foreground shadow-md">
      <div className="mb-2 flex items-center justify-between border-b pb-1.5">
        <span className="font-semibold text-foreground">
          {point.date || label}
        </span>
        <span className="text-[11px] text-muted-foreground">
          {hasHistorical && !hasForecast
            ? "Historical"
            : hasHistorical && hasForecast
              ? "Forecast Handoff"
              : "Forecast"}
        </span>
      </div>

      <div className="space-y-1.5">
        {hasHistorical && (
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <span className="size-2 rounded-full bg-blue-600" />
              Historical Volume
            </span>
            <span className="font-mono font-semibold text-foreground">
              {numberFormatter.format(point.historical)}
            </span>
          </div>
        )}

        {hasForecast && (
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <span className="size-2 rounded-full bg-orange-500" />
              Forecast Volume
            </span>
            <span className="font-mono font-semibold text-foreground">
              {numberFormatter.format(point.forecast)}
            </span>
          </div>
        )}

        {hasBounds && (
          <div className="mt-1.5 space-y-1 border-t pt-1.5">
            <div className="flex items-center justify-between gap-4">
              <span className="text-muted-foreground">Upper Bound</span>
              <span className="font-mono text-foreground">
                {numberFormatter.format(point.upper_bound)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span className="text-muted-foreground">Lower Bound</span>
              <span className="font-mono text-foreground">
                {numberFormatter.format(point.lower_bound)}
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

export function HistoricalForecastChart({
  data = [],
  scopeLabel,
  loading = false,
  error = null,
  isForecastMode = false,
  selectedHorizon = "24h",
}) {
  const chartData = React.useMemo(
    () =>
      data.map((item) => ({
        ...item,
        xKey: item.rawTime || item.date,
        forecast: isForecastMode ? item.forecast : null,
        lower_bound: isForecastMode ? item.lower_bound : null,
        upper_bound: isForecastMode ? item.upper_bound : null,
        uncertainty_band:
          isForecastMode &&
          item.lower_bound != null &&
          item.upper_bound != null
            ? [item.lower_bound, item.upper_bound]
            : null,
      })),
    [data, isForecastMode]
  )

  const showDots = chartData.length <= 48

  const forecastStartKey = React.useMemo(() => {
    if (!isForecastMode) return null
    const handoff = chartData.find(
      (d) => d.historical != null && d.forecast != null
    )
    if (handoff) return handoff.xKey
    const firstForecast = chartData.find((d) => d.forecast != null)
    return firstForecast?.xKey
  }, [chartData, isForecastMode])

  const formatXAxisTick = React.useCallback(
    (value) => formatTickByHorizon(value, selectedHorizon),
    [selectedHorizon]
  )

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle>
              {isForecastMode
                ? "Historical vs Forecast"
                : "Historical Transaction Volume"}
            </CardTitle>
            {scopeLabel && <Badge variant="outline">{scopeLabel}</Badge>}
          </div>
          <CardDescription className="mt-1">
            {isForecastMode ? (
              <>
                Transaction volume with 95% confidence interval (
                <span className="font-mono text-xs">lower_bound</span> –{" "}
                <span className="font-mono text-xs">upper_bound</span>).
              </>
            ) : (
              "Observed historical transaction volume. Click Generate Forecast to run ML projections."
            )}
          </CardDescription>
        </div>

        {/* Clean inline legend */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-4 rounded-full bg-blue-600" />
            Historical
          </span>
          {isForecastMode && (
            <>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-0.5 w-4 border-t-2 border-dashed border-orange-500" />
                Forecast
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-4 rounded-xs bg-orange-500/20 ring-1 ring-orange-500/35" />
                Uncertainty Band
              </span>
            </>
          )}
        </div>
      </CardHeader>

      <CardContent>
        {loading ? (
          <div className="flex h-[360px] w-full flex-col justify-between gap-4 pt-2">
            <Skeleton className="h-[310px] w-full rounded-lg" />
            <div className="flex items-center justify-between gap-4 px-2">
              <Skeleton className="h-3 w-16" />
              <Skeleton className="h-3 w-16" />
              <Skeleton className="h-3 w-16" />
              <Skeleton className="h-3 w-16" />
              <Skeleton className="h-3 w-16" />
            </div>
          </div>
        ) : error ? (
          <div className="flex h-[360px] w-full items-center justify-center rounded-lg border border-dashed text-sm text-destructive">
            {error}
          </div>
        ) : chartData.length === 0 ? (
          <div className="flex h-[360px] w-full items-center justify-center rounded-lg border border-dashed text-sm text-muted-foreground">
            No forecast data available.
          </div>
        ) : (
          <div className="h-[360px] w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={chartData}
                margin={{ top: 12, right: 16, left: 4, bottom: 8 }}
              >
                <defs>
                  <linearGradient
                    id="uncertaintyBandGradient"
                    x1="0"
                    y1="0"
                    x2="0"
                    y2="1"
                  >
                    <stop offset="5%" stopColor="#f97316" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="#f97316" stopOpacity={0.08} />
                  </linearGradient>
                </defs>

                <CartesianGrid
                  strokeDasharray="3 3"
                  vertical={false}
                  className="stroke-border"
                />

                <XAxis
                  dataKey="xKey"
                  tickFormatter={formatXAxisTick}
                  minTickGap={28}
                  tickLine={false}
                  axisLine={false}
                  tickMargin={10}
                  fontSize={12}
                  className="fill-muted-foreground"
                />

                <YAxis
                  tickFormatter={formatAxisVolume}
                  tickLine={false}
                  axisLine={false}
                  tickMargin={8}
                  width={48}
                  fontSize={12}
                  className="fill-muted-foreground"
                  domain={["auto", "auto"]}
                />

                <Tooltip content={<CustomTooltip />} />

                {forecastStartKey && (
                  <ReferenceLine
                    x={forecastStartKey}
                    stroke="#94a3b8"
                    strokeDasharray="3 3"
                    label={{
                      value: "Forecast Start",
                      position: "insideTopRight",
                      fill: "#64748b",
                      fontSize: 11,
                    }}
                  />
                )}

                {/* Shaded uncertainty area between lower_bound and upper_bound */}
                {isForecastMode && (
                  <Area
                    type="monotone"
                    dataKey="uncertainty_band"
                    name="Uncertainty (Lower–Upper)"
                    stroke="#fdba74"
                    strokeWidth={1}
                    strokeOpacity={0.6}
                    fill="url(#uncertaintyBandGradient)"
                    fillOpacity={1}
                    isAnimationActive={true}
                    animationDuration={650}
                    animationEasing="ease-out"
                  />
                )}

                {/* Historical volume as solid blue line */}
                <Line
                  type="monotone"
                  dataKey="historical"
                  name="Historical Volume"
                  stroke="#2563eb"
                  strokeWidth={2.5}
                  dot={showDots ? { r: 3, fill: "#2563eb", strokeWidth: 0 } : false}
                  activeDot={{ r: 5, strokeWidth: 2, stroke: "#ffffff" }}
                  isAnimationActive={false}
                />

                {/* Forecast volume as dashed orange line */}
                {isForecastMode && (
                  <Line
                    type="monotone"
                    dataKey="forecast"
                    name="Forecast Volume"
                    stroke="#f97316"
                    strokeWidth={2.5}
                    strokeDasharray="6 4"
                    dot={showDots ? { r: 3, fill: "#f97316", strokeWidth: 0 } : false}
                    activeDot={{ r: 5, strokeWidth: 2, stroke: "#ffffff" }}
                    isAnimationActive={true}
                    animationDuration={650}
                    animationEasing="ease-out"
                  />
                )}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
