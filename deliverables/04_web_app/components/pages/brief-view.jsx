"use client"

import * as React from "react"
import Link from "next/link"
import { motion, useReducedMotion } from "motion/react"
import {
  AlertTriangle,
  BellRing,
  CheckCircle2,
  ClipboardCheck,
  Download,
  Gauge,
  Loader2,
  RefreshCw,
  Send,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
  Zap,
} from "lucide-react"
import { toast } from "sonner"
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"

const nf = new Intl.NumberFormat("en-US")
const EASE = [0.22, 1, 0.36, 1]

const stampFmt = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "Africa/Algiers",
})

function formatStamp(iso) {
  if (!iso) return "—"
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? String(iso) : stampFmt.format(d)
}

export function BriefView() {
  const reduceMotion = useReducedMotion()
  const { role } = useRole()
  const isCentral = role === "Central Admin"
  const isAdmin = isCentral || role === "Bank Admin"

  const [retryKey, setRetryKey] = React.useState(0)
  const [result, setResult] = React.useState({
    key: -1,
    error: null,
    data: null,
  })
  const [isExporting, setIsExporting] = React.useState(false)
  const [sendOpen, setSendOpen] = React.useState(false)
  const [isSending, setIsSending] = React.useState(false)

  React.useEffect(() => {
    const controller = new AbortController()
    fetch("/api/brief", { cache: "no-store", signal: controller.signal })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}))
        if (!res.ok) {
          throw new Error(body?.error || `Brief unavailable (${res.status})`)
        }
        setResult({ key: retryKey, error: null, data: body })
      })
      .catch((err) => {
        if (err?.name === "AbortError") return
        setResult({
          key: retryKey,
          error: err?.message || "Unable to load morning brief.",
          data: null,
        })
      })
    return () => controller.abort()
  }, [retryKey])

  const loading = result.key !== retryKey
  const error = result.key === retryKey ? result.error : null
  const data = result.key === retryKey ? result.data : null

  const handleDownloadPdf = async () => {
    if (isExporting || !data) return
    setIsExporting(true)
    const rootEl = document.documentElement
    const wasDark = rootEl.classList.contains("dark")
    const briefEl = document.getElementById("morning-brief-sheet")
    const prevCss = briefEl ? briefEl.style.cssText : ""
    try {
      const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
        import("html2canvas-pro"),
        import("jspdf"),
      ])
      if (wasDark) rootEl.classList.remove("dark")
      if (briefEl) {
        briefEl.style.width = "1050px"
        briefEl.style.maxWidth = "1050px"
        briefEl.style.backgroundColor = "#ffffff"
        briefEl.style.color = "#0f172a"
        briefEl.style.padding = "16px"
      }
      await new Promise((r) => setTimeout(r, 400))
      const canvas = await html2canvas(briefEl, {
        backgroundColor: "#ffffff",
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
      const todayIso = new Date().toISOString().split("T")[0]
      pdf.save(`SATIM_Morning_Brief_${todayIso}.pdf`)
      toast.success("Morning brief PDF downloaded")
    } catch (err) {
      toast.error("Failed to export PDF", {
        description: err?.message || "Please try again.",
      })
    } finally {
      if (briefEl) briefEl.style.cssText = prevCss
      if (wasDark) rootEl.classList.add("dark")
      setIsExporting(false)
    }
  }

  const handleConfirmSend = async () => {
    if (!data || isSending) return
    setIsSending(true)
    try {
      const res = await fetch("/api/brief/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          summary: data.summary,
          counts: {
            tomorrow_peaks: data.tomorrow_peaks?.length || 0,
            capacity_crossings: (data.capacity_risks || []).filter((b) => Boolean(b.crossing_ts)).length,
            open_alerts: data.open_alerts?.length || 0,
            anomaly_alerts: data.anomaly_alerts?.length || 0,
            pending_approvals: data.pending_approvals?.length || 0,
          },
          banks: data.trust_scores || [],
        }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body?.error || `Send failed (${res.status})`)
      toast.success("Morning brief sent")
      setSendOpen(false)
      setRetryKey((k) => k + 1)
    } catch (err) {
      toast.error("Could not send morning brief", {
        description: err?.message || "Please try again.",
      })
    } finally {
      setIsSending(false)
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <PageHeader
        eyebrow="Daily Operations"
        title="Morning"
        emphasis="brief"
        description="One-page operational summary scoped to your role: upcoming peaks, capacity pressure, open alerts, pending approvals, and recent forecast accuracy."
      >
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="gap-1.5"
          disabled={loading || !data || isExporting}
          onClick={handleDownloadPdf}
        >
          {isExporting ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <Download className="size-3.5" />
          )}
          Download PDF
        </Button>

        {isCentral && data?.can_send_brief && (
          <Button
            type="button"
            size="sm"
            className="gap-1.5"
            onClick={() => setSendOpen(true)}
          >
            <Send className="size-3.5" />
            Send brief
          </Button>
        )}
      </PageHeader>

      {isCentral && data && !data.webhook_configured && (
        <p className="rounded-lg border border-dashed px-4 py-2.5 text-xs text-muted-foreground">
          Sending is not configured (set <span className="font-mono">MAKE_WEBHOOK_URL</span> on the server to enable Central Admin brief dispatch).
        </p>
      )}

      {loading ? (
        <div className="space-y-4">
          <Skeleton className="h-28 w-full rounded-xl" />
          <div className="grid gap-4 md:grid-cols-2">
            <Skeleton className="h-44 w-full rounded-xl" />
            <Skeleton className="h-44 w-full rounded-xl" />
          </div>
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
      ) : !data ? (
        <Card className="border-dashed">
          <CardContent className="py-12 text-center text-sm text-muted-foreground">
            Not enough data yet for today&apos;s morning brief.
          </CardContent>
        </Card>
      ) : (
        <motion.div
          id="morning-brief-sheet"
          initial={reduceMotion ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, ease: EASE }}
          className="flex flex-col gap-5"
        >
          {/* Plain-language summary */}
          <Card className="border-primary/25 bg-primary/5">
            <CardHeader className="pb-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-[11px] tracking-[0.2em] text-primary uppercase">
                  Executive Summary · {data.scope}
                </span>
                <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                  {formatStamp(data.generated_at)}
                </span>
              </div>
              <CardTitle className="font-display text-2xl font-normal tracking-tight">
                Today&apos;s operational outlook
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              <p className="text-sm leading-relaxed text-foreground">
                {data.summary}
              </p>
              {data.last_sent?.sent_at && (
                <p className="font-mono text-[11px] text-muted-foreground">
                  Last brief sent: {formatStamp(data.last_sent.sent_at)}
                </p>
              )}
            </CardContent>
          </Card>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* 1. Tomorrow's expected peaks */}
            <Card className="ui-lift">
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <TrendingUp className="size-4 text-warning" />
                    Tomorrow&apos;s expected peaks
                  </CardTitle>
                  <Badge variant="outline" className="font-mono text-xs tabular-nums">
                    {data.tomorrow_peaks?.length || 0}
                  </Badge>
                </div>
                <CardDescription>
                  Peak alerts expected within the next 48 hours
                </CardDescription>
              </CardHeader>
              <CardContent>
                {data.tomorrow_peaks?.length ? (
                  <ul className="space-y-2 text-xs">
                    {data.tomorrow_peaks.slice(0, 6).map((p) => (
                      <li
                        key={p.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/20 px-3 py-2"
                      >
                        <div>
                          <p className="font-medium text-foreground">
                            {p.bank_id} · {p.channel}
                          </p>
                          <p className="text-muted-foreground">
                            {formatStamp(p.peak_hour)}
                          </p>
                        </div>
                        <span className="font-mono font-semibold text-foreground tabular-nums">
                          {nf.format(Math.round(p.forecast_p50 || 0))} tx/h
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    No expected volume peaks in the next 48 hours.
                  </p>
                )}
              </CardContent>
            </Card>

            {/* 2. Capacity risks */}
            <Card className="ui-lift">
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Gauge className="size-4 text-primary" />
                    Capacity risks (90% threshold)
                  </CardTitle>
                  <Badge variant="outline" className="font-mono text-xs tabular-nums">
                    {data.capacity_risks?.length || 0} bank(s)
                  </Badge>
                </div>
                <CardDescription>
                  7-day countdown to 90% of hourly capacity
                </CardDescription>
              </CardHeader>
              <CardContent>
                {data.capacity_risks?.length ? (
                  <ul className="space-y-2 text-xs">
                    {data.capacity_risks.map((b) => (
                      <li
                        key={b.bank_id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/20 px-3 py-2"
                      >
                        <div>
                          <p className="font-mono font-semibold text-foreground">
                            {b.bank_id} · {b.bank_name}
                          </p>
                          <p className="text-muted-foreground tabular-nums">
                            {b.crossing_ts
                              ? `Reaches 90% in ${b.hours_until_crossing} h (${formatStamp(b.crossing_ts)})`
                              : "No capacity risk in the next 7 days"}
                          </p>
                        </div>
                        <Badge variant="outline" className="font-mono text-[10px] uppercase">
                          {b.likelihood}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Capacity countdown unavailable.
                  </p>
                )}
              </CardContent>
            </Card>

            {/* 3. Open alerts & anomalies */}
            <Card className="ui-lift">
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <BellRing className="size-4 text-destructive" />
                    Open alerts &amp; anomalies
                  </CardTitle>
                  <div className="flex items-center gap-1.5">
                    <Badge variant="outline" className="font-mono text-xs tabular-nums">
                      {data.open_alerts?.length || 0} open
                    </Badge>
                    <Link href="/alerts" className="text-xs font-medium text-primary hover:underline">
                      Inspect
                    </Link>
                  </div>
                </div>
                <CardDescription>
                  Unacknowledged alerts including recent unexpected drops or surges
                </CardDescription>
              </CardHeader>
              <CardContent>
                {data.open_alerts?.length ? (
                  <ul className="space-y-2 text-xs">
                    {data.open_alerts.slice(0, 6).map((a) => (
                      <li
                        key={a.id}
                        className="rounded-lg border bg-muted/20 px-3 py-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                            {a.alert_type === "unexpected drop" ? (
                              <TrendingDown className="size-3.5 text-destructive" />
                            ) : a.alert_type === "unexpected surge" ? (
                              <Zap className="size-3.5 text-serious" />
                            ) : (
                              <AlertTriangle className="size-3.5 text-warning" />
                            )}
                            {a.title}
                          </span>
                          <span className="font-mono text-[11px] text-muted-foreground">
                            {a.bank_id} · {a.channel}
                          </span>
                        </div>
                        <p className="mt-0.5 line-clamp-2 text-muted-foreground">
                          {a.message}
                        </p>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="inline-flex items-center gap-1.5 text-xs text-success">
                    <CheckCircle2 className="size-3.5" />
                    All alerts acknowledged.
                  </p>
                )}
              </CardContent>
            </Card>

            {/* 4. Trust scores & pending approvals */}
            <Card className="ui-lift">
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <ShieldCheck className="size-4 text-primary" />
                    Trust score{isAdmin ? " & approvals" : ""}
                  </CardTitle>
                  {isAdmin && (
                    <Link href="/approvals" className="text-xs font-medium text-primary hover:underline">
                      {data.pending_approvals?.length || 0} pending
                    </Link>
                  )}
                </div>
                <CardDescription>
                  Last 7 days forecast accuracy{isAdmin ? " and events waiting for validation" : ""}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {data.trust_scores?.length ? (
                  <ul className="space-y-1.5 text-xs">
                    {data.trust_scores.map((t) => (
                      <li
                        key={t.bank_id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/20 px-3 py-2 tabular-nums"
                      >
                        <span className="font-mono font-semibold text-foreground">
                          {t.bank_id}
                        </span>
                        <span className="text-muted-foreground">
                          {Number(t.wape_pct).toFixed(1)}% error · {Math.round(Number(t.coverage_pct))}% inside range
                        </span>
                        <Badge variant="outline" className="text-[10px]">
                          {t.label}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-muted-foreground">Trust scores unavailable.</p>
                )}

                {isAdmin && (
                  <div className="border-t pt-2.5">
                    <div className="mb-1.5 flex items-center gap-1.5 font-mono text-[10px] tracking-[0.16em] text-muted-foreground uppercase">
                      <ClipboardCheck className="size-3.5 text-primary" />
                      Waiting for approval ({data.pending_approvals?.length || 0})
                    </div>
                    {data.pending_approvals?.length ? (
                      <ul className="space-y-1 text-xs">
                        {data.pending_approvals.slice(0, 4).map((ev) => (
                          <li key={ev.id} className="truncate text-muted-foreground">
                            • <strong className="text-foreground">{ev.bank_id}</strong>: {ev.title}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        No declarations waiting for approval.
                      </p>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </motion.div>
      )}

      {/* Confirmation Dialog for Central Admin "Send brief" */}
      <Dialog open={sendOpen} onOpenChange={setSendOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="font-display text-2xl font-normal">
              Send morning brief?
            </DialogTitle>
            <DialogDescription>
              This sends a sanitized network summary (bank names, alert counts, and forecast accuracy — no secrets or personal data) to the configured webhook.
            </DialogDescription>
          </DialogHeader>
          <div className="rounded-lg border bg-muted/30 p-3 text-xs leading-relaxed text-foreground">
            {data?.summary}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={isSending}
              onClick={() => setSendOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={isSending}
              onClick={handleConfirmSend}
              className="gap-1.5"
            >
              {isSending ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Send className="size-3.5" />
              )}
              Confirm &amp; send
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
