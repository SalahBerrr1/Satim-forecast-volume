"use client"
import * as React from "react"
import Link from "next/link"
import {
  Plus,
  CalendarDays,
  Sparkles,
  ShoppingBag,
  Trophy,
  Wrench,
  Search,
  TrendingUp,
  ClipboardCheck,
  CheckCircle2,
  XCircle,
  List,
  Filter,
  X,
  Download,
} from "lucide-react"
import { toast } from "sonner"
import { useRole } from "@/components/providers/role-provider"
import { useFintechStore } from "@/store/use-fintech-store"
import { normalizeEventsList } from "@/lib/api-mappers"
import {
  DeclareEventDialog,
  EVENT_CATEGORIES,
} from "@/components/events/declare-event-dialog"
import { EventsCalendarView } from "@/components/events/events-calendar-view"
import { EventAuditTrail } from "@/components/events/event-audit-trail"
import {
  EventImpactReplay,
  isReplayEligible,
} from "@/components/events/event-impact-replay"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"

const META_STYLES = {
  celebration: { icon: Sparkles, badgeClass: "bg-primary/10 text-primary border-primary/20" },
  commerce: { icon: ShoppingBag, badgeClass: "bg-info/10 text-info border-info/20" },
  sport: { icon: Trophy, badgeClass: "bg-success/10 text-success border-success/20" },
  maintenance: { icon: Wrench, badgeClass: "bg-warning/10 text-warning border-warning/20" },
}
// Dataset categories (calendar) and declared-event types → visual style; anything else gets the neutral style.
function getCategoryMeta(category) {
  const c = String(category || "").toLowerCase()
  if (/maintenance|incident/.test(c)) return META_STYLES.maintenance
  if (/sport|billetterie/.test(c)) return META_STYLES.sport
  if (/férié|fête|religi|ramadan|touristique|rentrée/.test(c)) return META_STYLES.celebration
  return META_STYLES.commerce
}

const shortDateFmt = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "2-digit",
  timeZone: "UTC",
})

const fullDateFmt = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "2-digit",
  year: "numeric",
  timeZone: "UTC",
})

function parseUtcDate(dateStr) {
  const parts = String(dateStr).split("-").map(Number)
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null
  return new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]))
}

function formatDateRange(startDate, endDate, startTime, endTime) {
  if (!startDate) return "—"
  const start = parseUtcDate(startDate)
  if (!start) return startDate

  const hasTimes = Boolean(startTime || endTime)
  const resolvedStartTime = startTime || "00:00"
  const resolvedEndTime = endTime || resolvedStartTime

  if (!endDate || startDate === endDate) {
    if (hasTimes) {
      return `${shortDateFmt.format(start)}, ${resolvedStartTime} – ${resolvedEndTime}`
    }
    return fullDateFmt.format(start)
  }

  const end = parseUtcDate(endDate)
  if (!end) return fullDateFmt.format(start)

  if (hasTimes) {
    return `${shortDateFmt.format(start)}, ${resolvedStartTime} – ${shortDateFmt.format(end)}, ${resolvedEndTime}`
  }
  if (start.getUTCFullYear() === end.getUTCFullYear()) {
    return `${shortDateFmt.format(start)} – ${fullDateFmt.format(end)}`
  }
  return `${fullDateFmt.format(start)} – ${fullDateFmt.format(end)}`
}

function getStatusVariant(status) {
  if (status === "Active" || status === "Approved") return "default"
  if (status === "Rejected") return "destructive"
  if (status === "Scheduled" || status === "Declared" || status === "Pending") {
    return "secondary"
  }
  return "outline"
}

function getImpactVariant(impact) {
  if (impact === "High") return "destructive"
  if (impact === "Medium") return "secondary"
  return "outline"
}

export function EventsView({ initialView = "calendar" }) {
  const { role, roleConfig } = useRole()
  const eventsRefreshKey = useFintechStore((state) => state.eventsRefreshKey)
  const removeSessionEvent = useFintechStore(
    (state) => state.removeSessionEvent
  )

  const [events, setEvents] = React.useState([])
  const [isLoading, setIsLoading] = React.useState(true)
  const [error, setError] = React.useState(null)

  const isCentralAdmin = role === "Central Admin"
  const declareButtonLabel = isCentralAdmin
    ? "Add Global Event"
    : "Declare Local Event"
  const canApproveEvents = role !== "Bank User"
  const tableColSpan = canApproveEvents ? 6 : 5
  const [categoryFilter, setCategoryFilter] = React.useState("All")
  const [statusFilter, setStatusFilter] = React.useState("All")
  const [searchQuery, setSearchQuery] = React.useState("")
  const [filtersOpen, setFiltersOpen] = React.useState(false)
  const [viewMode, setViewMode] = React.useState(initialView)
  const [dialogOpen, setDialogOpen] = React.useState(false)
  const [dialogInitialValues, setDialogInitialValues] = React.useState(null)
  const [selectedEvent, setSelectedEvent] = React.useState(null)
  const [reloadKey, setReloadKey] = React.useState(0)

  const handleOpenBlankDialog = () => {
    setDialogInitialValues(null)
    setDialogOpen(true)
  }

  const handleSelectDateToAdd = React.useCallback((startIso, endIso) => {
    setDialogInitialValues({
      startDate: startIso,
      endDate: endIso || startIso,
    })
    setDialogOpen(true)
  }, [])

  const handleDialogOpenChange = (open) => {
    setDialogOpen(open)
    if (!open) {
      setDialogInitialValues(null)
    }
  }

  React.useEffect(() => {
    const controller = new AbortController()

    async function loadEvents() {
      try {
        const res = await fetch("/api/events", { signal: controller.signal })
        if (!res.ok) {
          const body = await res.json().catch(() => ({}))
          throw new Error(
            body?.error || `Failed to fetch events (${res.status})`
          )
        }
        const payload = await res.json()
        setEvents(normalizeEventsList(payload))
        setError(null)
      } catch (err) {
        if (err?.name === "AbortError") return
        setError(err?.message || "Unable to load events.")
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false)
        }
      }
    }

    loadEvents()
    return () => controller.abort()
  }, [reloadKey, eventsRefreshKey])

  const handleRetry = () => {
    setIsLoading(true)
    setError(null)
    setReloadKey((prev) => prev + 1)
  }

  const handleEventCreated = (createdEvent, values) => {
    if (createdEvent) {
      setEvents((prev) => [createdEvent, ...prev])
    }
    if (categoryFilter !== "All" && categoryFilter !== values.category) {
      setCategoryFilter("All")
    }
    setSearchQuery("")
  }

  // Approve / reject through the server: PostgreSQL decides who may validate (RLS) and the audit trigger records it.
  const handleEventDecision = async (event, nextStatus) => {
    const decision = nextStatus === "Approved" ? "approve" : "reject"
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(event.id)}/decision`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body?.error || `Decision failed (${res.status})`)
      if (decision === "reject") removeSessionEvent(event.id)
      toast.success(`${nextStatus} "${event.title}"`, { description: `Recorded by ${roleConfig.label} in the audit trail` })
      setReloadKey((prev) => prev + 1)
    } catch (err) {
      toast.error(`Could not ${decision} "${event.title}"`, { description: err?.message })
    }
  }

  const roleScopedEvents = React.useMemo(() => {
    if (isCentralAdmin) return events
    return events.filter((event) => {
      if (event.bankId && roleConfig.bankId) {
        return event.bankId === roleConfig.bankId
      }
      if (event.institution && roleConfig.institution) {
        return event.institution === roleConfig.institution
      }
      return true
    })
  }, [events, isCentralAdmin, roleConfig.bankId, roleConfig.institution])

  const filteredEvents = React.useMemo(() => {
    return roleScopedEvents.filter((event) => {
      const matchesCategory =
        categoryFilter === "All" || event.category === categoryFilter
      const matchesStatus =
        statusFilter === "All" ||
        String(event.status || "").toLowerCase() === statusFilter.toLowerCase()
      const matchesSearch =
        !searchQuery.trim() ||
        event.title.toLowerCase().includes(searchQuery.trim().toLowerCase()) ||
        event.id.toLowerCase().includes(searchQuery.trim().toLowerCase())
      return matchesCategory && matchesStatus && matchesSearch
    })
  }, [roleScopedEvents, categoryFilter, statusFilter, searchQuery])

  const activeEventFilterBadges = React.useMemo(() => {
    const list = []
    if (categoryFilter !== "All") {
      list.push({
        key: "category",
        label: `Category: ${categoryFilter}`,
        onRemove: () => setCategoryFilter("All"),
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
  }, [categoryFilter, statusFilter, searchQuery])

  const handleClearEventFilters = () => {
    setCategoryFilter("All")
    setStatusFilter("All")
    setSearchQuery("")
  }

  const handleExportPdf = async () => {
    try {
      const [{ jsPDF }, { default: autoTable }] = await Promise.all([
        import("jspdf"),
        import("jspdf-autotable"),
      ])

      const doc = new jsPDF({ orientation: "landscape" })
      const todayIso = new Date().toISOString().split("T")[0]
      const generatedLabel = new Date().toLocaleDateString("en-US", {
        year: "numeric",
        month: "short",
        day: "2-digit",
      })

      doc.setFontSize(16)
      doc.setTextColor(15, 23, 42)
      doc.text("SATIM Transaction Forecast - Events Report", 14, 18)

      doc.setFontSize(10)
      doc.setTextColor(100, 116, 139)
      doc.text(
        `Generated: ${generatedLabel}  |  Scope: ${isCentralAdmin ? "All Banks" : roleConfig.institution}  |  Total Events: ${filteredEvents.length}`,
        14,
        25
      )

      const rows = filteredEvents.map((evt) => [
        evt.id || "—",
        evt.title || "—",
        evt.category || "—",
        evt.impact || "—",
        formatDateRange(
          evt.startDate,
          evt.endDate,
          evt.startTime,
          evt.endTime
        ),
        evt.status || "—",
      ])

      autoTable(doc, {
        startY: 32,
        head: [["ID", "Title", "Category", "Impact", "Start Date", "Status"]],
        body: rows,
        styles: { fontSize: 9, cellPadding: 3 },
        headStyles: { fillColor: [37, 99, 235], textColor: 255 },
        alternateRowStyles: { fillColor: [248, 250, 252] },
      })

      doc.save(`Events_Report_${todayIso}.pdf`)
      toast.success("PDF exported successfully", {
        description: `Saved as Events_Report_${todayIso}.pdf`,
      })
    } catch (err) {
      toast.error("Failed to export PDF", {
        description: err?.message || "Please try again.",
      })
    }
  }

  const categoryCounts = React.useMemo(() => {
    return EVENT_CATEGORIES.reduce((acc, cat) => {
      acc[cat] = roleScopedEvents.filter((e) => e.category === cat).length
      return acc
    }, {})
  }, [roleScopedEvents])

  return (
    <div className="flex flex-col gap-6">
      {/* Page Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="font-display text-[38px] leading-[1.05] font-normal tracking-[-0.015em] sm:text-[42px]">Events</h1>
            <Badge variant="secondary">{roleConfig.scope}</Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Track and declare calendar events that drive transaction volume anomalies.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Tabs value={viewMode} onValueChange={setViewMode}>
            <TabsList>
              <TabsTrigger value="list" className="gap-1.5 px-2.5 text-xs">
                <List className="size-3.5" />
                List View
              </TabsTrigger>
              <TabsTrigger value="calendar" className="gap-1.5 px-2.5 text-xs">
                <CalendarDays className="size-3.5" />
                Calendar View
              </TabsTrigger>
            </TabsList>
          </Tabs>

          <Button
            type="button"
            variant="outline"
            size="sm"
            className="w-fit gap-1.5"
            disabled={isLoading}
            onClick={handleExportPdf}
          >
            <Download className="size-4" />
            Export PDF
          </Button>

          <Button
            size="sm"
            className="w-fit gap-1.5"
            onClick={handleOpenBlankDialog}
          >
            <Plus className="size-4" />
            {declareButtonLabel}
          </Button>
        </div>
      </div>

      {/* Main Split Grid: List or Calendar on the Left, Summary on the Right */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left: Events Data Table OR Calendar View */}
        {viewMode === "calendar" ? (
          <div className="lg:col-span-8 xl:col-span-9">
            <EventsCalendarView
              events={filteredEvents}
              isLoading={isLoading}
              onSelectDateToAdd={handleSelectDateToAdd}
              onEventDecision={handleEventDecision}
            />
          </div>
        ) : (
          <Card className="lg:col-span-8 xl:col-span-9">
            <CardHeader className="gap-3">
              <Collapsible open={filtersOpen} onOpenChange={setFiltersOpen}>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <CardTitle>Declared Events</CardTitle>
                    <CardDescription>
                      {isLoading ? (
                        <Skeleton className="mt-1 h-4 w-36" />
                      ) : (
                        `Showing ${filteredEvents.length} of ${roleScopedEvents.length} events (${isCentralAdmin ? "All Banks" : roleConfig.institution})`
                      )}
                    </CardDescription>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {activeEventFilterBadges.map((badge) => (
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
                      {activeEventFilterBadges.length > 0 && (
                        <Badge
                          variant="secondary"
                          className="ml-0.5 h-4 min-w-4 px-1 text-[10px]"
                        >
                          {activeEventFilterBadges.length}
                        </Badge>
                      )}
                    </CollapsibleTrigger>
                  </div>
                </div>

                <CollapsibleContent className="pt-3">
                  <div className="flex flex-col gap-3 rounded-lg border bg-muted/30 p-3">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                      <div className="relative w-full sm:max-w-xs">
                        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                        <Input
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder="Search events..."
                          className="h-8 bg-background pl-8 text-xs"
                          aria-label="Search events"
                        />
                      </div>

                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        disabled={activeEventFilterBadges.length === 0}
                        onClick={handleClearEventFilters}
                        className="w-fit text-xs text-muted-foreground hover:text-foreground"
                      >
                        Clear All
                      </Button>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] font-medium text-muted-foreground">
                          Category:
                        </span>
                        {["All", ...EVENT_CATEGORIES].map((cat) => (
                          <Button
                            key={cat}
                            type="button"
                            size="xs"
                            variant={
                              categoryFilter === cat ? "default" : "outline"
                            }
                            onClick={() => setCategoryFilter(cat)}
                          >
                            {cat}
                            {cat !== "All" && !isLoading && (
                              <span className="ml-1 opacity-75">
                                ({categoryCounts[cat] || 0})
                              </span>
                            )}
                          </Button>
                        ))}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] font-medium text-muted-foreground">
                          Status:
                        </span>
                        {["All", "Pending", "Approved", "Rejected"].map((st) => (
                          <Button
                            key={st}
                            type="button"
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
            </CardHeader>

            <CardContent className="px-0 sm:px-4">
              <div className="rounded-lg border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="pl-4">Title</TableHead>
                      <TableHead>Category</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead
                        className={
                          canApproveEvents ? "text-right" : "pr-4 text-right"
                        }
                      >
                        Impact
                      </TableHead>
                      {canApproveEvents && (
                        <TableHead className="pr-4 text-right">Actions</TableHead>
                      )}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {isLoading ? (
                      Array.from({ length: 5 }).map((_, index) => (
                        <TableRow key={index}>
                          <TableCell className="pl-4">
                            <div className="space-y-1.5">
                              <Skeleton className="h-4 w-44" />
                              <Skeleton className="h-3 w-20" />
                            </div>
                          </TableCell>
                          <TableCell>
                            <Skeleton className="h-5 w-24 rounded-full" />
                          </TableCell>
                          <TableCell>
                            <Skeleton className="h-4 w-32" />
                          </TableCell>
                          <TableCell>
                            <Skeleton className="h-5 w-20 rounded-full" />
                          </TableCell>
                          <TableCell
                            className={
                              canApproveEvents ? "text-right" : "pr-4 text-right"
                            }
                          >
                            <Skeleton className="ml-auto h-5 w-16 rounded-full" />
                          </TableCell>
                          {canApproveEvents && (
                            <TableCell className="pr-4 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <Skeleton className="h-7 w-16 rounded-md" />
                                <Skeleton className="h-7 w-14 rounded-md" />
                              </div>
                            </TableCell>
                          )}
                        </TableRow>
                      ))
                    ) : error ? (
                      <TableRow>
                        <TableCell
                          colSpan={tableColSpan}
                          className="h-28 text-center"
                        >
                          <div className="flex flex-col items-center gap-2">
                            <p className="text-sm text-destructive">{error}</p>
                            <Button
                              size="xs"
                              variant="outline"
                              onClick={handleRetry}
                            >
                              Retry
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ) : filteredEvents.length === 0 ? (
                      <TableRow>
                        <TableCell
                          colSpan={tableColSpan}
                          className="h-24 text-center text-muted-foreground"
                        >
                          {roleScopedEvents.length === 0
                            ? "No events declared yet."
                            : "No events match your current filter."}
                        </TableCell>
                      </TableRow>
                    ) : (
                      filteredEvents.map((event) => {
                        const meta =
                          getCategoryMeta(event.category)
                        const CategoryIcon = meta.icon
                        const isPending = event.status === "Pending"

                        return (
                          <TableRow key={event.id}>
                            <TableCell className="pl-4 font-medium">
                              <div className="flex flex-col items-start gap-0.5">
                                <button
                                  type="button"
                                  onClick={() => setSelectedEvent(event)}
                                  className="text-left font-medium text-foreground underline-offset-4 hover:text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                                >
                                  {event.title}
                                </button>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {event.id && (
                                    <span className="font-mono text-[11px] font-normal text-muted-foreground">
                                      {event.id}
                                    </span>
                                  )}
                                  {isReplayEligible(event) && (
                                    <button
                                      type="button"
                                      onClick={() => setSelectedEvent(event)}
                                      className="rounded border border-primary/25 bg-primary/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-primary hover:bg-primary/15 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                                    >
                                      Replay
                                    </button>
                                  )}
                                </div>
                              </div>
                            </TableCell>

                            <TableCell>
                              <Badge
                                variant="outline"
                                className={`gap-1 ${meta.badgeClass}`}
                              >
                                <CategoryIcon className="size-3" />
                                {event.category}
                              </Badge>
                            </TableCell>

                            <TableCell className="text-muted-foreground">
                              {formatDateRange(
                                event.startDate,
                                event.endDate,
                                event.startTime,
                                event.endTime
                              )}
                            </TableCell>

                            <TableCell>
                              <Badge variant={getStatusVariant(event.status)}>
                                {event.status}
                              </Badge>
                            </TableCell>

                            <TableCell
                              className={
                                canApproveEvents
                                  ? "text-right"
                                  : "pr-4 text-right"
                              }
                            >
                              <div className="inline-flex items-center justify-end gap-2">
                                {event.expectedLift && (
                                  <span className="font-mono text-xs text-muted-foreground">
                                    {event.expectedLift}
                                  </span>
                                )}
                                <Badge variant={getImpactVariant(event.impact)}>
                                  {event.impact}
                                </Badge>
                              </div>
                            </TableCell>

                            {canApproveEvents && (
                              <TableCell className="pr-4 text-right">
                                {isPending ? (
                                  <div className="inline-flex items-center justify-end gap-1.5">
                                    <Button
                                      type="button"
                                      size="xs"
                                      variant="default"
                                      className="gap-1"
                                      onClick={() =>
                                        handleEventDecision(event, "Approved")
                                      }
                                    >
                                      <CheckCircle2 className="size-3" />
                                      Approve
                                    </Button>
                                    <Button
                                      type="button"
                                      size="xs"
                                      variant="outline"
                                      className="gap-1"
                                      onClick={() =>
                                        handleEventDecision(event, "Rejected")
                                      }
                                    >
                                      <XCircle className="size-3" />
                                      Reject
                                    </Button>
                                  </div>
                                ) : (
                                  <span className="text-xs text-muted-foreground">
                                    {event.status}
                                  </span>
                                )}
                              </TableCell>
                            )}
                          </TableRow>
                        )
                      })
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Right: Category Breakdown & Quick Declare Panel */}
        <div className="flex flex-col gap-4 lg:col-span-4 xl:col-span-3">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <CalendarDays className="size-4 text-primary" />
                Events Overview
              </CardTitle>
              <CardDescription>
                Active volume drivers by category
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {EVENT_CATEGORIES.map((cat) => {
                const meta = getCategoryMeta(cat)
                const Icon = meta.icon
                return (
                  <div
                    key={cat}
                    className="flex items-center justify-between rounded-lg border bg-muted/30 px-3 py-2.5"
                  >
                    <div className="flex items-center gap-2.5">
                      <div className="flex size-7 items-center justify-center rounded-md border bg-background">
                        <Icon className="size-3.5 text-muted-foreground" />
                      </div>
                      <span className="text-sm font-medium">{cat}</span>
                    </div>
                    {isLoading ? (
                      <Skeleton className="h-5 w-8 rounded-full" />
                    ) : (
                      <Badge variant="secondary">
                        {categoryCounts[cat] || 0}
                      </Badge>
                    )}
                  </div>
                )
              })}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <TrendingUp className="size-4 text-warning" />
                Forecast Integration
              </CardTitle>
              <CardDescription>
                Declared events are stored in the backend and factored into volume forecasts.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-xs leading-relaxed text-muted-foreground">
                {isCentralAdmin
                  ? "Publish global calendar events visible across all member banks (automatically approved), or review bank submissions in the Approvals queue."
                  : "Declare upcoming holidays, commercial promotions, maintenance windows, or major sports events for your bank."}
              </p>
              <Button
                variant="outline"
                size="sm"
                className="w-full gap-1.5"
                onClick={handleOpenBlankDialog}
              >
                <Plus className="size-4" />
                {declareButtonLabel}
              </Button>
              {isCentralAdmin && (
                <Link href="/approvals" className="block">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="w-full gap-1.5"
                  >
                    <ClipboardCheck className="size-4" />
                    Go to Approvals
                  </Button>
                </Link>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Add Global Event / Declare Local Event Dialog */}
      <DeclareEventDialog
        open={dialogOpen}
        onOpenChange={handleDialogOpenChange}
        initialValues={dialogInitialValues}
        onEventCreated={handleEventCreated}
      />

      {/* Event Detail & Impact Replay Dialog (List View) */}
      <Dialog
        open={Boolean(selectedEvent)}
        onOpenChange={(open) => {
          if (!open) setSelectedEvent(null)
        }}
      >
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
          {selectedEvent && (
            <>
              <DialogHeader>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={getStatusVariant(selectedEvent.status)}>
                    {selectedEvent.status}
                  </Badge>
                  <Badge variant={getImpactVariant(selectedEvent.impact)}>
                    {selectedEvent.impact} Impact
                  </Badge>
                </div>
                <DialogTitle className="font-display text-2xl font-normal tracking-tight">
                  {selectedEvent.title}
                </DialogTitle>
                <DialogDescription>
                  <span className="font-mono text-xs">{selectedEvent.id}</span>
                  {" · "}
                  {formatDateRange(
                    selectedEvent.startDate,
                    selectedEvent.endDate,
                    selectedEvent.startTime,
                    selectedEvent.endTime
                  )}
                </DialogDescription>
              </DialogHeader>

              <EventImpactReplay key={`list-replay-${selectedEvent.id}`} event={selectedEvent} />
              <EventAuditTrail key={`list-audit-${selectedEvent.id}`} eventId={selectedEvent.id} />
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
