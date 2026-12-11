"use client"

import * as React from "react"
import {
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Tooltip,
} from "recharts"
import { cn } from "@/lib/utils"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"

const HISTORICAL_EVENT_DATA = [
  { name: "Commercial", value: 45, color: "#1d4ed8" },
  { name: "Holiday", value: 30, color: "#2563eb" },
  { name: "Sports", value: 15, color: "#60a5fa" },
  { name: "Maintenance", value: 10, color: "#93c5fd" },
]

const FORECASTED_IMPACT_DATA = [
  { name: "Holiday", value: 60, color: "#c2410c" },
  { name: "Commercial", value: 25, color: "#f97316" },
  { name: "Sports", value: 10, color: "#fb923c" },
  { name: "Maintenance", value: 5, color: "#fdba74" },
]

function CustomTooltip({ active, payload, unitLabel }) {
  if (!active || !payload || payload.length === 0) return null
  const entry = payload[0]?.payload
  if (!entry) return null

  return (
    <div className="min-w-[160px] rounded-lg border bg-popover p-2.5 text-xs text-popover-foreground shadow-md">
      <div className="mb-1 flex items-center gap-2 border-b pb-1 font-semibold text-foreground">
        <span
          className="size-2 rounded-full"
          style={{ backgroundColor: entry.color }}
        />
        {entry.name}
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className="text-muted-foreground">{unitLabel}</span>
        <span className="font-mono font-semibold text-foreground">
          {entry.value}%
        </span>
      </div>
    </div>
  )
}

function DonutPanel({ title, dotClass, data, unitLabel, fullWidth = false }) {
  return (
    <div className="flex w-full flex-col items-center gap-3">
      <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
        <span className={cn("size-2 rounded-full", dotClass)} />
        <span>{title}</span>
      </div>

      <div
        className={cn(
          "w-full min-w-0",
          fullWidth ? "h-[260px]" : "h-[210px]"
        )}
      >
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Tooltip content={<CustomTooltip unitLabel={unitLabel} />} />
            <Pie
              data={data}
              dataKey="value"
              nameKey="name"
              cx="50%"
              cy="50%"
              innerRadius="48%"
              outerRadius="78%"
              paddingAngle={3}
              strokeWidth={0}
              isAnimationActive={true}
              animationDuration={600}
            >
              {data.map((entry) => (
                <Cell key={entry.name} fill={entry.color} />
              ))}
            </Pie>
          </PieChart>
        </ResponsiveContainer>
      </div>

      <div
        className={cn(
          "grid w-full gap-1.5 text-xs",
          fullWidth ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-2"
        )}
      >
        {data.map((item) => (
          <div
            key={item.name}
            className="flex items-center justify-between gap-1.5 rounded border bg-muted/30 px-2.5 py-1.5"
          >
            <span className="flex items-center gap-1.5 truncate text-muted-foreground">
              <span
                className="size-2 shrink-0 rounded-full"
                style={{ backgroundColor: item.color }}
              />
              <span className="truncate">{item.name}</span>
            </span>
            <span className="font-mono font-semibold text-foreground">
              {item.value}%
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}

export function EventImpactDonutChart({
  historicalData = HISTORICAL_EVENT_DATA,
  forecastData = FORECASTED_IMPACT_DATA,
  isForecastMode = false,
}) {
  return (
    <Card className="flex flex-col">
      <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <CardTitle>Events by Category</CardTitle>
          <CardDescription className="mt-1">
            {isForecastMode
              ? "Comparing historical event frequency against forecasted category impact."
              : "Historical event frequency distribution across categories."}
          </CardDescription>
        </div>

        <Badge variant="outline" className="w-fit text-xs">
          {isForecastMode ? "Historical vs Forecast" : "Historical"}
        </Badge>
      </CardHeader>

      <CardContent className="flex-1">
        <div
          className={`grid gap-4 ${
            isForecastMode ? "grid-cols-1 md:grid-cols-2" : "grid-cols-1"
          }`}
        >
          {/* Historical Donut: Full 100% width when isForecastMode is false; left column when true */}
          <DonutPanel
            title="Historical Event Frequency"
            dotClass="bg-blue-600"
            data={historicalData}
            unitLabel="Frequency"
            fullWidth={!isForecastMode}
          />

          {/* Forecast Donut: Splits grid into 2 columns and fades in when isForecastMode is true */}
          {isForecastMode && (
            <div className="animate-in fade-in duration-500">
              <DonutPanel
                title="Forecasted Impact"
                dotClass="bg-orange-500"
                data={forecastData}
                unitLabel="Projected Impact"
                fullWidth={false}
              />
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
