"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { motion, useReducedMotion } from "motion/react"
import {
  AlertTriangle,
  Eye,
  Flame,
  RefreshCw,
  Table as TableIcon,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { useRole } from "@/components/providers/role-provider"
import { PageHeader } from "@/components/brand/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"

const nf = new Intl.NumberFormat("en-US")
const EASE = [0.22, 1, 0.36, 1]

const dayFmt = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  day: "2-digit",
  month: "short",
  timeZone: "Africa/Algiers",
})

const fullTsFmt = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "Africa/Algiers",
})

const hourOnlyFmt = new Intl.DateTimeFormat("en-US", {
  hour: "2-digit",
  hour12: false,
  timeZone: "Africa/Algiers",
})

function cellShade(share) {
  if (share >= 0.9) return "bg-primary/85 text-primary-foreground"
  if (share >= 0.8) return "bg-primary/65 text-primary-foreground"
  if (share >= 0.6) return "bg-primary/45 text-foreground"
  if (share >= 0.4) return "bg-primary/25 text-foreground"
  return "bg-primary/10 text-foreground"
}

function bandInfo(share) {
  if (share >= 0.9) return { key: "serious", label: "Serious (>= 90%)" }
  if (share >= 0.8) return { key: "watch", label: "Watch (80–89%)" }
  return { key: "normal", label: "Normal (< 80%)" }
}

export function StressMapView() {
  const router = useRouter()
  const reduceMotion = useReducedMotion()
  const { role } = useRole()
  const isCentral = role === "Central Admin"

  const [metric, setMetric] = React.useState("p90")
  const [viewMode, setViewMode] = React.useState("heatmap")
  const [retryKey, setRetryKey] = React.useState(0)
  const [activeCell, setActiveCell] = React.useState(null)
  const [result, setResult] = React.useState({
    key: -1,
    error: null,
    data: null,
  })

  React.useEffect(() => {
    const controller = new AbortController()
    fetch("/api/stress", { cache: "no-store", signal: controller.signal })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}))
        if (!res.ok) {
          throw new Error(body?.error || `Stress map unavailable (${res.status})`)
        }
        setResult({ key: retryKey, error: null, data: body })
      })
      .catch((err) => {
        if (err?.name === "AbortError") return
        setResult({
          key: retryKey,
          error: err?.message || "Unable to load stress map.",
          data: null,
        })
      })
    return () => controller.abort()
  }, [retryKey])

  const loading = result.key !== retryKey
  const error = result.key === retryKey ? result.error : null
  const data = result.key === retryKey ? result.data : null
  const banks = React.useMemo(() => (Array.isArray(data?.banks) ? data.banks : []), [data])
  const hours = React.useMemo(() => (Array.isArray(data?.hours) ? data.hours : []), [data])

  const dayGroups = React.useMemo(() => {
    const groups = []
    for (let i = 0; i < hours.length; i++) {
      const d = new Date(hours[i].ts)
      const label = Number.isNaN(d.getTime()) ? `Day ${Math.floor(i / 24) + 1}` : dayFmt.format(d)
      if (groups.length === 0 || groups[groups.length - 1].label !== label) {
        groups.push({ label, startIdx: i, count: 1 })
      } else {
        groups[groups.length - 1].count += 1
      }
    }
    return groups
  }, [hours])

  const dayStartSet = React.useMemo(
    () => new Set(dayGroups.map((g) => g.startIdx)),
    [dayGroups]
  )

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6">
      <PageHeader
        eyebrow="Capacity Pressure"
        title="Network"
        emphasis="stress map"
        description={
          isCentral
            ? "168-hour capacity utilization across all member banks (sum of channel forecasts divided by hourly capacity)."
            : "168-hour capacity utilization for your bank across the next 7 days."
        }
      />

      {loading ? (
        <Skeleton className="h-[360px] w-full rounded-xl" />
      ) : error ? (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center justify-center gap-3 py-12 text-center">
            <p className="text-sm font-medium text-destructive">{error}</p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="gap-1.5"
              onClick={() => setRetryKey((k) => k + 1)}
            >
              <RefreshCw className="size-3.5" />
              Retry
            </Button>
          </CardContent>
        </Card>
      ) : banks.length === 0 || hours.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="py-12 text-center text-sm text-muted-foreground">
            Not enough data yet to compute the capacity stress map.
          </CardContent>
        </Card>
      ) : (
        <motion.div
          initial={reduceMotion ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, ease: EASE }}
          className="flex flex-col gap-5"
        >
          <Card className="ui-lift overflow-hidden">
            <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="font-mono text-[11px] tracking-[0.2em] text-muted-foreground uppercase">
                  7-Day Hourly Matrix
                </p>
                <CardTitle className="font-display text-2xl font-normal tracking-tight">
                  Share of hourly capacity ({metric === "p90" ? "Upper scenario" : "Expected volume"})
                </CardTitle>
                <CardDescription>
                  Hover or focus any cell to inspect details; click a cell to open the dashboard for that bank.
                </CardDescription>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Tabs value={metric} onValueChange={setMetric}>
                  <TabsList>
                    <TabsTrigger value="p50" className="px-3 text-xs">
                      Expected
                    </TabsTrigger>
                    <TabsTrigger value="p90" className="px-3 text-xs">
                      Upper scenario
                    </TabsTrigger>
                  </TabsList>
                </Tabs>

                <div className="inline-flex rounded-lg border bg-muted/40 p-0.5">
                  <Button
                    type="button"
                    size="xs"
                    variant={viewMode === "heatmap" ? "secondary" : "ghost"}
                    className="gap-1 px-2.5"
                    aria-pressed={viewMode === "heatmap"}
                    onClick={() => setViewMode("heatmap")}
                  >
                    <Flame className="size-3.5" />
                    Heatmap
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant={viewMode === "table" ? "secondary" : "ghost"}
                    className="gap-1 px-2.5"
                    aria-pressed={viewMode === "table"}
                    onClick={() => setViewMode("table")}
                  >
                    <TableIcon className="size-3.5" />
                    Table
                  </Button>
                </div>
              </div>
            </CardHeader>

            <CardContent className="space-y-4">
              {viewMode === "heatmap" ? (
                <div className="w-full overflow-x-auto rounded-lg border pb-2">
                  <div className="min-w-[1040px] p-3">
                    {/* Day header row */}
                    <div className="mb-1.5 flex items-center">
                      <div className="sticky left-0 z-10 w-36 shrink-0 bg-card pr-2 font-mono text-[10px] tracking-[0.16em] text-muted-foreground uppercase">
                        Bank
                      </div>
                      <div className="flex flex-1">
                        {dayGroups.map((dg) => (
                          <div
                            key={dg.label}
                            style={{ width: `${(dg.count / hours.length) * 100}%` }}
                            className="border-l border-border pl-1.5 font-mono text-[10px] font-medium text-muted-foreground"
                          >
                            {dg.label}
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Bank rows */}
                    <div className="space-y-1.5">
                      {banks.map((bank) => (
                        <div key={bank.bank_id} className="flex items-center">
                          <div className="sticky left-0 z-10 w-36 shrink-0 bg-card pr-2">
                            <p className="font-mono text-xs font-semibold text-foreground">
                              {bank.bank_id}
                            </p>
                            <p className="truncate text-[11px] text-muted-foreground">
                              {bank.bank_name}
                            </p>
                          </div>

                          <div className="flex flex-1 items-center gap-[1px]">
                            {bank.hours.map((cell, idx) => {
                              const share =
                                metric === "p90" ? cell.share_p90 : cell.share_p50
                              const pct = Math.round(share * 100)
                              const band = bandInfo(share)
                              const isDayStart = idx > 0 && dayStartSet.has(idx)
                              const hrStr = hourOnlyFmt.format(new Date(cell.ts))

                              return (
                                <button
                                  key={cell.ts}
                                  type="button"
                                  onMouseEnter={() => setActiveCell({ bank, cell })}
                                  onFocus={() => setActiveCell({ bank, cell })}
                                  onClick={() =>
                                    router.push(
                                      `/?bank_id=${encodeURIComponent(bank.bank_id)}&ts=${encodeURIComponent(cell.ts)}`
                                    )
                                  }
                                  title={`${bank.bank_id} · ${fullTsFmt.format(new Date(cell.ts))} · ${pct}% of capacity`}
                                  aria-label={`${bank.bank_id} at ${fullTsFmt.format(new Date(cell.ts))}: ${pct}% of capacity (${band.label})`}
                                  className={cn(
                                    "relative h-8 min-w-[5px] flex-1 transition-transform hover:z-10 hover:scale-y-115 focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                                    cellShade(share),
                                    isDayStart && "ml-[2px] border-l border-border",
                                    band.key === "watch" &&
                                      "ring-1 ring-warning ring-inset",
                                    band.key === "serious" &&
                                      "ring-2 ring-serious ring-inset"
                                  )}
                                >
                                  {band.key === "serious" && (
                                    <span
                                      aria-hidden="true"
                                      className="absolute inset-x-0 bottom-0.5 mx-auto block size-1 rounded-full bg-serious"
                                    />
                                  )}
                                  {band.key === "watch" && (
                                    <span
                                      aria-hidden="true"
                                      className="absolute inset-x-0 bottom-0.5 mx-auto block h-0.5 w-1 bg-warning"
                                    />
                                  )}
                                  <span className="sr-only">{hrStr}h</span>
                                </button>
                              )
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="rounded-lg border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="pl-4">Bank</TableHead>
                        <TableHead className="text-right">Capacity</TableHead>
                        <TableHead className="text-right">Peak Load</TableHead>
                        <TableHead className="text-right">Watch (80–89%)</TableHead>
                        <TableHead className="pr-4 text-right">Serious (≥ 90%)</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {banks.map((bank) => {
                        const shares = bank.hours.map((c) =>
                          metric === "p90" ? c.share_p90 : c.share_p50
                        )
                        const maxShare = Math.max(...shares)
                        const watchHrs = shares.filter((s) => s >= 0.8 && s < 0.9).length
                        const seriousHrs = shares.filter((s) => s >= 0.9).length
                        return (
                          <TableRow key={bank.bank_id}>
                            <TableCell className="pl-4 font-medium">
                              <span className="font-mono text-xs">{bank.bank_id}</span> ·{" "}
                              {bank.bank_name}
                            </TableCell>
                            <TableCell className="text-right font-mono text-xs tabular-nums">
                              {nf.format(Math.round(bank.capacity_tx_per_hour))} tx/h
                            </TableCell>
                            <TableCell className="text-right font-mono text-xs font-semibold tabular-nums">
                              {Math.round(maxShare * 100)}%
                            </TableCell>
                            <TableCell className="text-right font-mono text-xs tabular-nums">
                              {watchHrs} h
                            </TableCell>
                            <TableCell className="pr-4 text-right font-mono text-xs font-semibold tabular-nums">
                              {seriousHrs} h
                            </TableCell>
                          </TableRow>
                        )
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}

              {/* Legend */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3 text-xs text-muted-foreground">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-mono text-[10px] tracking-[0.14em] uppercase">
                    Capacity share:
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="size-3 rounded-xs bg-primary/10 ring-1 ring-border" />
                    &lt;40%
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="size-3 rounded-xs bg-primary/25" />
                    40–59%
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="size-3 rounded-xs bg-primary/45" />
                    60–79%
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-medium text-warning">
                    <span className="size-3 rounded-xs bg-primary/65 ring-2 ring-warning" />
                    <Eye className="size-3" />
                    80–89% Watch
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-medium text-serious">
                    <span className="size-3 rounded-xs bg-primary/85 ring-2 ring-serious" />
                    <AlertTriangle className="size-3" />
                    ≥ 90% Serious
                  </span>
                </div>
              </div>

              {/* Hovered / Focused Cell Details */}
              <div className="rounded-lg border bg-muted/25 p-3 text-xs">
                {activeCell ? (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-semibold text-foreground">
                          {activeCell.bank.bank_id} · {activeCell.bank.bank_name}
                        </span>
                        <Badge variant="outline" className="font-mono text-[10px]">
                          {fullTsFmt.format(new Date(activeCell.cell.ts))}
                        </Badge>
                      </div>
                      <p className="text-muted-foreground tabular-nums">
                        Expected{" "}
                        <strong className="text-foreground">
                          {nf.format(Math.round(activeCell.cell.p50))}
                        </strong>{" "}
                        tx/h ({Math.round(activeCell.cell.share_p50 * 100)}%) · Upper range{" "}
                        <strong className="text-foreground">
                          {nf.format(Math.round(activeCell.cell.p90))}
                        </strong>{" "}
                        tx/h ({Math.round(activeCell.cell.share_p90 * 100)}%) · Capacity{" "}
                        {nf.format(Math.round(activeCell.bank.capacity_tx_per_hour))} tx/h
                      </p>
                    </div>
                    {activeCell.cell.events?.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {activeCell.cell.events.map((ev) => (
                          <Badge key={ev} variant="secondary" className="text-[10px]">
                            {ev}
                          </Badge>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-muted-foreground">
                    Hover or tab onto any hour cell above to inspect expected volume, upper range, capacity share, and active events.
                  </p>
                )}
              </div>
            </CardContent>
          </Card>
        </motion.div>
      )}
    </div>
  )
}
