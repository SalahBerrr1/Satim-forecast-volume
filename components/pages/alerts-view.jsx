"use client"

import * as React from "react"
import {
  OctagonAlert,
  AlertTriangle,
  Info,
  CheckCircle2,
  Clock,
  Building2,
  TrendingUp,
} from "lucide-react"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { useRole } from "@/components/providers/role-provider"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"

const INITIAL_ALERTS = [
  {
    id: "ALT-904",
    severity: "High",
    title: "Instant Payment Volume Exceeded +18% Upper Bound",
    institution: "Atlas Commercial Bank",
    channel: "Instant Rails",
    deviation: "+18.4%",
    timestamp: "8 mins ago",
    detail:
      "Observed throughput hit 1,420 tx/s against a forecasted upper bound of 1,200 tx/s during the midday clearing window.",
    acknowledged: false,
  },
  {
    id: "ALT-903",
    severity: "High",
    title: "RTGS Liquidity Buffer Approaching Critical Threshold",
    institution: "Central Clearing Authority",
    channel: "RTGS Settlement",
    deviation: "+15.2%",
    timestamp: "24 mins ago",
    detail:
      "Net settlement demand is outpacing the intraday model projection ahead of the 15:00 treasury cutoff.",
    acknowledged: false,
  },
  {
    id: "ALT-902",
    severity: "Medium",
    title: "ACH Batch Clearing Queue Trending Above Baseline",
    institution: "Meridian Retail Bank",
    channel: "ACH Batch",
    deviation: "+9.4%",
    timestamp: "47 mins ago",
    detail:
      "Afternoon payroll file submissions are arriving earlier than expected, elevating processing load within the warning band.",
    acknowledged: false,
  },
  {
    id: "ALT-901",
    severity: "Medium",
    title: "Card Acquiring Spike Detected in Retail Segment",
    institution: "Atlas Commercial Bank",
    channel: "Card Network",
    deviation: "+7.8%",
    timestamp: "1 hour ago",
    detail:
      "POS authorization volume is elevated relative to historical Thursday baselines; monitor for sustained surge.",
    acknowledged: false,
  },
  {
    id: "ALT-898",
    severity: "Low",
    title: "Daily Volume Forecast Model Retrained Successfully",
    institution: "Central Clearing Authority",
    channel: "Forecast Engine",
    deviation: "MAPE 1.6%",
    timestamp: "2 hours ago",
    detail:
      "Rolling 30-day seasonal weights updated with no anomalies detected during backtesting.",
    acknowledged: true,
  },
]

const SEVERITY_STYLES = {
  High: {
    icon: OctagonAlert,
    cardBorder: "border-2 border-red-500 ring-0 dark:border-red-500/85",
    iconWrap: "bg-red-500/10 text-red-600 dark:text-red-400",
    badgeClass:
      "bg-red-500/10 text-red-700 border-red-500/30 dark:text-red-300",
  },
  Medium: {
    icon: AlertTriangle,
    cardBorder: "border-2 border-yellow-500 ring-0 dark:border-yellow-500/85",
    iconWrap: "bg-yellow-500/15 text-yellow-700 dark:text-yellow-400",
    badgeClass:
      "bg-yellow-500/15 text-yellow-800 border-yellow-500/35 dark:text-yellow-300",
  },
  Low: {
    icon: Info,
    cardBorder: "border border-border ring-0",
    iconWrap: "bg-muted text-muted-foreground",
    badgeClass: "bg-muted text-muted-foreground border-border",
  },
}

const SEVERITY_FILTERS = ["All", "High", "Medium", "Low"]

export function AlertsView() {
  const { roleConfig } = useRole()
  const [alerts, setAlerts] = React.useState(INITIAL_ALERTS)
  const [severityFilter, setSeverityFilter] = React.useState("All")

  const openCount = alerts.filter((a) => !a.acknowledged).length
  const highCount = alerts.filter(
    (a) => a.severity === "High" && !a.acknowledged
  ).length
  const mediumCount = alerts.filter(
    (a) => a.severity === "Medium" && !a.acknowledged
  ).length

  const filteredAlerts = React.useMemo(() => {
    if (severityFilter === "All") return alerts
    return alerts.filter((a) => a.severity === severityFilter)
  }, [alerts, severityFilter])

  const handleAcknowledge = (alert) => {
    if (alert.acknowledged) return
    setAlerts((prev) =>
      prev.map((item) =>
        item.id === alert.id ? { ...item, acknowledged: true } : item
      )
    )
    toast.success(`Acknowledged ${alert.id}`, {
      description: alert.title,
    })
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-2xl font-semibold tracking-tight">Alerts</h2>
            <Badge variant={openCount > 0 ? "destructive" : "secondary"}>
              {openCount} Open
            </Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Real-time volume anomalies and threshold alerts for{" "}
            {roleConfig.institution}.
          </p>
        </div>

        <Button
          variant="outline"
          size="sm"
          disabled={openCount === 0}
          onClick={() => {
            setAlerts((prev) => prev.map((a) => ({ ...a, acknowledged: true })))
            toast.success("All alerts acknowledged")
          }}
        >
          Acknowledge All
        </Button>
      </div>

      {/* Filter Bar & Counts */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {SEVERITY_FILTERS.map((level) => (
            <Button
              key={level}
              size="xs"
              variant={severityFilter === level ? "default" : "outline"}
              onClick={() => setSeverityFilter(level)}
            >
              {level}
            </Button>
          ))}
        </div>

        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-red-500" />
            High open: <strong className="text-foreground">{highCount}</strong>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-yellow-500" />
            Medium open:{" "}
            <strong className="text-foreground">{mediumCount}</strong>
          </span>
        </div>
      </div>

      {/* Alerts Card List */}
      <div className="grid gap-4 md:grid-cols-2">
        {filteredAlerts.map((alert) => {
          const style = SEVERITY_STYLES[alert.severity] || SEVERITY_STYLES.Low
          const SeverityIcon = style.icon

          return (
            <Card
              key={alert.id}
              className={cn(
                "transition-opacity",
                style.cardBorder,
                alert.acknowledged && "opacity-75"
              )}
            >
              <CardHeader className="pb-3">
                <div className="flex items-start gap-3">
                  <div
                    className={cn(
                      "mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg",
                      style.iconWrap
                    )}
                  >
                    <SeverityIcon className="size-4" />
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs text-muted-foreground">
                        {alert.id}
                      </span>
                      <Badge variant="outline" className={style.badgeClass}>
                        {alert.severity} Severity
                      </Badge>
                      {alert.acknowledged && (
                        <Badge variant="outline" className="gap-1">
                          <CheckCircle2 className="size-3 text-emerald-600" />
                          Acknowledged
                        </Badge>
                      )}
                    </div>
                    <CardTitle className="text-base leading-snug">
                      {alert.title}
                    </CardTitle>
                  </div>
                </div>
              </CardHeader>

              <CardContent className="space-y-3">
                <CardDescription className="leading-relaxed">
                  {alert.detail}
                </CardDescription>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <Building2 className="size-3.5" />
                    {alert.institution}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <TrendingUp className="size-3.5" />
                    {alert.channel} ({alert.deviation})
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Clock className="size-3.5" />
                    {alert.timestamp}
                  </span>
                </div>
              </CardContent>

              <CardFooter className="mt-auto justify-between gap-2">
                <span className="text-xs text-muted-foreground">
                  {alert.acknowledged
                    ? "Reviewed by operations"
                    : "Requires acknowledgement"}
                </span>
                <Button
                  size="sm"
                  variant={alert.acknowledged ? "outline" : "default"}
                  disabled={alert.acknowledged}
                  onClick={() => handleAcknowledge(alert)}
                >
                  {alert.acknowledged ? "Acknowledged" : "Acknowledge"}
                </Button>
              </CardFooter>
            </Card>
          )
        })}
      </div>
    </div>
  )
}
