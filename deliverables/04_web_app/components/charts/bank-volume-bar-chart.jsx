"use client"

import * as React from "react"
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from "recharts"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"

const BANK_VOLUME_DATA = [
  { bank: "BNA", historical: 45000, forecast: 52000 },
  { bank: "CPA", historical: 32000, forecast: 38000 },
  { bank: "BADR", historical: 18000, forecast: 25000 },
]

const numberFormatter = new Intl.NumberFormat("en-US")

function formatAxisVolume(value) {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
  if (value >= 1_000) return `${Math.round(value / 1_000)}k`
  return String(value)
}

function CustomTooltip({ active, payload, label, showForecast }) {
  if (!active || !payload || payload.length === 0) return null

  const point = payload[0]?.payload
  if (!point) return null

  return (
    <div className="min-w-[190px] rounded-lg border bg-popover p-3 text-xs text-popover-foreground shadow-md">
      <div className="mb-1.5 border-b pb-1 font-semibold text-foreground">
        {label}
      </div>
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <span className="size-2 rounded-full bg-chart-1" />
            Historical
          </span>
          <span className="font-mono font-semibold text-foreground">
            {numberFormatter.format(point.historical)} tx
          </span>
        </div>
        {showForecast && point.forecast != null && (
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <span className="size-2 rounded-full bg-chart-2" />
              Forecast
            </span>
            <span className="font-mono font-semibold text-foreground">
              {numberFormatter.format(point.forecast)} tx
            </span>
          </div>
        )}
      </div>
    </div>
  )
}

export function BankVolumeBarChart({
  data = BANK_VOLUME_DATA,
  title = "Volume by Bank",
  isForecastMode = false,
}) {
  const historicalGradientId = React.useId()
  const forecastGradientId = React.useId()

  return (
    <Card className="flex flex-col">
      <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <CardTitle>{title}</CardTitle>
          <CardDescription className="mt-1">
            {isForecastMode
              ? "Historical vs forecasted transaction volume across member banks."
              : "Historical transaction volume across participating member banks."}
          </CardDescription>
        </div>

        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-xs bg-chart-1" />
            Historical
          </span>
          {isForecastMode && (
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-xs bg-chart-2" />
              Forecast
            </span>
          )}
        </div>
      </CardHeader>

      <CardContent className="flex-1">
        <div className="h-[300px] w-full min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={data}
              margin={{ top: 12, right: 16, left: 4, bottom: 8 }}
              barCategoryGap="24%"
              barGap={8}
            >
              <defs>
                <linearGradient
                  id={historicalGradientId}
                  x1="0"
                  y1="0"
                  x2="0"
                  y2="1"
                >
                  <stop offset="0%" stopColor="var(--chart-1)" stopOpacity={1} />
                  <stop offset="100%" stopColor="var(--chart-1)" stopOpacity={0.75} />
                </linearGradient>
                <linearGradient
                  id={forecastGradientId}
                  x1="0"
                  y1="0"
                  x2="0"
                  y2="1"
                >
                  <stop offset="0%" stopColor="var(--chart-2)" stopOpacity={1} />
                  <stop offset="100%" stopColor="var(--chart-2)" stopOpacity={0.8} />
                </linearGradient>
              </defs>

              <CartesianGrid
                strokeDasharray="3 3"
                vertical={false}
                className="stroke-border"
              />

              <XAxis
                dataKey="bank"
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
              />

              <Tooltip
                cursor={{ fill: "currentColor", opacity: 0.06 }}
                content={<CustomTooltip showForecast={isForecastMode} />}
              />

              <Bar
                dataKey="historical"
                name="Historical"
                fill={`url(#${historicalGradientId})`}
                radius={[8, 8, 0, 0]}
                maxBarSize={56}
                isAnimationActive={true}
                animationDuration={600}
                animationEasing="ease-out"
              />

              {isForecastMode && (
                <Bar
                  dataKey="forecast"
                  name="Forecast"
                  fill={`url(#${forecastGradientId})`}
                  radius={[8, 8, 0, 0]}
                  maxBarSize={56}
                  isAnimationActive={true}
                  animationDuration={700}
                  animationEasing="ease-out"
                />
              )}
            </BarChart>
          </ResponsiveContainer>
        </div>
      </CardContent>
    </Card>
  )
}
