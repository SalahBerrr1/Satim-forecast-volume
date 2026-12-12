"use client"

import * as React from "react"
import Link from "next/link"
import {
  Activity,
  TrendingUp,
  BellRing,
  ArrowUpRight,
  CalendarClock,
  Sparkles,
  History,
  Loader2,
  BarChart3,
  List,
  Search,
  Monitor,
  Download,
  RotateCcw,
} from "lucide-react"
import { toast } from "sonner"
import { useRole } from "@/components/providers/role-provider"
import { useFintechStore } from "@/store/use-fintech-store"
import {
  normalizeForecastData,
  normalizeAlertsList,
  normalizeEventsList,
} from "@/lib/api-mappers"
import {
  applyEventSimulation,
  injectHistoricalCriticalSpike,
} from "@/lib/event-simulation"
import { getRiskLevel } from "@/lib/risk-classification"
import { HistoricalForecastChart } from "@/components/charts/historical-forecast-chart"
import { EventImpactDonutChart } from "@/components/charts/event-impact-donut-chart"
import { BankVolumeBarChart } from "@/components/charts/bank-volume-bar-chart"
import { AlertsTriggeredAreaChart } from "@/components/charts/alerts-triggered-area-chart"
import { HistoricalHourlyHeatmap } from "@/components/charts/historical-hourly-heatmap"
import { AiCopilotBanner } from "@/components/dashboard/ai-copilot-banner"
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { ScrollArea } from "@/components/ui/scroll-area"

const numberFormatter = new Intl.NumberFormat("en-US")

const HORIZON_LIMITS = {
  "1h": 1,
  "24h": 24,
  "7d": 168,
}

const HORIZON_LABELS = {
  "1h": "Next 1 Hour",
  "24h": "Next 24 Hours",
  "7d": "Next 7 Days",
}

export function DashboardView() {
  const { roleConfig } = useRole()
  const setStoreAlerts = useFintechStore((state) => state.setAlerts)
  const acknowledgeStoreAlert = useFintechStore(
    (state) => state.acknowledgeAlert
  )
  const isForecastMode = useFintechStore((state) => state.isForecastMode)
  const setForecastMode = useFintechStore((state) => state.setForecastMode)
  const sessionEvents = useFintechStore((state) => state.sessionEvents)
  const clearSessionEvents = useFintechStore(
    (state) => state.clearSessionEvents
  )

  const [forecastData, setForecastData] = React.useState([])
  const [isForecastLoading, setIsForecastLoading] = React.useState(true)
  const [isComputingForecast, setIsComputingForecast] = React.useState(false)
  const [forecastError, setForecastError] = React.useState(null)
  const computeTimerRef = React.useRef(null)

  const [alerts, setAlerts] = React.useState([])
  const [isAlertsLoading, setIsAlertsLoading] = React.useState(true)
  const [alertsError, setAlertsError] = React.useState(null)
  const shownCriticalToastsRef = React.useRef(new Set())

  const [events, setEvents] = React.useState([])

  const [isModalOpen, setIsModalOpen] = React.useState(false)
  const [searchQuery, setSearchQuery] = React.useState("")
  const [sortOrder, setSortOrder] = React.useState("time-asc")
  const [selectedHorizon, setSelectedHorizon] = React.useState("24h")
  const [isExportingReport, setIsExportingReport] = React.useState(false)

  React.useEffect(() => {
    return () => {
      if (computeTimerRef.current) {
        clearTimeout(computeTimerRef.current)
      }
    }
  }, [])

  const handleGenerateForecast = () => {
    if (isComputingForecast) return
    if (computeTimerRef.current) {
      clearTimeout(computeTimerRef.current)
    }
    setForecastMode(true)
    setIsComputingForecast(true)
    computeTimerRef.current = setTimeout(() => {
      setIsComputingForecast(false)
      toast.success("Forecast generated", {
        description:
          "ML volume projections and confidence bands are now visible.",
      })
    }, 1000)
  }

  const refreshAlertsFromDb = React.useCallback(async () => {
    try {
      const res = await fetch("/api/alerts", { cache: "no-store" })
      if (!res.ok) return
      const payload = await res.json()
      const normalized = normalizeAlertsList(payload)
      setAlerts(normalized)
      setStoreAlerts(normalized)
    } catch {
      // Keep optimistic local state if background sync fails
    }
  }, [setStoreAlerts])

  const acknowledgeAlert = React.useCallback(
    async (alertId, toastId) => {
      try {
        const res = await fetch("/api/alerts", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: alertId }),
        })

        if (!res.ok) {
          const errBody = await res.json().catch(() => ({}))
          throw new Error(
            errBody?.error || `Failed to acknowledge alert (${res.status})`
          )
        }

        if (toastId) {
          toast.dismiss(toastId)
        }
        setAlerts((prev) =>
          prev.map((item) =>
            item.id === alertId
              ? { ...item, acknowledged: true, is_acknowledged: true }
              : item
          )
        )
        acknowledgeStoreAlert(alertId)
        toast.success("Alert acknowledged")
        await refreshAlertsFromDb()
      } catch (err) {
        toast.error("Failed to acknowledge alert", {
          description: err?.message || "Please try again.",
        })
      }
    },
    [acknowledgeStoreAlert, refreshAlertsFromDb]
  )

  React.useEffect(() => {
    if (isAlertsLoading) return
    const unacknowledgedCritical = alerts.filter(
      (a) =>
        a.is_acknowledged === false &&
        String(a.severity || "").toLowerCase() === "high"
    )

    for (const alert of unacknowledgedCritical) {
      if (shownCriticalToastsRef.current.has(alert.id)) continue
      shownCriticalToastsRef.current.add(alert.id)
      const toastId = `critical-alert-${alert.id}`
      const alertText = alert.detail || alert.title
      toast.warning(`CRITICAL ALERT: High volume predicted. ${alertText}`, {
        id: toastId,
        duration: Infinity,
        action: {
          label: "I Read It / Acknowledge",
          onClick: () => acknowledgeAlert(alert.id, toastId),
        },
      })
    }
  }, [alerts, isAlertsLoading, acknowledgeAlert])

  const handleSwitchToHistorical = () => {
    if (computeTimerRef.current) {
      clearTimeout(computeTimerRef.current)
    }
    setIsComputingForecast(false)
    setForecastMode(false)
  }

  const handleExportReport = async () => {
    if (isExportingReport) return
    setIsExportingReport(true)

    const rootEl = document.documentElement
    const wasDark = rootEl.classList.contains("dark")

    // Track temporary DOM mutations so we always restore them cleanly in finally
    const savedStyles = []
    const saveAndApplyStyle = (el, applyFn) => {
      if (!el) return
      savedStyles.push({
        el,
        cssText: el.style.cssText,
        className: el.className,
      })
      applyFn(el)
    }

    try {
      const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
        import("html2canvas-pro"),
        import("jspdf"),
      ])

      const waitForPaint = (ms = 500) =>
        new Promise((resolve) => {
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              setTimeout(resolve, ms)
            })
          })
        })

      const disableCloneAnimations = (clonedDoc, rootId) => {
        const clonedRoot = clonedDoc.getElementById(rootId)
        if (!clonedRoot) return null
        clonedRoot.style.animation = "none"
        clonedRoot.style.transition = "none"
        clonedRoot.style.opacity = "1"
        clonedRoot.querySelectorAll("*").forEach((node) => {
          if (!(node instanceof clonedDoc.defaultView.HTMLElement)) return
          node.style.animation = "none"
          node.style.transition = "none"
        })
        return clonedRoot
      }

      // 1. Temporarily enter Print Mode (Light Mode) so all shadcn/Tailwind tokens render high-contrast dark text on white
      if (wasDark) {
        rootEl.classList.remove("dark")
      }

      const pdf = new jsPDF({
        orientation: "landscape",
        unit: "mm",
        format: "a4",
      })

      const pageWidth = pdf.internal.pageSize.getWidth()
      const pageHeight = pdf.internal.pageSize.getHeight()
      const targetWidth = 280
      const marginX = (pageWidth - targetWidth) / 2
      const bottomMargin = 10

      const todayIso = new Date().toISOString().split("T")[0]
      const generatedLabel = new Date().toLocaleDateString("en-US", {
        year: "numeric",
        month: "short",
        day: "2-digit",
      })

      pdf.setFontSize(16)
      pdf.setTextColor(15, 23, 42)
      pdf.text(`SATIM Operations Report - ${generatedLabel}`, marginX, 15)

      pdf.setFontSize(9.5)
      pdf.setTextColor(71, 85, 105)
      pdf.text(
        `${roleConfig.institution} (${roleConfig.label})  |  Mode: ${isForecastMode ? "Anticipative Forecast" : "Historical"}  |  Horizon: ${HORIZON_LABELS[selectedHorizon] || selectedHorizon}`,
        marginX,
        21
      )

      let cursorY = 28

      const appendCanvasToPdf = (canvas, title) => {
        const imgData = canvas.toDataURL("image/png")
        const headingHeight = 7
        const maxDrawableHeight = pageHeight - 26

        // Preserve exact aspect ratio so images span full width without stretching
        let drawWidth = targetWidth
        let drawHeight = (canvas.height * drawWidth) / canvas.width
        if (drawHeight > maxDrawableHeight) {
          drawHeight = maxDrawableHeight
          drawWidth = (canvas.width * drawHeight) / canvas.height
        }

        if (cursorY + headingHeight + drawHeight > pageHeight - bottomMargin) {
          pdf.addPage()
          cursorY = 14
        }

        pdf.setFontSize(11.5)
        pdf.setTextColor(15, 23, 42)
        pdf.text(title, marginX, cursorY)
        cursorY += headingHeight - 2

        const offsetX = marginX + (targetWidth - drawWidth) / 2
        pdf.addImage(imgData, "PNG", offsetX, cursorY, drawWidth, drawHeight)
        cursorY += drawHeight + 8
      }

      // 2. Capture KPI Grid
      const kpiEl = document.getElementById("pdf-kpis")
      if (kpiEl) {
        saveAndApplyStyle(kpiEl, (el) => {
          el.style.width = "1200px"
          el.style.maxWidth = "1200px"
          el.style.backgroundColor = "#ffffff"
          el.style.color = "#000000"
        })
        await waitForPaint(500)
        const canvas = await html2canvas(kpiEl, {
          backgroundColor: "#ffffff",
          scale: 2,
          logging: false,
          useCORS: true,
          onclone: (clonedDoc) => {
            disableCloneAnimations(clonedDoc, "pdf-kpis")
          },
        })
        appendCanvasToPdf(canvas, "Key Performance Indicators")
      }

      // 3. Capture AI Copilot Card with forced solid white/black and 800ms paint settle
      const copilotEl = document.getElementById("pdf-copilot")
      if (copilotEl) {
        saveAndApplyStyle(copilotEl, (el) => {
          el.style.width = "1200px"
          el.style.maxWidth = "1200px"
          el.style.backgroundColor = "#ffffff"
          el.style.color = "#000000"
          el.style.backgroundImage = "none"
        })
        await waitForPaint(800)
        const canvas = await html2canvas(copilotEl, {
          backgroundColor: "#ffffff",
          scale: 2,
          logging: false,
          useCORS: true,
          onclone: (clonedDoc) => {
            const clonedRoot = disableCloneAnimations(clonedDoc, "pdf-copilot")
            if (!clonedRoot) return
            clonedRoot.style.backgroundColor = "#ffffff"
            clonedRoot.style.color = "#000000"
            clonedRoot.style.backgroundImage = "none"
            clonedRoot.querySelectorAll("*").forEach((node) => {
              if (!(node instanceof clonedDoc.defaultView.HTMLElement)) return
              node.style.backgroundImage = "none"
              node.style.opacity = "1"
            })
          },
        })
        appendCanvasToPdf(canvas, "AI Copilot Analysis")
      }

      // 4. Capture Main Historical vs Forecast Chart at fixed 1200px width
      const mainChartEl = document.getElementById("pdf-main-chart")
      if (mainChartEl) {
        saveAndApplyStyle(mainChartEl, (el) => {
          el.style.width = "1200px"
          el.style.maxWidth = "1200px"
          el.style.height = "auto"
          el.style.overflow = "visible"
          el.style.backgroundColor = "#ffffff"
          el.style.color = "#000000"
        })
        await waitForPaint(500)
        const canvas = await html2canvas(mainChartEl, {
          backgroundColor: "#ffffff",
          scale: 2,
          logging: false,
          useCORS: true,
          onclone: (clonedDoc) => {
            disableCloneAnimations(clonedDoc, "pdf-main-chart")
          },
        })
        appendCanvasToPdf(canvas, "Historical vs Forecast Volume")
      }

      // 5. Capture Secondary Charts stacked at fixed 1200px width, one chart at a time
      const secondaryContainer = document.getElementById("pdf-secondary-charts")
      if (secondaryContainer) {
        saveAndApplyStyle(secondaryContainer, (el) => {
          el.className = "mt-6 flex flex-col gap-6"
          el.style.width = "1200px"
          el.style.maxWidth = "1200px"
          el.style.height = "auto"
          el.style.overflow = "visible"
          el.style.backgroundColor = "#ffffff"
          el.style.color = "#000000"
        })

        // Wait for paint + Recharts ResponsiveContainer to recalculate SVG widths at 1200px
        await waitForPaint(500)

        const secondaryCharts = [
          { id: "pdf-chart-event-impact", title: "Events by Category" },
          { id: "pdf-chart-alerts", title: "Alerts Triggered & Predicted" },
          { id: "pdf-chart-bank-volume", title: "Volume by Bank" },
          { id: "pdf-chart-heatmap", title: "Historical Hourly Density" },
        ]

        for (const chart of secondaryCharts) {
          const chartEl = document.getElementById(chart.id)
          if (!chartEl) continue
          const canvas = await html2canvas(chartEl, {
            backgroundColor: "#ffffff",
            scale: 2,
            logging: false,
            useCORS: true,
            onclone: (clonedDoc) => {
              disableCloneAnimations(clonedDoc, chart.id)
            },
          })
          appendCanvasToPdf(canvas, chart.title)
        }
      }

      pdf.save(`SATIM_Full_Report_${todayIso}.pdf`)
      toast.success("Full report exported", {
        description: `Saved as SATIM_Full_Report_${todayIso}.pdf`,
      })
    } catch (err) {
      toast.error("Failed to export report", {
        description: err?.message || "Please try again.",
      })
    } finally {
      // Restore all temporary inline styles, classes, and original Dark Mode state
      for (let i = savedStyles.length - 1; i >= 0; i -= 1) {
        const { el, cssText, className } = savedStyles[i]
        el.style.cssText = cssText
        el.className = className
      }
      if (wasDark) {
        rootEl.classList.add("dark")
      }
      setIsExportingReport(false)
    }
  }

  React.useEffect(() => {
    let isMounted = true

    async function fetchForecast() {
      setIsForecastLoading(true)
      setForecastError(null)
      try {
        const res = await fetch("/api/forecast")
        if (!res.ok) {
          throw new Error(`Failed to fetch forecast (${res.status})`)
        }
        const payload = await res.json()
        if (!isMounted) return
        setForecastData(normalizeForecastData(payload))
      } catch (err) {
        if (!isMounted) return
        setForecastError(err?.message || "Unable to load forecast data.")
      } finally {
        if (isMounted) setIsForecastLoading(false)
      }
    }

    fetchForecast()
    return () => {
      isMounted = false
    }
  }, [])

  React.useEffect(() => {
    let isMounted = true

    async function fetchAlerts() {
      setIsAlertsLoading(true)
      setAlertsError(null)
      try {
        const res = await fetch("/api/alerts", { cache: "no-store" })
        if (!res.ok) {
          throw new Error(`Failed to fetch alerts (${res.status})`)
        }
        const payload = await res.json()
        if (!isMounted) return
        const normalized = normalizeAlertsList(payload)
        setAlerts(normalized)
        setStoreAlerts(normalized)
      } catch (err) {
        if (!isMounted) return
        setAlertsError(err?.message || "Unable to load alerts.")
      } finally {
        if (isMounted) setIsAlertsLoading(false)
      }
    }

    fetchAlerts()
    return () => {
      isMounted = false
    }
  }, [setStoreAlerts])

  React.useEffect(() => {
    let isMounted = true

    async function fetchEvents() {
      try {
        const res = await fetch("/api/events")
        if (!res.ok) return
        const payload = await res.json()
        if (!isMounted) return
        setEvents(normalizeEventsList(payload))
      } catch {
        // Non-blocking: banner falls back to 'Normal Seasonality'
      }
    }

    fetchEvents()
    return () => {
      isMounted = false
    }
  }, [])

  const horizonScopedData = React.useMemo(() => {
    const limit = HORIZON_LIMITS[selectedHorizon] ?? 24
    const spikedData = injectHistoricalCriticalSpike(forecastData, 2.5)
    const hist = spikedData.filter((d) => d.historical != null)
    const fcst = spikedData
      .filter((d) => d.forecast != null && d.historical == null)
      .slice(0, limit)
    return [...hist, ...fcst]
  }, [forecastData, selectedHorizon])

  // Live Simulation: apply 2.5x (+150%) spike to the next 24h when a High-impact event was added
  const simulatedHorizonData = React.useMemo(
    () => applyEventSimulation(horizonScopedData, sessionEvents, 2.5),
    [horizonScopedData, sessionEvents]
  )

  const activeSimulatedEvent = React.useMemo(
    () =>
      sessionEvents.find(
        (evt) => String(evt?.impact || "").trim().toLowerCase() === "high"
      ) || null,
    [sessionEvents]
  )

  const historicalPoints = React.useMemo(
    () => simulatedHorizonData.filter((d) => d.historical != null),
    [simulatedHorizonData]
  )

  const forecastPoints = React.useMemo(
    () =>
      simulatedHorizonData.filter(
        (d) => d.forecast != null && d.historical == null
      ),
    [simulatedHorizonData]
  )

  const latestHistorical = React.useMemo(() => {
    if (historicalPoints.length === 0) return null
    return historicalPoints[historicalPoints.length - 1]
  }, [historicalPoints])

  const nextPeak = React.useMemo(() => {
    if (forecastPoints.length === 0) return null
    return forecastPoints.reduce((max, curr) =>
      curr.forecast > max.forecast ? curr : max
    )
  }, [forecastPoints])

  const peakVolume = React.useMemo(
    () => (nextPeak?.forecast != null ? Math.round(nextPeak.forecast) : 0),
    [nextPeak]
  )

  const averageVolume = React.useMemo(() => {
    if (historicalPoints.length === 0) return 0
    const total = historicalPoints.reduce(
      (sum, point) => sum + (point.historical ?? 0),
      0
    )
    return Math.round(total / historicalPoints.length)
  }, [historicalPoints])

  const networkRisk = React.useMemo(
    () =>
      getRiskLevel(
        isForecastMode ? peakVolume : (latestHistorical?.historical ?? 0),
        averageVolume
      ),
    [isForecastMode, peakVolume, latestHistorical, averageVolume]
  )

  const totalForecastedVolume = React.useMemo(
    () =>
      Math.round(
        forecastPoints.reduce((sum, point) => sum + (point.forecast ?? 0), 0)
      ),
    [forecastPoints]
  )

  const highestImpactEvent = React.useMemo(() => {
    if (events.length === 0) {
      return { title: "Normal Seasonality", impact: "High" }
    }
    const priority = { High: 3, Medium: 2, Low: 1 }
    const sorted = [...events].sort(
      (a, b) => (priority[b.impact] || 0) - (priority[a.impact] || 0)
    )
    return {
      title: sorted[0]?.title || "Normal Seasonality",
      impact: sorted[0]?.impact || "High",
    }
  }, [events])

  const filteredAndSortedForecastPoints = React.useMemo(() => {
    const query = searchQuery.trim().toLowerCase()
    const filtered = forecastPoints.filter((row) => {
      if (!query) return true
      return (
        String(row.date || "").toLowerCase().includes(query) ||
        String(row.rawTime || "").toLowerCase().includes(query)
      )
    })

    const sorted = [...filtered]
    sorted.sort((a, b) => {
      if (sortOrder === "volume-desc") {
        return (b.forecast ?? 0) - (a.forecast ?? 0)
      }
      const timeA = Date.parse(a.rawTime || a.date || "") || 0
      const timeB = Date.parse(b.rawTime || b.date || "") || 0
      if (timeA !== timeB) {
        return sortOrder === "time-desc" ? timeB - timeA : timeA - timeB
      }
      const strA = String(a.rawTime || a.date || "")
      const strB = String(b.rawTime || b.date || "")
      return sortOrder === "time-desc"
        ? strB.localeCompare(strA)
        : strA.localeCompare(strB)
    })

    return sorted
  }, [forecastPoints, searchQuery, sortOrder])

  const chartDisplayData = React.useMemo(() => {
    if (isForecastMode) return simulatedHorizonData
    return historicalPoints
  }, [isForecastMode, simulatedHorizonData, historicalPoints])

  const isChartLoading = isForecastLoading || isComputingForecast

  const openAlerts = React.useMemo(
    () => alerts.filter((a) => a.is_acknowledged === false),
    [alerts]
  )
  const highAlertsCount = openAlerts.filter((a) => a.severity === "High").length
  const mediumAlertsCount = openAlerts.filter(
    (a) => a.severity === "Medium"
  ).length

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6">
      {/* Header Banner */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-2xl font-semibold tracking-tight">
              Volume Forecast Overview
            </h2>
            <Badge variant="secondary">{roleConfig.label}</Badge>
            <Badge
              variant={isForecastMode ? "default" : "outline"}
              className={
                isForecastMode
                  ? "bg-orange-500 text-white hover:bg-orange-500"
                  : undefined
              }
            >
              {isForecastMode ? "Anticipative Mode" : "Historical Mode"}
            </Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {roleConfig.institution} — {roleConfig.description}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link href="/events">
            <Button variant="outline" size="sm" className="gap-1.5">
              <CalendarClock className="size-3.5" />
              View Events
            </Button>
          </Link>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={() => window.open("/wall", "_blank", "noopener,noreferrer")}
          >
            <Monitor className="size-3.5" />
            Launch Ops Wall
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={() => setIsModalOpen(true)}
          >
            <List className="size-3.5" />
            Forecast Details
          </Button>
          <Select
            items={HORIZON_LABELS}
            value={selectedHorizon}
            onValueChange={setSelectedHorizon}
          >
            <SelectTrigger
              size="sm"
              className="w-[155px]"
              aria-label="Forecast Horizon"
            >
              <SelectValue placeholder="Forecast Horizon">
                {HORIZON_LABELS[selectedHorizon] || "Next 24 Hours"}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="1h">Next 1 Hour</SelectItem>
              <SelectItem value="24h">Next 24 Hours</SelectItem>
              <SelectItem value="7d">Next 7 Days</SelectItem>
            </SelectContent>
          </Select>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="gap-1.5"
            disabled={isExportingReport || isChartLoading}
            onClick={handleExportReport}
          >
            {isExportingReport ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Download className="size-3.5" />
            )}
            Export Report
          </Button>
          {isForecastMode && !isComputingForecast ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="gap-1.5"
              onClick={handleSwitchToHistorical}
            >
              <History className="size-3.5" />
              Historical Mode
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              disabled={isComputingForecast}
              onClick={handleGenerateForecast}
              className="gap-1.5 bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-md transition-all hover:from-blue-700 hover:to-indigo-700 hover:shadow-lg"
            >
              {isComputingForecast ? (
                <>
                  <Loader2 className="size-3.5 animate-spin" />
                  Generating Forecast...
                </>
              ) : (
                <>
                  <Sparkles className="size-3.5" />
                  Generate Forecast
                </>
              )}
            </Button>
          )}
        </div>
      </div>

      {/* KPI Cards */}
      <div
        id="pdf-kpis"
        className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4"
      >
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Current Volume
            </CardTitle>
            <div className="flex size-8 items-center justify-center rounded-md bg-blue-500/10 text-blue-600 dark:text-blue-400">
              <Activity className="size-4" />
            </div>
          </CardHeader>
          <CardContent>
            {isForecastLoading ? (
              <div className="space-y-2">
                <Skeleton className="h-7 w-28" />
                <Skeleton className="h-3.5 w-40" />
              </div>
            ) : (
              <>
                <div className="flex items-baseline gap-2">
                  <span className="text-2xl font-bold tracking-tight">
                    {latestHistorical
                      ? numberFormatter.format(latestHistorical.historical)
                      : "—"}
                  </span>
                  {latestHistorical && (
                    <Badge variant="secondary" className="text-[11px]">
                      {latestHistorical.date}
                    </Badge>
                  )}
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {historicalPoints.length > 0
                    ? `${historicalPoints.length} historical data points loaded`
                    : "No historical volume records"}
                </p>
              </>
            )}
          </CardContent>
        </Card>

        {isForecastMode && (
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">
                Next Expected Peak
              </CardTitle>
              <div className="flex size-8 items-center justify-center rounded-md bg-orange-500/10 text-orange-600 dark:text-orange-400">
                <TrendingUp className="size-4" />
              </div>
            </CardHeader>
            <CardContent>
              {isChartLoading ? (
                <div className="space-y-2">
                  <Skeleton className="h-7 w-28" />
                  <Skeleton className="h-3.5 w-44" />
                </div>
              ) : (
                <>
                  <div className="flex items-baseline gap-2">
                    <span className="text-2xl font-bold tracking-tight">
                      {nextPeak ? numberFormatter.format(nextPeak.forecast) : "—"}
                    </span>
                    {nextPeak && (
                      <Badge variant="outline" className="text-[11px]">
                        {nextPeak.date}
                      </Badge>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {nextPeak && nextPeak.upper_bound != null
                      ? `Upper bound up to ${numberFormatter.format(nextPeak.upper_bound)} tx`
                      : "No forecast peaks scheduled"}
                  </p>
                </>
              )}
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Active Alerts
            </CardTitle>
            <div className="flex size-8 items-center justify-center rounded-md bg-destructive/10 text-destructive">
              <BellRing className="size-4" />
            </div>
          </CardHeader>
          <CardContent>
            {isAlertsLoading ? (
              <div className="space-y-2">
                <Skeleton className="h-7 w-24" />
                <Skeleton className="h-3.5 w-44" />
              </div>
            ) : alertsError ? (
              <p className="text-xs text-destructive">{alertsError}</p>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-baseline gap-2">
                    <span className="text-2xl font-bold tracking-tight">
                      {openAlerts.length}
                    </span>
                    <Badge
                      variant={
                        openAlerts.length > 0 ? "destructive" : "secondary"
                      }
                      className="text-[11px]"
                    >
                      {openAlerts.length > 0 ? "Action Needed" : "All Clear"}
                    </Badge>
                  </div>
                  <Link
                    href="/alerts"
                    className="inline-flex items-center gap-0.5 text-xs font-medium text-primary hover:underline"
                  >
                    Inspect
                    <ArrowUpRight className="size-3.5" />
                  </Link>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {highAlertsCount} High, {mediumAlertsCount} Medium unacknowledged
                </p>
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Total Forecasted Volume
            </CardTitle>
            <div className="flex size-8 items-center justify-center rounded-md bg-indigo-500/10 text-indigo-600 dark:text-indigo-400">
              <BarChart3 className="size-4" />
            </div>
          </CardHeader>
          <CardContent>
            {isChartLoading ? (
              <div className="space-y-2">
                <Skeleton className="h-7 w-32" />
                <Skeleton className="h-3.5 w-40" />
              </div>
            ) : (
              <>
                <div className="flex items-baseline gap-2">
                  <span className="text-2xl font-bold tracking-tight">
                    {forecastPoints.length > 0
                      ? `${numberFormatter.format(totalForecastedVolume)} tx`
                      : "—"}
                  </span>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  Expected over selected horizon
                </p>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Prominent AI Copilot Recommendation Hero Card (Forecast Mode only) */}
      {isForecastMode && !isComputingForecast && (
        <div id="pdf-copilot">
          <AiCopilotBanner
            peakVolume={peakVolume}
            averageVolume={averageVolume}
            eventName={highestImpactEvent.title}
            eventImpact={highestImpactEvent.impact}
            forecastPoints={forecastPoints}
          />
        </div>
      )}

      {/* Live Event Simulation Banner */}
      {isForecastMode && activeSimulatedEvent && (
        <div className="flex flex-col gap-2 rounded-lg border border-orange-500/40 bg-orange-500/10 px-4 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2 text-foreground">
            <TrendingUp className="size-4 shrink-0 text-orange-600 dark:text-orange-400" />
            <span>
              <strong>Live Simulation Active:</strong> Applied{" "}
              <strong className="font-mono">+150% (2.5x)</strong> spike to next
              24h forecast for High-impact event{" "}
              <strong>&ldquo;{activeSimulatedEvent.title}&rdquo;</strong>.
            </span>
          </div>
          <Button
            type="button"
            variant="outline"
            size="xs"
            className="w-fit gap-1.5"
            onClick={() => {
              clearSessionEvents()
              toast.info("Reverted to baseline ML forecast")
            }}
          >
            <RotateCcw className="size-3" />
            Reset Simulation
          </Button>
        </div>
      )}

      {/* Current Network Risk Status Indicator above Main Chart */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3 shadow-xs">
        <div className="flex items-center gap-2.5">
          <span
            className={`size-3 rounded-full ${networkRisk.color} ${
              networkRisk.level === "Critical" ? "animate-ping" : ""
            }`}
          />
          <span className="text-sm font-semibold tracking-tight text-foreground sm:text-base">
            Current Network Risk:{" "}
            <span className={networkRisk.text}>{networkRisk.level}</span>
          </span>
        </div>
        <Badge
          variant="outline"
          className={`text-xs font-semibold ${networkRisk.badgeClass}`}
        >
          {networkRisk.level} Risk
        </Badge>
      </div>

      {/* Main Historical vs Forecast Chart */}
      <div id="pdf-main-chart">
        <HistoricalForecastChart
          data={chartDisplayData}
          scopeLabel={roleConfig.scope}
          loading={isChartLoading}
          error={forecastError}
          isForecastMode={isForecastMode}
          selectedHorizon={selectedHorizon}
        />
      </div>

      {/* Secondary Charts Grid (All 4 visualizations visible at a glance) */}
      <div
        id="pdf-secondary-charts"
        className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2"
      >
        <div id="pdf-chart-event-impact" className="w-full">
          <EventImpactDonutChart
            isForecastMode={isForecastMode && !isComputingForecast}
          />
        </div>
        <div id="pdf-chart-alerts" className="w-full">
          <AlertsTriggeredAreaChart
            isForecastMode={isForecastMode && !isComputingForecast}
          />
        </div>
        <div id="pdf-chart-bank-volume" className="w-full">
          <BankVolumeBarChart
            title="Volume by Bank"
            isForecastMode={isForecastMode && !isComputingForecast}
          />
        </div>
        <div id="pdf-chart-heatmap" className="w-full">
          <HistoricalHourlyHeatmap
            isForecastMode={isForecastMode && !isComputingForecast}
          />
        </div>
      </div>

      {/* Hourly Forecast Windows Modal */}
      <Dialog open={isModalOpen} onOpenChange={setIsModalOpen}>
        <DialogContent className="sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>Hourly Forecast Windows</DialogTitle>
            <DialogDescription>
              Projected transaction volume and confidence bounds from the forecast API
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter by date or time (e.g., Oct 10, 12:00)..."
                className="pl-8"
                aria-label="Filter forecast windows by date or time"
              />
            </div>

            <Select value={sortOrder} onValueChange={setSortOrder}>
              <SelectTrigger
                className="w-full sm:w-56"
                aria-label="Sort forecast windows"
              >
                <SelectValue placeholder="Sort by" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="time-asc">Time (Ascending)</SelectItem>
                <SelectItem value="time-desc">Time (Descending)</SelectItem>
                <SelectItem value="volume-desc">Volume (High to Low)</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <ScrollArea className="h-[500px] pr-3">
            {isChartLoading ? (
              <div className="divide-y rounded-lg border">
                {[0, 1, 2, 3, 4].map((idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between px-4 py-3"
                  >
                    <div className="space-y-1.5">
                      <Skeleton className="h-4 w-32" />
                      <Skeleton className="h-3 w-44" />
                    </div>
                    <Skeleton className="h-5 w-20" />
                  </div>
                ))}
              </div>
            ) : filteredAndSortedForecastPoints.length === 0 ? (
              <div className="rounded-lg border border-dashed px-4 py-12 text-center text-sm text-muted-foreground">
                {forecastPoints.length === 0
                  ? "No upcoming forecast intervals returned."
                  : "No forecast windows match your search query."}
              </div>
            ) : (
              <div className="divide-y rounded-lg border">
                {filteredAndSortedForecastPoints.map((row) => {
                  const isPeak = nextPeak && row.date === nextPeak.date
                  return (
                    <div
                      key={row.rawTime || row.date}
                      className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div>
                        <p className="text-sm font-medium">{row.date}</p>
                        <p className="text-xs text-muted-foreground">
                          {row.lower_bound != null && row.upper_bound != null
                            ? `Range: ${numberFormatter.format(row.lower_bound)} – ${numberFormatter.format(row.upper_bound)} tx`
                            : "Confidence bounds unavailable"}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <div className="text-right">
                          <p className="text-sm font-semibold">
                            {numberFormatter.format(row.forecast)} tx
                          </p>
                        </div>
                        <Badge variant={isPeak ? "destructive" : "secondary"}>
                          {isPeak ? "Peak" : "Forecast"}
                        </Badge>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </ScrollArea>
        </DialogContent>
      </Dialog>
    </div>
  )
}
