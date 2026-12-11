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
  Filter,
  Search,
  X,
} from "lucide-react"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { useRole } from "@/components/providers/role-provider"
import { useFintechStore } from "@/store/use-fintech-store"
import { normalizeAlertsList } from "@/lib/api-mappers"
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
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"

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
  const { role, roleConfig } = useRole()
  const isCentralAdmin = role === "Central Admin"
  const setStoreAlerts = useFintechStore((state) => state.setAlerts)
  const acknowledgeStoreAlert = useFintechStore(
    (state) => state.acknowledgeAlert
  )
  const acknowledgeAllStoreAlerts = useFintechStore(
    (state) => state.acknowledgeAllAlerts
  )

  const [alerts, setAlerts] = React.useState([])
  const [isLoading, setIsLoading] = React.useState(true)
  const [error, setError] = React.useState(null)
  const [severityFilter, setSeverityFilter] = React.useState("All")
  const [statusFilter, setStatusFilter] = React.useState("All")
  const [searchQuery, setSearchQuery] = React.useState("")
  const [filtersOpen, setFiltersOpen] = React.useState(false)
  const [reloadKey, setReloadKey] = React.useState(0)

  React.useEffect(() => {
    const controller = new AbortController()

    async function loadAlerts() {
      try {
        const res = await fetch("/api/alerts", { signal: controller.signal })
        if (!res.ok) {
          const body = await res.json().catch(() => ({}))
          throw new Error(
            body?.error || `Failed to fetch alerts (${res.status})`
          )
        }
        const payload = await res.json()
        const normalized = normalizeAlertsList(payload)
        setAlerts(normalized)
        setStoreAlerts(normalized)
        setError(null)
      } catch (err) {
        if (err?.name === "AbortError") return
        setError(err?.message || "Unable to load alerts.")
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false)
        }
      }
    }

    loadAlerts()
    return () => controller.abort()
  }, [setStoreAlerts, reloadKey])

  const handleRetry = () => {
    setIsLoading(true)
    setError(null)
    setReloadKey((prev) => prev + 1)
  }

  const roleScopedAlerts = React.useMemo(() => {
    if (isCentralAdmin) return alerts
    return alerts.filter((alert) => {
      if (alert.bankId && roleConfig.bankId) {
        return alert.bankId === roleConfig.bankId
      }
      if (alert.institution && roleConfig.institution) {
        return alert.institution === roleConfig.institution
      }
      return true
    })
  }, [alerts, isCentralAdmin, roleConfig.bankId, roleConfig.institution])

  const openCount = roleScopedAlerts.filter((a) => !a.acknowledged).length
  const highCount = roleScopedAlerts.filter(
    (a) => a.severity === "High" && !a.acknowledged
  ).length
  const mediumCount = roleScopedAlerts.filter(
    (a) => a.severity === "Medium" && !a.acknowledged
  ).length

  const filteredAlerts = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return roleScopedAlerts.filter((a) => {
      const matchesSeverity =
        severityFilter === "All" || a.severity === severityFilter
      const matchesStatus =
        statusFilter === "All" ||
        (statusFilter === "Open" ? !a.acknowledged : a.acknowledged)
      const matchesSearch =
        !q ||
        a.title.toLowerCase().includes(q) ||
        (a.detail || "").toLowerCase().includes(q) ||
        (a.institution || "").toLowerCase().includes(q)
      return matchesSeverity && matchesStatus && matchesSearch
    })
  }, [roleScopedAlerts, severityFilter, statusFilter, searchQuery])

  const activeAlertFilterBadges = React.useMemo(() => {
    const list = []
    if (severityFilter !== "All") {
      list.push({
        key: "severity",
        label: `Severity: ${severityFilter}`,
        onRemove: () => setSeverityFilter("All"),
      })
    }
    if (statusFilter !== "All") {
      list.push({
        key: "status",
        label: `Status: ${statusFilter}`,
        onRemove: () => setStatusFilter("All"),
      })
    }
    if (searchQuery.trim()) {
      list.push({
        key: "search",
        label: `Search: "${searchQuery.trim()}"`,
        onRemove: () => setSearchQuery(""),
      })
    }
    return list
  }, [severityFilter, statusFilter, searchQuery])

  const handleClearAlertFilters = () => {
    setSeverityFilter("All")
    setStatusFilter("All")
    setSearchQuery("")
  }

  const handleAcknowledge = (alert) => {
    if (alert.acknowledged) return
    setAlerts((prev) =>
      prev.map((item) =>
        item.id === alert.id ? { ...item, acknowledged: true } : item
      )
    )
    acknowledgeStoreAlert(alert.id)
    toast.success(`Acknowledged ${alert.id}`, {
      description: alert.title,
    })
  }

  const handleAcknowledgeAll = () => {
    setAlerts((prev) => prev.map((item) => ({ ...item, acknowledged: true })))
    acknowledgeAllStoreAlerts()
    toast.success("All alerts acknowledged")
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-2xl font-semibold tracking-tight">Alerts</h2>
            {isLoading ? (
              <Skeleton className="h-5 w-16 rounded-full" />
            ) : (
              <Badge variant={openCount > 0 ? "destructive" : "secondary"}>
                {openCount} Open
              </Badge>
            )}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Real-time volume anomalies and threshold alerts for{" "}
            {roleConfig.institution}.
          </p>
        </div>

        <Button
          variant="outline"
          size="sm"
          disabled={isLoading || openCount === 0}
          onClick={handleAcknowledgeAll}
        >
          Acknowledge All
        </Button>
      </div>

      {/* Collapsible Filter Bar & Counts */}
      <Collapsible open={filtersOpen} onOpenChange={setFiltersOpen}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <CollapsibleTrigger
              render={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                />
              }
            >
              <Filter className="size-3.5" />
              Filters
              {activeAlertFilterBadges.length > 0 && (
                <Badge
                  variant="secondary"
                  className="ml-0.5 h-4 min-w-4 px-1 text-[10px]"
                >
                  {activeAlertFilterBadges.length}
                </Badge>
              )}
            </CollapsibleTrigger>

            {activeAlertFilterBadges.map((badge) => (
              <Badge
                key={badge.key}
                variant="secondary"
                className="gap-1 pr-1.5 text-[11px]"
              >
                <span>{badge.label}</span>
                <button
                  type="button"
                  onClick={badge.onRemove}
                  aria-label={`Remove ${badge.label} filter`}
                  className="rounded-full p-0.5 hover:bg-muted-foreground/20"
                >
                  <X className="size-2.5" />
                </button>
              </Badge>
            ))}
          </div>

          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-red-500" />
              High open:{" "}
              {isLoading ? (
                <Skeleton className="inline-block h-3.5 w-4" />
              ) : (
                <strong className="text-foreground">{highCount}</strong>
              )}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-yellow-500" />
              Medium open:{" "}
              {isLoading ? (
                <Skeleton className="inline-block h-3.5 w-4" />
              ) : (
                <strong className="text-foreground">{mediumCount}</strong>
              )}
            </span>
          </div>
        </div>

        <CollapsibleContent className="pt-3">
          <div className="flex flex-col gap-3 rounded-lg border bg-card p-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="relative w-full sm:max-w-xs">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search alerts..."
                  className="h-8 pl-8 text-xs"
                  aria-label="Search alerts"
                />
              </div>

              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={activeAlertFilterBadges.length === 0}
                onClick={handleClearAlertFilters}
                className="w-fit text-xs text-muted-foreground hover:text-foreground"
              >
                Clear All
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-muted-foreground">
                  Severity:
                </span>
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

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-muted-foreground">
                  Status:
                </span>
                {["All", "Open", "Acknowledged"].map((st) => (
                  <Button
                    key={st}
                    size="xs"
                    variant={statusFilter === st ? "default" : "outline"}
                    onClick={() => setStatusFilter(st)}
                  >
                    {st}
                  </Button>
                ))}
              </div>
            </div>
          </div>
        </CollapsibleContent>
      </Collapsible>

      {/* Alerts Card List */}
      {isLoading ? (
        <div className="grid gap-4 md:grid-cols-2">
          {Array.from({ length: 4 }).map((_, index) => (
            <Card key={index}>
              <CardHeader className="pb-3">
                <div className="flex items-start gap-3">
                  <Skeleton className="mt-0.5 size-9 shrink-0 rounded-lg" />
                  <div className="flex-1 space-y-2">
                    <div className="flex items-center gap-2">
                      <Skeleton className="h-3.5 w-14" />
                      <Skeleton className="h-5 w-24 rounded-full" />
                    </div>
                    <Skeleton className="h-5 w-3/4" />
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="space-y-1.5">
                  <Skeleton className="h-3.5 w-full" />
                  <Skeleton className="h-3.5 w-5/6" />
                </div>
                <div className="flex items-center gap-4">
                  <Skeleton className="h-3.5 w-28" />
                  <Skeleton className="h-3.5 w-24" />
                </div>
              </CardContent>
              <CardFooter className="mt-auto justify-between gap-2">
                <Skeleton className="h-3.5 w-36" />
                <Skeleton className="h-8 w-24 rounded-md" />
              </CardFooter>
            </Card>
          ))}
        </div>
      ) : error ? (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center justify-center gap-3 py-10 text-center">
            <p className="text-sm text-destructive">{error}</p>
            <Button size="sm" variant="outline" onClick={handleRetry}>
              Retry
            </Button>
          </CardContent>
        </Card>
      ) : filteredAlerts.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            {alerts.length === 0
              ? "No alerts found."
              : `No ${severityFilter.toLowerCase()} severity alerts found.`}
          </CardContent>
        </Card>
      ) : (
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
                        {alert.id && (
                          <span className="font-mono text-xs text-muted-foreground">
                            {alert.id}
                          </span>
                        )}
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
                  {alert.detail && (
                    <CardDescription className="leading-relaxed">
                      {alert.detail}
                    </CardDescription>
                  )}

                  {(alert.institution || alert.channel || alert.timestamp) && (
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
                      {alert.institution && (
                        <span className="inline-flex items-center gap-1.5">
                          <Building2 className="size-3.5" />
                          {alert.institution}
                        </span>
                      )}
                      {alert.channel && (
                        <span className="inline-flex items-center gap-1.5">
                          <TrendingUp className="size-3.5" />
                          {alert.channel}
                          {alert.deviation ? ` (${alert.deviation})` : ""}
                        </span>
                      )}
                      {alert.timestamp && (
                        <span className="inline-flex items-center gap-1.5">
                          <Clock className="size-3.5" />
                          {alert.timestamp}
                        </span>
                      )}
                    </div>
                  )}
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
      )}
    </div>
  )
}
