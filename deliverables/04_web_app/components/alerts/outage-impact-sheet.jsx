"use client"

import * as React from "react"
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceArea,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import { Download, Loader2, RefreshCw, TrendingDown, Waves } from "lucide-react"
import { toast } from "sonner"
import { Eyebrow } from "@/components/brand/motion-text"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"

const nf = new Intl.NumberFormat("en-US")

const tickFmt = new Intl.DateTimeFormat("en-US", {
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  hour12: false,
  timeZone: "Africa/Algiers",
})

function formatHour(iso) {
  if (!iso) return "—"
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? String(iso) : tickFmt.format(d)
}

function formatAxis(v) {
  if (Math.abs(v) >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`
  if (Math.abs(v) >= 1_000) return `${Number((v / 1_000).toFixed(1))}k`
  return String(Math.round(v))
}

function formatDzd(value) {
  if (value == null || !Number.isFinite(Number(value))) return null
  const num = Number(value)
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M DZD`
  return `${nf.format(Math.round(num))} DZD`
}

function ImpactChartTooltip({ active, payload }) {
  if (!active || !payload || payload.length === 0) return null
  const pt = payload[0]?.payload
  if (!pt) return null
  return (
    <div className="min-w-[185px] rounded-lg border bg-popover p-2.5 text-xs text-popover-foreground shadow-md">
      <p className="mb-1.5 border-b pb-1 font-medium text-foreground">
        {formatHour(pt.time)}{" "}
        <span className="font-mono text-[10px] uppercase text-muted-foreground">
          ({pt.phase})
        </span>
      </p>
      <div className="space-y-1 tabular-nums">
        <div className="flex items-center justify-between gap-3">
          <span className="text-muted-foreground">Expected</span>
          <span className="font-mono font-semibold">
            {nf.format(Math.round(pt.expected_p50))} tx
          </span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-muted-foreground">Actual</span>
          <span className="font-mono font-semibold text-destructive">
            {nf.format(Math.round(pt.actual))} tx
          </span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-muted-foreground">Forecast range</span>
          <span className="font-mono">
            {nf.format(Math.round(pt.expected_p10))}–{nf.format(Math.round(pt.expected_p90))}
          </span>
        </div>
      </div>
    </div>
  )
}

export function OutageImpactSheet({ alert, open, onOpenChange }) {
  const [retryKey, setRetryKey] = React.useState(0)
  const [isExporting, setIsExporting] = React.useState(false)
  const reportRef = React.useRef(null)

  const requestKey = React.useMemo(() => {
    if (!open || !alert?.id) return ""
    return `/api/outage-impact?incident_id=${encodeURIComponent(alert.id)}&r=${retryKey}`
  }, [open, alert?.id, retryKey])

  const [state, setState] = React.useState({ key: "", data: null, error: null })

  React.useEffect(() => {
    if (!requestKey) return
    const controller = new AbortController()
    const cleanUrl = requestKey.replace(/&r=\d+$/, "")
    fetch(cleanUrl, { cache: "no-store", signal: controller.signal })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(body?.error || `Outage report unavailable (${res.status})`)
        setState({ key: requestKey, data: body, error: null })
      })
      .catch((err) => {
        if (err?.name === "AbortError") return
        setState({
          key: requestKey,
          data: null,
          error: err?.message || "Unable to load outage impact report.",
        })
      })
    return () => controller.abort()
  }, [requestKey])

  const loading = Boolean(requestKey && state.key !== requestKey)
  const data = state.key === requestKey ? state.data : null
  const error = state.key === requestKey ? state.error : null

  const chartData = React.useMemo(() => {
    if (!Array.isArray(data?.hours)) return []
    return data.hours.map((h) => ({
      ...h,
      bandRange: [h.expected_p10, h.expected_p90],
    }))
  }, [data])

  const outagePoints = React.useMemo(
    () => chartData.filter((h) => h.phase === "outage"),
    [chartData]
  )

  const handleExportPdf = async () => {
    if (!data?.available || !reportRef.current || isExporting) return
    setIsExporting(true)
    const rootEl = document.documentElement
    const wasDark = rootEl.classList.contains("dark")
    try {
      const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
        import("html2canvas-pro"),
        import("jspdf"),
      ])
      if (wasDark) rootEl.classList.remove("dark")
      await new Promise((r) => setTimeout(r, 300))
      const canvas = await html2canvas(reportRef.current, {
        scale: 2,
        logging: false,
        useCORS: true,
      })
      const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" })
      const pw = pdf.internal.pageSize.getWidth()
      const ph = pdf.internal.pageSize.getHeight()
      const w = pw - 20
      const h = Math.min(ph - 20, (canvas.height * w) / canvas.width)
      pdf.addImage(canvas.toDataURL("image/png"), "PNG", 10, 10, w, h)
      const dateStr = new Date().toISOString().split("T")[0]
      pdf.save(`SATIM_Outage_Impact_${data.bank_id}_${dateStr}.pdf`)
      toast.success("Outage impact report PDF downloaded")
    } catch (err) {
      toast.error("Failed to export PDF", {
        description: err?.message || "Please try again.",
      })
    } finally {
      if (wasDark) rootEl.classList.add("dark")
      setIsExporting(false)
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-xl">
        <SheetHeader>
          <Eyebrow>Incident analysis</Eyebrow>
          <SheetTitle className="font-display text-2xl font-normal tracking-tight">
            Outage impact report
          </SheetTitle>
          <SheetDescription className="text-xs">
            Backtest comparison of observed volume against expected traffic and estimated post-recovery wave.
          </SheetDescription>
        </SheetHeader>

        <div ref={reportRef} className="space-y-4 px-4 pb-6">
          {loading ? (
            <div className="space-y-3">
              <Skeleton className="h-16 w-full rounded-lg" />
              <div className="grid grid-cols-3 gap-2">
                <Skeleton className="h-20 w-full rounded-lg" />
                <Skeleton className="h-20 w-full rounded-lg" />
                <Skeleton className="h-20 w-full rounded-lg" />
              </div>
              <Skeleton className="h-52 w-full rounded-lg" />
            </div>
          ) : error ? (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs">
              <span className="text-destructive">{error}</span>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => setRetryKey((k) => k + 1)}
                className="gap-1"
              >
                <RefreshCw className="size-3" />
                Retry
              </Button>
            </div>
          ) : !data?.available ? (
            <div className="rounded-lg border border-dashed px-4 py-8 text-center text-xs text-muted-foreground">
              {data?.reason || "Outage impact report is available once actual volumes for this window are loaded."}
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant="outline" className="font-mono text-[11px]">
                    {data.bank_id} · {data.channel}
                  </Badge>
                  {alert?.incidentScope && (
                    <Badge variant="outline" className="text-[11px]">
                      {alert.incidentScope}
                    </Badge>
                  )}
                  <Badge variant="outline" className="font-mono text-[11px]">
                    {data.hours_in_window} h window
                  </Badge>
                </div>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={handleExportPdf}
                  disabled={isExporting}
                  className="gap-1.5"
                >
                  {isExporting ? <Loader2 className="size-3 animate-spin" /> : <Download className="size-3" />}
                  Export PDF
                </Button>
              </div>

              <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm leading-relaxed text-foreground">
                {data.summary}
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <div className="rounded-lg border bg-card p-3">
                  <p className="flex items-center gap-1 font-mono text-[10px] tracking-[0.14em] text-muted-foreground uppercase">
                    <TrendingDown className="size-3 text-destructive" />
                    Not processed
                  </p>
                  <p className="mt-1 text-lg font-semibold text-destructive tabular-nums">
                    {nf.format(Math.round(data.transactions_lost))} tx
                  </p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                    Range {nf.format(Math.round(data.transactions_lost_p10))}–{nf.format(Math.round(data.transactions_lost_p90))} tx
                  </p>
                </div>

                <div className="rounded-lg border bg-card p-3">
                  <p className="font-mono text-[10px] tracking-[0.14em] text-muted-foreground uppercase">
                    Value at risk
                  </p>
                  {data.value_at_risk_dzd != null ? (
                    <>
                      <p className="mt-1 text-lg font-semibold text-foreground tabular-nums">
                        {formatDzd(data.value_at_risk_dzd)}
                      </p>
                      <p className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                        Avg ticket {nf.format(Math.round(data.avg_ticket_dzd || 0))} DZD
                      </p>
                    </>
                  ) : (
                    <p className="mt-1 text-xs text-muted-foreground">
                      Amount data not loaded for this series
                    </p>
                  )}
                </div>

                <div className="rounded-lg border bg-card p-3">
                  <p className="flex items-center gap-1 font-mono text-[10px] tracking-[0.14em] text-muted-foreground uppercase">
                    <Waves className="size-3 text-primary" />
                    Catch-up wave
                  </p>
                  {data.catchup?.available ? (
                    <>
                      <p className="mt-1 text-lg font-semibold text-primary tabular-nums">
                        +{nf.format(Math.round(data.catchup.estimated_extra_tx))} tx
                      </p>
                      <p className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                        ~{data.catchup.estimated_duration_h} h recovery
                        {data.catchup.estimated_post_outage_capacity_pct != null
                          ? ` · ${data.catchup.estimated_post_outage_capacity_pct}% capacity`
                          : ""}
                      </p>
                    </>
                  ) : (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {data.catchup?.note || "Not enough historical outages to estimate."}
                    </p>
                  )}
                </div>
              </div>

              <div className="rounded-lg border bg-card p-3">
                <div className="mb-2 flex items-center justify-between text-xs">
                  <span className="font-medium text-foreground">Expected vs actual hourly volume</span>
                  <span className="font-mono text-[10px] text-muted-foreground uppercase">
                    Outage + 4 h recovery
                  </span>
                </div>
                <div className="h-[220px] w-full min-w-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--chart-grid)" />
                      <XAxis
                        dataKey="time"
                        tickFormatter={formatHour}
                        minTickGap={28}
                        tickLine={false}
                        axisLine={false}
                        fontSize={10}
                        className="fill-muted-foreground"
                      />
                      <YAxis
                        tickFormatter={formatAxis}
                        tickLine={false}
                        axisLine={false}
                        width={42}
                        fontSize={10}
                        className="fill-muted-foreground"
                      />
                      <Tooltip content={<ImpactChartTooltip />} />
                      {outagePoints.length > 0 && (
                        <ReferenceArea
                          x1={outagePoints[0].time}
                          x2={outagePoints[outagePoints.length - 1].time}
                          fill="var(--destructive)"
                          fillOpacity={0.08}
                        />
                      )}
                      <Area
                        type="monotone"
                        dataKey="bandRange"
                        stroke="none"
                        fill="var(--chart-2)"
                        fillOpacity={0.14}
                        isAnimationActive={false}
                      />
                      <Line
                        type="monotone"
                        dataKey="expected_p50"
                        name="Expected"
                        stroke="var(--chart-2)"
                        strokeWidth={2}
                        dot={false}
                        isAnimationActive={false}
                      />
                      <Line
                        type="monotone"
                        dataKey="actual"
                        name="Actual"
                        stroke="var(--destructive)"
                        strokeWidth={2.2}
                        dot={{ r: 2.5 }}
                        isAnimationActive={false}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {data.catchup?.note && (
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  {data.catchup.note}
                </p>
              )}
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
