"use client"

import * as React from "react"
import Link from "next/link"
import { motion, useReducedMotion } from "motion/react"
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import {
  ArrowRight,
  BarChart3,
  CheckCircle2,
  Info,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Table as TableIcon,
  XCircle,
} from "lucide-react"
import { cn } from "@/lib/utils"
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

const EASE = [0.22, 1, 0.36, 1]

const HORIZON_OPTIONS = [
  { key: "+1h", label: "+1 h" },
  { key: "+24h", label: "+24 h" },
  { key: "+168h", label: "+7 days" },
]

const FACTOR_DESCRIPTIONS = {
  "Recent volume trend":
    "Same-hour 4-week baseline, recent hourly lags, and rolling momentum.",
  "Hour of day":
    "Intra-day rhythm across Algerian banking, retail, and mobile hours.",
  "Day of week":
    "Friday–Saturday weekend pattern and weekly operating cycle.",
  "Channel mix":
    "Differences between GAB, Mobile, E-Commerce, TPE, and Guichet rails.",
  "Payday / salary period":
    "Salary and pension disbursement windows across public and postal cycles.",
  "Holiday or calendar event":
    "Ramadan schedule shifts, religious feasts, national holidays, and commercial dates.",
  "Approved bank event":
    "Bank-declared promotions, campaigns, AADL tranches, and planned maintenance.",
  "Calendar & seasonality":
    "Day of month, month of year, and annual seasonal drift.",
  "Forecast vs normal level":
    "Derived peak-classifier ratios comparing projected volume against the 4-week normal.",
}

function FactorTooltip({ active, payload }) {
  if (!active || !payload || payload.length === 0) return null
  const item = payload[0]?.payload
  if (!item) return null
  return (
    <div className="max-w-[260px] rounded-lg border bg-popover p-3 text-xs text-popover-foreground shadow-md">
      <p className="font-semibold text-foreground">{item.factor}</p>
      <p className="mt-1 font-mono font-semibold text-primary tabular-nums">
        {Number(item.share_pct).toFixed(1)}% of model explanation
      </p>
      {FACTOR_DESCRIPTIONS[item.factor] && (
        <p className="mt-1 leading-relaxed text-muted-foreground">
          {FACTOR_DESCRIPTIONS[item.factor]}
        </p>
      )}
    </div>
  )
}

export function ExplainabilityView() {
  const reduceMotion = useReducedMotion()
  const [horizon, setHorizon] = React.useState("+24h")
  const [viewMode, setViewMode] = React.useState("chart")
  const [retryKey, setRetryKey] = React.useState(0)
  const [result, setResult] = React.useState({
    key: -1,
    error: null,
    data: null,
  })

  React.useEffect(() => {
    const controller = new AbortController()
    fetch("/api/explain/global", {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}))
        if (!res.ok) {
          throw new Error(
            body?.error || `Global explanations unavailable (${res.status})`
          )
        }
        setResult({ key: retryKey, error: null, data: body })
      })
      .catch((err) => {
        if (err?.name === "AbortError") return
        setResult({
          key: retryKey,
          error: err?.message || "Unable to load global explanations.",
          data: null,
        })
      })
    return () => controller.abort()
  }, [retryKey])

  const loading = result.key !== retryKey
  const error = result.key === retryKey ? result.error : null
  const data = result.key === retryKey ? result.data : null

  const factorRows = React.useMemo(() => {
    const list = data?.horizons?.[horizon]
    return Array.isArray(list) ? list : []
  }, [data, horizon])

  const businessEffects = React.useMemo(
    () => (Array.isArray(data?.business_effects) ? data.business_effects : []),
    [data]
  )

  const trustChecks = React.useMemo(
    () => (Array.isArray(data?.trust_checks) ? data.trust_checks : []),
    [data]
  )

  const peakDrivers = React.useMemo(
    () => (Array.isArray(data?.peak_alert_drivers) ? data.peak_alert_drivers : []),
    [data]
  )

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6">
      <PageHeader
        eyebrow="Explainable AI"
        title="How the model"
        emphasis="thinks"
        description="Global drivers across forecast horizons, measured business effects, and automated verification checks on the exact saved models."
      >
        <Link href="/">
          <Button variant="outline" size="sm" className="gap-1.5">
            <Sparkles className="size-3.5 text-primary" />
            Inspect peak drivers on Dashboard
            <ArrowRight className="size-3.5" />
          </Button>
        </Link>
      </PageHeader>

      {/* Honest limitation banner */}
      <div className="flex items-start gap-3 rounded-xl border border-primary/20 bg-primary/5 px-4 py-3 text-xs leading-relaxed text-foreground">
        <Info className="mt-0.5 size-4 shrink-0 text-primary" />
        <div>
          <span className="font-mono text-[11px] font-medium tracking-[0.16em] text-primary uppercase">
            Reading these numbers honestly
          </span>
          <p className="mt-0.5 text-muted-foreground">
            {data?.honest_note ||
              "These explanations show what the saved LightGBM models rely on (statistical associations inside the model), not proven real-world causes."}
          </p>
        </div>
      </div>

      {loading ? (
        <div className="grid gap-6">
          <Skeleton className="h-[380px] w-full rounded-xl" />
          <div className="grid gap-4 md:grid-cols-3">
            <Skeleton className="h-36 w-full rounded-xl" />
            <Skeleton className="h-36 w-full rounded-xl" />
            <Skeleton className="h-36 w-full rounded-xl" />
          </div>
          <Skeleton className="h-64 w-full rounded-xl" />
        </div>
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
      ) : !data || factorRows.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="py-12 text-center text-sm text-muted-foreground">
            Not enough data yet. Run the explainability notebook to generate global model insights.
          </CardContent>
        </Card>
      ) : (
        <motion.div
          initial={reduceMotion ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, ease: EASE }}
          className="flex flex-col gap-6"
        >
          {/* Section 1: Factor importance by horizon */}
          <Card className="ui-lift">
            <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="font-mono text-[11px] tracking-[0.2em] text-muted-foreground uppercase">
                  Global Driver Share
                </p>
                <CardTitle className="font-display text-2xl font-normal tracking-tight">
                  What drives volume forecasts at each horizon
                </CardTitle>
                <CardDescription>
                  Measured across {data.evaluation_window || "the Sep–Oct 2026 test window"}.
                </CardDescription>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Tabs value={horizon} onValueChange={setHorizon}>
                  <TabsList>
                    {HORIZON_OPTIONS.map((opt) => (
                      <TabsTrigger
                        key={opt.key}
                        value={opt.key}
                        className="px-3 text-xs tabular-nums"
                      >
                        {opt.label}
                      </TabsTrigger>
                    ))}
                  </TabsList>
                </Tabs>

                <div className="inline-flex rounded-lg border bg-muted/40 p-0.5">
                  <Button
                    type="button"
                    size="xs"
                    variant={viewMode === "chart" ? "secondary" : "ghost"}
                    className="gap-1 px-2.5"
                    aria-pressed={viewMode === "chart"}
                    onClick={() => setViewMode("chart")}
                  >
                    <BarChart3 className="size-3.5" />
                    Chart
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

            <CardContent>
              {viewMode === "chart" ? (
                <div className="h-[320px] w-full min-w-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={factorRows}
                      layout="vertical"
                      margin={{ top: 4, right: 24, left: 8, bottom: 4 }}
                    >
                      <CartesianGrid
                        strokeDasharray="3 3"
                        horizontal={false}
                        stroke="var(--chart-grid)"
                      />
                      <XAxis
                        type="number"
                        domain={[0, "dataMax + 8"]}
                        tickFormatter={(v) => `${v}%`}
                        tickLine={false}
                        axisLine={false}
                        fontSize={12}
                        className="fill-muted-foreground"
                      />
                      <YAxis
                        type="category"
                        dataKey="factor"
                        width={165}
                        tickLine={false}
                        axisLine={false}
                        fontSize={12}
                        className="fill-foreground"
                      />
                      <Tooltip content={<FactorTooltip />} />
                      <Bar
                        dataKey="share_pct"
                        fill="var(--chart-1)"
                        radius={[0, 6, 6, 0]}
                        barSize={24}
                        isAnimationActive={!reduceMotion}
                        animationDuration={400}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <div className="rounded-lg border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="pl-4">Factor</TableHead>
                        <TableHead>What it includes</TableHead>
                        <TableHead className="pr-4 text-right">
                          Share (%)
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {factorRows.map((row) => (
                        <TableRow key={row.factor}>
                          <TableCell className="pl-4 font-medium">
                            {row.factor}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {FACTOR_DESCRIPTIONS[row.factor] || "—"}
                          </TableCell>
                          <TableCell className="pr-4 text-right font-mono font-semibold tabular-nums">
                            {Number(row.share_pct).toFixed(1)}%
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}

              <p className="mt-3 text-xs text-muted-foreground">
                Click any peak on the{" "}
                <Link href="/" className="font-medium text-primary underline-offset-4 hover:underline">
                  dashboard chart
                </Link>{" "}
                to see why that specific hour is expected.
              </p>
            </CardContent>
          </Card>

          {/* Section 2: Business effects ("What moves volume") */}
          <section className="space-y-3">
            <div>
              <p className="font-mono text-[11px] tracking-[0.2em] text-muted-foreground uppercase">
                Dependence Analysis
              </p>
              <h2 className="font-display text-2xl font-normal tracking-tight">
                What moves volume
              </h2>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {businessEffects.map((item) => (
                <Card key={item.id} className="ui-lift flex flex-col justify-between">
                  <CardHeader className="pb-2">
                    <div className="flex items-center justify-between gap-2">
                      <CardTitle className="text-base font-semibold">
                        {item.title}
                      </CardTitle>
                      {item.metric_pct != null && (
                        <Badge
                          variant="outline"
                          className={cn(
                            "font-mono text-xs tabular-nums",
                            item.metric_pct >= 0
                              ? "border-serious/30 bg-serious/10 text-serious"
                              : "border-success/30 bg-success/10 text-success"
                          )}
                        >
                          {item.metric_pct >= 0 ? "+" : ""}
                          {Number(item.metric_pct).toFixed(1)}%
                        </Badge>
                      )}
                    </div>
                  </CardHeader>
                  <CardContent>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {item.sentence}
                    </p>
                  </CardContent>
                </Card>
              ))}
            </div>
          </section>

          {/* Section 3: Peak alert drivers + Trust checks */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Trust checks */}
            <Card className="ui-lift lg:col-span-7">
              <CardHeader>
                <div className="flex items-center gap-2">
                  <ShieldCheck className="size-4 text-primary" />
                  <p className="font-mono text-[11px] tracking-[0.2em] text-muted-foreground uppercase">
                    Verification Suite
                  </p>
                </div>
                <CardTitle className="font-display text-2xl font-normal tracking-tight">
                  Can you trust it?
                </CardTitle>
                <CardDescription>
                  Automated mathematical, parity, stability, perturbation, and fidelity checks run on the saved models.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2.5">
                {trustChecks.map((tc) => {
                  const passed = String(tc.status).toUpperCase() === "PASS"
                  return (
                    <div
                      key={tc.check}
                      className="flex flex-col gap-1.5 rounded-lg border bg-muted/20 p-3 sm:flex-row sm:items-start sm:justify-between"
                    >
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          {passed ? (
                            <CheckCircle2 className="size-4 shrink-0 text-success" />
                          ) : (
                            <XCircle className="size-4 shrink-0 text-destructive" />
                          )}
                          <span className="text-sm font-medium text-foreground">
                            {tc.check}
                          </span>
                          <Badge
                            variant="outline"
                            className={cn(
                              "font-mono text-[10px]",
                              passed
                                ? "border-success/30 bg-success/10 text-success"
                                : "border-destructive/30 bg-destructive/10 text-destructive"
                            )}
                          >
                            {tc.status}
                          </Badge>
                        </div>
                        <p className="pl-6 text-xs text-muted-foreground">
                          {tc.detail}
                        </p>
                      </div>
                      <span className="pl-6 font-mono text-[11px] text-foreground tabular-nums sm:pl-2 sm:text-right">
                        {tc.metric}
                      </span>
                    </div>
                  )
                })}
              </CardContent>
            </Card>

            {/* Peak alert classifier drivers */}
            <Card className="ui-lift lg:col-span-5">
              <CardHeader>
                <p className="font-mono text-[11px] tracking-[0.2em] text-muted-foreground uppercase">
                  Alert Classifier (+24 h)
                </p>
                <CardTitle className="font-display text-2xl font-normal tracking-tight">
                  Why peak alerts fire
                </CardTitle>
                <CardDescription>
                  Share of explanation across test hours where the peak alert triggered.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2.5">
                {peakDrivers.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    Not enough data yet.
                  </p>
                ) : (
                  peakDrivers.slice(0, 6).map((drv) => (
                    <div key={drv.factor} className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-foreground">
                          {drv.factor}
                        </span>
                        <span className="font-mono font-semibold text-primary tabular-nums">
                          {Number(drv.share_pct).toFixed(1)}%
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                        <div
                          className="h-full rounded-full bg-primary"
                          style={{
                            width: `${Math.max(4, Math.min(100, Number(drv.share_pct)))}%`,
                          }}
                        />
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>
        </motion.div>
      )}
    </div>
  )
}
