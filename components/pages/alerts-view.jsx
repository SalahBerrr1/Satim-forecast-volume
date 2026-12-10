"use client"

import * as React from "react"
import {
  AlertTriangle,
  CheckCircle2,
  OctagonAlert,
  Info,
  Clock,
  Building2,
} from "lucide-react"
import { toast } from "sonner"
import { useRole } from "@/components/providers/role-provider"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"

const INITIAL_ALERTS = [
  {
    id: "ALT-902",
    severity: "Critical",
    title: "Instant Payment Volume Exceeded +18% Upper Band",
    institution: "Atlas Commercial Bank",
    timestamp: "12 mins ago",
    detail:
      "Observed throughput reached 1,420 tx/s against a forecasted ceiling of 1,200 tx/s for the 11:00–14:00 clearing window.",
    acknowledged: false,
  },
  {
    id: "ALT-901",
    severity: "Warning",
    title: "ACH Batch Settlement Delay Risk",
    institution: "Meridian Retail Bank",
    timestamp: "47 mins ago",
    detail:
      "Queue depth trending 9.4% above baseline forecast ahead of the afternoon cutoff.",
    acknowledged: false,
  },
  {
    id: "ALT-898",
    severity: "Info",
    title: "Daily Volume Forecast Model Retrained",
    institution: "Central Clearing Authority",
    timestamp: "2 hours ago",
    detail:
      "Rolling 30-day seasonal weights updated successfully. Backtest MAPE improved from 1.9% to 1.6%.",
    acknowledged: true,
  },
]

const SEVERITY_META = {
  Critical: { icon: OctagonAlert, variant: "destructive" },
  Warning: { icon: AlertTriangle, variant: "secondary" },
  Info: { icon: Info, variant: "outline" },
}

export function AlertsView() {
  const { roleConfig } = useRole()
  const [alerts, setAlerts] = React.useState(INITIAL_ALERTS)

  const openCount = alerts.filter((a) => !a.acknowledged).length

  const toggleAcknowledge = (id) => {
    setAlerts((prev) =>
      prev.map((item) =>
        item.id === id ? { ...item, acknowledged: !item.acknowledged } : item
      )
    )
    toast.success(`Updated alert status for ${id}`)
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-2xl font-semibold tracking-tight">Alerts</h2>
            <Badge variant={openCount > 0 ? "destructive" : "secondary"}>
              {openCount} Open
            </Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Real-time anomaly notifications and threshold breaches for{" "}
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

      <div className="flex flex-col gap-4">
        {alerts.map((alert) => {
          const meta = SEVERITY_META[alert.severity] || SEVERITY_META.Info
          const SeverityIcon = meta.icon

          return (
            <Card
              key={alert.id}
              className={alert.acknowledged ? "opacity-75" : undefined}
            >
              <CardHeader className="pb-3">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
                      <SeverityIcon className="size-4" />
                    </div>
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs text-muted-foreground">
                          {alert.id}
                        </span>
                        <Badge variant={meta.variant}>{alert.severity}</Badge>
                        {alert.acknowledged && (
                          <Badge variant="outline" className="gap-1">
                            <CheckCircle2 className="size-3" />
                            Acknowledged
                          </Badge>
                        )}
                      </div>
                      <CardTitle className="text-base">{alert.title}</CardTitle>
                      <CardDescription>{alert.detail}</CardDescription>
                    </div>
                  </div>

                  <Button
                    variant={alert.acknowledged ? "outline" : "default"}
                    size="sm"
                    className="shrink-0"
                    onClick={() => toggleAcknowledge(alert.id)}
                  >
                    {alert.acknowledged ? "Reopen" : "Acknowledge"}
                  </Button>
                </div>
              </CardHeader>

              <CardContent className="flex flex-wrap items-center gap-4 border-t pt-3 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <Building2 className="size-3.5" />
                  {alert.institution}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="size-3.5" />
                  {alert.timestamp}
                </span>
              </CardContent>
            </Card>
          )
        })}
      </div>
    </div>
  )
}
