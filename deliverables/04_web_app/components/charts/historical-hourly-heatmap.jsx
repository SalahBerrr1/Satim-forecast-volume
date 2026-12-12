"use client"

import * as React from "react"
import { cn } from "@/lib/utils"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
const HOURS = [
  "00:00",
  "02:00",
  "04:00",
  "06:00",
  "08:00",
  "10:00",
  "12:00",
  "14:00",
  "16:00",
  "18:00",
  "20:00",
  "22:00",
]

// Historical hourly transaction density (tx/window) across the week
const DENSITY_MATRIX = [
  [180, 120, 110, 340, 1180, 1890, 2340, 2120, 1960, 1540, 920, 410], // Mon
  [160, 115, 105, 360, 1260, 2010, 2480, 2240, 2050, 1610, 980, 430], // Tue
  [175, 130, 110, 390, 1310, 2140, 2610, 2380, 2180, 1720, 1040, 460], // Wed
  [190, 135, 120, 410, 1420, 2290, 2790, 2510, 2260, 1840, 1150, 520], // Thu
  [210, 150, 130, 430, 1480, 2420, 2940, 2680, 2410, 2090, 1420, 740], // Fri
  [320, 240, 180, 260, 680, 1340, 1780, 1690, 1520, 1380, 1120, 690], // Sat
  [260, 190, 140, 210, 520, 1080, 1490, 1420, 1290, 1140, 860, 480], // Sun
]

// Cells expected to experience a future volume spike (Friday & Saturday evenings)
const FORECAST_SPIKE_CELLS = {
  "Fri-16:00": "+24%",
  "Fri-18:00": "+34%",
  "Fri-20:00": "+38%",
  "Fri-22:00": "+26%",
  "Sat-16:00": "+22%",
  "Sat-18:00": "+31%",
  "Sat-20:00": "+35%",
  "Sat-22:00": "+28%",
}

const ORANGE_STRIPE_STYLE = {
  backgroundImage:
    "repeating-linear-gradient(-45deg, rgba(249, 115, 22, 0.34) 0px, rgba(249, 115, 22, 0.34) 3px, transparent 3px, transparent 6px)",
}

const numberFormatter = new Intl.NumberFormat("en-US")

function getCellColorClass(value, maxVal) {
  const ratio = maxVal > 0 ? value / maxVal : 0
  if (ratio >= 0.8) {
    return "bg-blue-700 text-white dark:bg-blue-500"
  }
  if (ratio >= 0.6) {
    return "bg-blue-600/85 text-white dark:bg-blue-500/80"
  }
  if (ratio >= 0.4) {
    return "bg-blue-500/55 text-foreground dark:bg-blue-500/55"
  }
  if (ratio >= 0.2) {
    return "bg-blue-500/25 text-foreground dark:bg-blue-500/30"
  }
  return "bg-blue-500/10 text-muted-foreground dark:bg-blue-500/15"
}

export function HistoricalHourlyHeatmap({ isForecastMode = false }) {
  const [hoveredCell, setHoveredCell] = React.useState(null)

  const maxValue = React.useMemo(() => {
    let max = 0
    for (const row of DENSITY_MATRIX) {
      for (const val of row) {
        if (val > max) max = val
      }
    }
    return max
  }, [])

  return (
    <Card className="flex flex-col">
      <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <CardTitle>Historical Hourly Density</CardTitle>
          <CardDescription className="mt-1">
            {isForecastMode
              ? "Past hourly density (blue) overlaid with expected future volume spikes (orange)."
              : "Intraday transaction concentration across days of the week."}
          </CardDescription>
        </div>

        <Badge variant="outline" className="w-fit font-mono text-xs">
          {hoveredCell
            ? `${hoveredCell.day} ${hoveredCell.hour}: ${numberFormatter.format(hoveredCell.value)} tx${
                isForecastMode && hoveredCell.spikeLift
                  ? ` • Spike ${hoveredCell.spikeLift}`
                  : ""
              }`
            : "Hover cell for exact volume"}
        </Badge>
      </CardHeader>

      <CardContent className="flex flex-1 flex-col justify-between gap-4">
        <div className="overflow-x-auto">
          <div className="min-w-[420px] space-y-1.5">
            {/* Hour Column Headers */}
            <div className="grid grid-cols-[36px_repeat(12,minmax(0,1fr))] gap-1 text-center text-[10px] font-medium text-muted-foreground">
              <span />
              {HOURS.map((hour) => (
                <span key={hour} className="truncate">
                  {hour.slice(0, 2)}h
                </span>
              ))}
            </div>

            {/* Heatmap Rows */}
            {DAYS.map((day, dayIdx) => (
              <div
                key={day}
                className="grid grid-cols-[36px_repeat(12,minmax(0,1fr))] items-center gap-1"
              >
                <span className="text-xs font-medium text-muted-foreground">
                  {day}
                </span>
                {HOURS.map((hour, hourIdx) => {
                  const value = DENSITY_MATRIX[dayIdx][hourIdx]
                  const cellKey = `${day}-${hour}`
                  const spikeLift = FORECAST_SPIKE_CELLS[cellKey] || null
                  const showSpike = isForecastMode && Boolean(spikeLift)
                  const isHovered =
                    hoveredCell?.day === day && hoveredCell?.hour === hour

                  return (
                    <button
                      key={cellKey}
                      type="button"
                      onMouseEnter={() =>
                        setHoveredCell({ day, hour, value, spikeLift })
                      }
                      onMouseLeave={() => setHoveredCell(null)}
                      onFocus={() =>
                        setHoveredCell({ day, hour, value, spikeLift })
                      }
                      onBlur={() => setHoveredCell(null)}
                      title={`${day} ${hour} — ${numberFormatter.format(value)} tx${
                        showSpike ? ` (Expected spike ${spikeLift})` : ""
                      }`}
                      aria-label={`${day} ${hour}: ${numberFormatter.format(value)} transactions${
                        showSpike ? `, expected future spike ${spikeLift}` : ""
                      }`}
                      style={showSpike ? ORANGE_STRIPE_STYLE : undefined}
                      className={cn(
                        "relative flex h-7 w-full items-center justify-center rounded-xs transition-all duration-300 outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        getCellColorClass(value, maxValue),
                        showSpike && "ring-1 ring-orange-500/80",
                        isHovered &&
                          "scale-105 ring-2 ring-blue-600 dark:ring-blue-300"
                      )}
                    >
                      {showSpike && (
                        <span
                          aria-hidden="true"
                          className="size-2 rounded-full bg-orange-500 ring-2 ring-background shadow-xs"
                        />
                      )}
                    </button>
                  )
                })}
              </div>
            ))}
          </div>
        </div>

        {/* Intensity & Forecast Spike Legend */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs text-muted-foreground">
          <span>
            Peak past window: Fri 12:00 ({numberFormatter.format(maxValue)} tx)
          </span>
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-1.5">
              <span>Low</span>
              <span className="size-3 rounded-xs bg-blue-500/10" />
              <span className="size-3 rounded-xs bg-blue-500/25" />
              <span className="size-3 rounded-xs bg-blue-500/55" />
              <span className="size-3 rounded-xs bg-blue-600/85" />
              <span className="size-3 rounded-xs bg-blue-700" />
              <span>High</span>
            </div>

            {isForecastMode && (
              <div className="flex items-center gap-1.5 text-orange-600 dark:text-orange-400">
                <span
                  className="relative flex size-3.5 items-center justify-center rounded-xs bg-blue-500/20 ring-1 ring-orange-500/80"
                  style={ORANGE_STRIPE_STYLE}
                >
                  <span className="size-1.5 rounded-full bg-orange-500" />
                </span>
                <span className="font-medium">Expected Future Spike</span>
              </div>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
