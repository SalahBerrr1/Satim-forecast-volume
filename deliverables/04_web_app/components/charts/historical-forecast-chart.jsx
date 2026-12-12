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
  ReferenceArea,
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
import { getRiskLevel } from "@/lib/risk-classification"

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

function CustomTooltip({ active, payload, label, historicalAverage = 0 }) {
  if (!active || !payload || payload.length === 0) return null

  const point = payload[0]?.payload
  if (!point) return null

  const hasHistorical = point.historical != null
  const hasForecast = point.forecast != null
  const hasBounds =
    point.lower_bound != null &&
    point.upper_bound != null &&
    point.lower_bound !== point.upper_bound

  const activeVolume =
    point.forecast ?? point.historical ?? payload[0]?.value ?? null

  const risk =
    activeVolume != null && historicalAverage > 0
      ? getRiskLevel(activeVolume, historicalAverage)
      : null

  return (
    <div className="min-w-[230px] rounded-lg border bg-popover p-3 text-xs text-popover-foreground shadow-md">
      <div className="mb-2 flex items-center justify-between gap-2 border-b pb-1.5">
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
              {numberFormatter.format(point.historical)} tx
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
              {numberFormatter.format(point.forecast)} tx
            </span>
          </div>
        )}

        {risk && (
          <div className="flex items-center justify-between gap-4 pt-1">
            <span className="text-muted-foreground">Risk Level</span>
            <Badge
              variant="outline"
              className={`h-5 px-2 text-[10px] font-semibold ${risk.badgeClass}`}
            >
              {risk.level} (
              {risk.increase >= 0
                ? `+${Math.round(risk.increase)}%`
                : `${Math.round(risk.increase)}%`}
              )
            </Badge>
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

  const historicalAverage = React.useMemo(() => {
    const histPoints = data.filter((d) => typeof d.historical === "number")
    if (histPoints.length === 0) return 0
    const sum = histPoints.reduce((acc, p) => acc + p.historical, 0)
    return Math.round(sum / histPoints.length)
  }, [data])

  const riskThresholds = React.useMemo(() => {
    if (!historicalAverage) {
      return { medium: 1000, high: 2000, critical: 3000 }
    }
    return {
      medium: Math.round(historicalAverage * 1.2),
      high: Math.round(historicalAverage * 1.5),
      critical: Math.round(historicalAverage * 2.0),
    }
  }, [historicalAverage])

  const yAxisMax = React.useMemo(() => {
    const values = chartData.flatMap((d) => {
      const nums = []
      if (typeof d.historical === "number") nums.push(d.historical)
      if (isForecastMode) {
        if (typeof d.upper_bound === "number") {
          nums.push(d.upper_bound)
        } else if (typeof d.forecast === "number") {
          nums.push(d.forecast)
        }
      }
      return nums
    })
    const chartMax = values.length > 0 ? Math.max(...values) : 1000
    return Math.ceil(chartMax * 1.1)
  }, [chartData, isForecastMode])

  const yAxisTicks = React.useMemo(() => {
    const candidates = [
      0,
      riskThresholds.medium,
      riskThresholds.high,
      riskThresholds.critical,
      yAxisMax,
    ].filter((val) => val >= 0 && val <= yAxisMax)
    return Array.from(new Set(candidates)).sort((a, b) => a - b)
  }, [riskThresholds, yAxisMax])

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

  const renderHistoricalDot = React.useCallback(
    (dotProps) => {
      const { cx, cy, payload, index } = dotProps
      if (cx == null || cy == null || payload?.historical == null) return null
      const isCritical =
        riskThresholds && payload.historical > riskThresholds.critical
      if (isCritical) {
        return (
          <circle
            key={`hist-crit-${index}`}
            cx={cx}
            cy={cy}
            r={5.5}
            fill="#ef4444"
            stroke="#ffffff"
            strokeWidth={2}
          />
        )
      }
      if (!showDots) return null
      return (
        <circle
          key={`hist-dot-${index}`}
          cx={cx}
          cy={cy}
          r={3}
          fill="#2563eb"
          strokeWidth={0}
        />
      )
    },
    [riskThresholds, showDots]
  )

  const renderForecastDot = React.useCallback(
    (dotProps) => {
      const { cx, cy, payload, index } = dotProps
      if (cx == null || cy == null || payload?.forecast == null) return null
      const isCritical =
        riskThresholds && payload.forecast > riskThresholds.critical
      if (isCritical) {
        return (
          <circle
            key={`fcst-crit-${index}`}
            cx={cx}
            cy={cy}
            r={5}
            fill="#ef4444"
            stroke="#ffffff"
            strokeWidth={2}
          />
        )
      }
      if (!showDots) return null
      return (
        <circle
          key={`fcst-dot-${index}`}
          cx={cx}
          cy={cy}
          r={3}
          fill="#f97316"
          strokeWidth={0}
        />
      )
    },
    [riskThresholds, showDots]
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

                {/* Colored Risk Background Zones clamped cleanly to yAxisMax */}
                <ReferenceArea
                  y1={0}
                  y2={Math.min(riskThresholds.medium, yAxisMax)}
                  fill="#22c55e"
                  fillOpacity={0.1}
                />
                {yAxisMax > riskThresholds.medium && (
                  <ReferenceArea
                    y1={riskThresholds.medium}
                    y2={Math.min(riskThresholds.high, yAxisMax)}
                    fill="#eab308"
                    fillOpacity={0.15}
                  />
                )}
                {yAxisMax > riskThresholds.high && (
                  <ReferenceArea
                    y1={riskThresholds.high}
                    y2={Math.min(riskThresholds.critical, yAxisMax)}
                    fill="#f97316"
                    fillOpacity={0.2}
                  />
                )}
                {yAxisMax > riskThresholds.critical && (
                  <ReferenceArea
                    y1={riskThresholds.critical}
                    y2={yAxisMax}
                    fill="#ef4444"
                    fillOpacity={0.25}
                  />
                )}

                <CartesianGrid
                  strokeDasharray="3 3"
                  vertical={false}
                  stroke="rgba(148, 163, 184, 0.35)"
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
                  width={52}
                  fontSize={12}
                  className="fill-muted-foreground"
                  domain={[0, yAxisMax]}
                  ticks={yAxisTicks}
                  allowDataOverflow={false}
                />

                <Tooltip
                  content={
                    <CustomTooltip historicalAverage={historicalAverage} />
                  }
                />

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

                {/* Horizontal Risk Classification Threshold Boundaries (Forecast Mode only) */}
                {isForecastMode && riskThresholds && (
                  <>
                    <ReferenceLine
                      y={riskThresholds.medium}
                      stroke="#eab308"
                      strokeDasharray="4 4"
                      strokeOpacity={0.85}
                      label={{
                        value: "Medium",
                        position: "insideTopLeft",
                        fill: "#ca8a04",
                        fontSize: 10,
                      }}
                    />
                    <ReferenceLine
                      y={riskThresholds.high}
                      stroke="#f97316"
                      strokeDasharray="4 4"
                      strokeOpacity={0.85}
                      label={{
                        value: "High",
                        position: "insideTopLeft",
                        fill: "#ea580c",
                        fontSize: 10,
                      }}
                    />
                    <ReferenceLine
                      y={riskThresholds.critical}
                      stroke="#ef4444"
                      strokeDasharray="4 4"
                      strokeOpacity={0.9}
                      label={{
                        value: "Critical",
                        position: "insideTopLeft",
                        fill: "#dc2626",
                        fontSize: 10,
                      }}
                    />
                  </>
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

                {/* Historical volume as solid blue line (Critical spikes highlighted with red dot) */}
                <Line
                  type="monotone"
                  dataKey="historical"
                  name="Historical Volume"
                  stroke="#2563eb"
                  strokeWidth={2.5}
                  dot={renderHistoricalDot}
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
                    dot={renderForecastDot}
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

        {/* Risk Classification Threshold Legend (Absolute Numbers) */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs text-muted-foreground">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-full bg-green-500" />
              {riskThresholds
                ? `Low Risk (< ${numberFormatter.format(riskThresholds.medium)} tx)`
                : "Low Risk (< 20% spike)"}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-full bg-yellow-500" />
              {riskThresholds
                ? `Medium Risk (${numberFormatter.format(riskThresholds.medium)} - ${numberFormatter.format(riskThresholds.high)} tx)`
                : "Medium Risk (20-50% spike)"}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-full bg-orange-500" />
              {riskThresholds
                ? `High Risk (${numberFormatter.format(riskThresholds.high)} - ${numberFormatter.format(riskThresholds.critical)} tx)`
                : "High Risk (50-100% spike)"}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-full bg-red-500" />
              {riskThresholds
                ? `Critical Risk (> ${numberFormatter.format(riskThresholds.critical)} tx)`
                : "Critical Risk (> 100% spike)"}
            </span>
          </div>
          {historicalAverage > 0 && (
            <span className="font-mono text-[11px]">
              Baseline Avg: {numberFormatter.format(historicalAverage)} tx
            </span>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
