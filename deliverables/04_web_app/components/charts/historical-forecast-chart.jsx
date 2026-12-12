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
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { getRiskLevel } from "@/lib/risk-classification"
import { PeakExplainSheet } from "@/components/charts/peak-explain-sheet"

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
  if (value >= 1_000) return `${Number((value / 1_000).toFixed(1))}k`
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
              <span className="size-2 rounded-full bg-chart-1" />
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
              <span className="size-2 rounded-full bg-chart-2" />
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
  bankId = null,
  channel = "MOBILE",
}) {
  const [explainOpen, setExplainOpen] = React.useState(false)
  const [selectedPeakTs, setSelectedPeakTs] = React.useState(null)

  const openExplain = React.useCallback((ts) => {
    if (!ts) return
    setSelectedPeakTs(ts)
    setExplainOpen(true)
  }, [])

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
            fill="var(--destructive)"
            stroke="var(--card)"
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
          fill="var(--chart-1)"
          strokeWidth={0}
        />
      )
    },
    [riskThresholds, showDots]
  )

  const topForecastPeaks = React.useMemo(() => {
    if (!isForecastMode) return []
    const forecastOnly = chartData.filter(
      (d) => d.forecast != null && d.historical == null
    )
    if (forecastOnly.length === 0) return []
    const flagged = forecastOnly.filter((d) => d.expected_peak)
    const pool =
      flagged.length > 0
        ? flagged
        : [...forecastOnly]
            .sort((a, b) => (b.forecast ?? 0) - (a.forecast ?? 0))
            .slice(0, 3)
    return [...pool]
      .sort((a, b) => (b.forecast ?? 0) - (a.forecast ?? 0))
      .slice(0, 4)
  }, [chartData, isForecastMode])

  const peakKeySet = React.useMemo(
    () => new Set(topForecastPeaks.map((p) => p.xKey)),
    [topForecastPeaks]
  )

  const renderForecastDot = React.useCallback(
    (dotProps) => {
      const { cx, cy, payload, index } = dotProps
      if (cx == null || cy == null || payload?.forecast == null) return null
      const isPeakMarker =
        Boolean(payload?.expected_peak) ||
        (riskThresholds && payload.forecast > riskThresholds.critical) ||
        peakKeySet.has(payload.xKey)
      if (isPeakMarker && payload.historical == null) {
        const ts = payload.rawTime || payload.xKey
        return (
          <g
            key={`fcst-peak-${index}`}
            role="button"
            tabIndex={0}
            aria-label={`Explain peak at ${payload.date}`}
            style={{ cursor: "pointer" }}
            onClick={(e) => {
              e.stopPropagation()
              openExplain(ts)
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault()
                openExplain(ts)
              }
            }}
          >
            <circle cx={cx} cy={cy} r={8} fill="var(--serious)" fillOpacity={0.18} />
            <circle
              cx={cx}
              cy={cy}
              r={5}
              fill="var(--serious)"
              stroke="var(--card)"
              strokeWidth={2}
            />
          </g>
        )
      }
      if (!showDots) return null
      return (
        <circle
          key={`fcst-dot-${index}`}
          cx={cx}
          cy={cy}
          r={3}
          fill="var(--chart-2)"
          strokeWidth={0}
        />
      )
    },
    [riskThresholds, showDots, peakKeySet, openExplain]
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
            <span className="h-0.5 w-4 rounded-full bg-chart-1" />
            Historical
          </span>
          {isForecastMode && (
            <>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-0.5 w-4 border-t-2 border-dashed border-chart-2" />
                Forecast
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-4 rounded-xs bg-chart-2/20 ring-1 ring-chart-2/35" />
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
                    <stop offset="5%" stopColor="var(--chart-2)" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="var(--chart-2)" stopOpacity={0.08} />
                  </linearGradient>
                </defs>

                {/* Colored Risk Background Zones clamped cleanly to yAxisMax */}
                <ReferenceArea
                  y1={0}
                  y2={Math.min(riskThresholds.medium, yAxisMax)}
                  fill="var(--success)"
                  fillOpacity={0.06}
                />
                {yAxisMax > riskThresholds.medium && (
                  <ReferenceArea
                    y1={riskThresholds.medium}
                    y2={Math.min(riskThresholds.high, yAxisMax)}
                    fill="var(--warning)"
                    fillOpacity={0.08}
                  />
                )}
                {yAxisMax > riskThresholds.high && (
                  <ReferenceArea
                    y1={riskThresholds.high}
                    y2={Math.min(riskThresholds.critical, yAxisMax)}
                    fill="var(--serious)"
                    fillOpacity={0.1}
                  />
                )}
                {yAxisMax > riskThresholds.critical && (
                  <ReferenceArea
                    y1={riskThresholds.critical}
                    y2={yAxisMax}
                    fill="var(--destructive)"
                    fillOpacity={0.12}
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
                    stroke="var(--chart-grid)"
                    strokeDasharray="3 3"
                    label={{
                      value: "Forecast Start",
                      position: "insideTopRight",
                      fill: "var(--muted-foreground)",
                      fontSize: 11,
                    }}
                  />
                )}

                {/* Horizontal Risk Classification Threshold Boundaries (Forecast Mode only) */}
                {isForecastMode && riskThresholds && (
                  <>
                    <ReferenceLine
                      y={riskThresholds.medium}
                      stroke="var(--warning)"
                      strokeDasharray="4 4"
                      strokeOpacity={0.85}
                      label={{
                        value: "Medium",
                        position: "insideTopLeft",
                        fill: "var(--warning)",
                        fontSize: 10,
                      }}
                    />
                    <ReferenceLine
                      y={riskThresholds.high}
                      stroke="var(--chart-2)"
                      strokeDasharray="4 4"
                      strokeOpacity={0.85}
                      label={{
                        value: "High",
                        position: "insideTopLeft",
                        fill: "var(--serious)",
                        fontSize: 10,
                      }}
                    />
                    <ReferenceLine
                      y={riskThresholds.critical}
                      stroke="var(--destructive)"
                      strokeDasharray="4 4"
                      strokeOpacity={0.9}
                      label={{
                        value: "Critical",
                        position: "insideTopLeft",
                        fill: "var(--destructive)",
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
                    stroke="var(--chart-2)"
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
                  stroke="var(--chart-1)"
                  strokeWidth={2.5}
                  dot={renderHistoricalDot}
                  activeDot={{ r: 5, strokeWidth: 2, stroke: "var(--card)" }}
                  isAnimationActive={false}
                />

                {/* Forecast volume as dashed orange line */}
                {isForecastMode && (
                  <Line
                    type="monotone"
                    dataKey="forecast"
                    name="Forecast Volume"
                    stroke="var(--chart-2)"
                    strokeWidth={2.5}
                    strokeDasharray="6 4"
                    dot={renderForecastDot}
                    activeDot={{ r: 5, strokeWidth: 2, stroke: "var(--card)" }}
                    isAnimationActive={true}
                    animationDuration={650}
                    animationEasing="ease-out"
                  />
                )}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}

        {/* Clickable Peak Strip ("Why this peak?") */}
        {isForecastMode && topForecastPeaks.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t pt-3">
            <span className="font-mono text-[11px] tracking-[0.16em] text-muted-foreground uppercase">
              Why this peak?
            </span>
            {topForecastPeaks.map((pt) => (
              <Button
                key={pt.xKey}
                type="button"
                size="xs"
                variant="outline"
                className="gap-1.5 font-mono text-[11px] tabular-nums hover:border-serious/50 hover:text-serious"
                onClick={() => openExplain(pt.rawTime || pt.xKey)}
              >
                <span className="size-1.5 rounded-full bg-serious" />
                {pt.date} · {numberFormatter.format(Math.round(pt.forecast))} tx
              </Button>
            ))}
          </div>
        )}

        {/* Risk Classification Threshold Legend (Absolute Numbers) */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs text-muted-foreground">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-full bg-success" />
              {riskThresholds
                ? `Low Risk (< ${numberFormatter.format(riskThresholds.medium)} tx)`
                : "Low Risk (< 20% spike)"}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-full bg-warning" />
              {riskThresholds
                ? `Medium Risk (${numberFormatter.format(riskThresholds.medium)} - ${numberFormatter.format(riskThresholds.high)} tx)`
                : "Medium Risk (20-50% spike)"}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-full bg-chart-2" />
              {riskThresholds
                ? `High Risk (${numberFormatter.format(riskThresholds.high)} - ${numberFormatter.format(riskThresholds.critical)} tx)`
                : "High Risk (50-100% spike)"}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-full bg-destructive" />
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
      <PeakExplainSheet
        open={explainOpen}
        onOpenChange={setExplainOpen}
        ts={selectedPeakTs}
        bankId={bankId}
        channel={channel}
      />
    </Card>
  )
}
