"use client"

import * as React from "react"
import {
  CalendarDays,
  AlertTriangle,
  Plus,
  CheckCircle2,
  XCircle,
  Tag,
  Gauge,
  Clock,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { useRole } from "@/components/providers/role-provider"
import { EventAuditTrail } from "@/components/events/event-audit-trail"
import { EventImpactReplay } from "@/components/events/event-impact-replay"
import { Calendar } from "@/components/ui/calendar"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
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

const CATEGORY_DOT_COLORS = {
  Commercial: "bg-chart-1",
  Holiday: "bg-chart-2",
  Sports: "bg-chart-3",
  Maintenance: "bg-chart-4",
}

const fullDateFmt = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "2-digit",
  year: "numeric",
})

function toLocalDateKey(date) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  return `${year}-${month}-${day}`
}

function parseIsoParts(dateStr) {
  if (!dateStr) return null
  const parts = String(dateStr).slice(0, 10).split("-").map(Number)
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null
  return new Date(parts[0], parts[1] - 1, parts[2])
}

function formatReadableDateRange(startDate, endDate, startTime, endTime) {
  const start = parseIsoParts(startDate)
  if (!start) return startDate || "—"

  const hasTimes = Boolean(startTime || endTime)
  const resolvedStartTime = startTime || "00:00"
  const resolvedEndTime = endTime || resolvedStartTime

  if (!endDate || endDate === startDate) {
    return hasTimes
      ? `${fullDateFmt.format(start)}, ${resolvedStartTime} – ${resolvedEndTime}`
      : fullDateFmt.format(start)
  }
  const end = parseIsoParts(endDate)
  if (!end) return fullDateFmt.format(start)
  return hasTimes
    ? `${fullDateFmt.format(start)} ${resolvedStartTime} – ${fullDateFmt.format(end)} ${resolvedEndTime}`
    : `${fullDateFmt.format(start)} – ${fullDateFmt.format(end)}`
}

function buildEventsByDateMap(events) {
  const map = new Map()

  for (const event of events) {
    const start = parseIsoParts(event.startDate)
    if (!start) continue
    const end = parseIsoParts(event.endDate) || start

    const cursor = new Date(start)
    let guard = 0
    while (cursor <= end && guard < 62) {
      const key = toLocalDateKey(cursor)
      const list = map.get(key) || []
      list.push(event)
      map.set(key, list)
      cursor.setDate(cursor.getDate() + 1)
      guard += 1
    }
  }

  return map
}

function getImpactVariant(impact) {
  if (impact === "High") return "destructive"
  if (impact === "Medium") return "secondary"
  return "outline"
}

function getStatusVariant(status) {
  const lower = String(status || "").toLowerCase()
  if (lower === "approved" || lower === "active") return "default"
  if (lower === "rejected") return "destructive"
  if (lower === "pending" || lower === "scheduled") return "secondary"
  return "outline"
}

export function EventsCalendarView({
  events = [],
  isLoading = false,
  onSelectDateToAdd,
  onEventDecision,
}) {
  const { role, roleConfig } = useRole()
  const canApproveEvents = role !== "Bank User"

  const [month, setMonth] = React.useState(() => new Date())
  const [selectedRange, setSelectedRange] = React.useState(undefined)
  const [selectedEventId, setSelectedEventId] = React.useState(null)
  const [decidedByMap, setDecidedByMap] = React.useState({})

  const isDraggingRef = React.useRef(false)
  const dragStartDateRef = React.useRef(null)
  const dragEndDateRef = React.useRef(null)

  const eventsByDate = React.useMemo(
    () => buildEventsByDateMap(events),
    [events]
  )

  const selectedEvent = React.useMemo(
    () => events.find((e) => e.id === selectedEventId) || null,
    [events, selectedEventId]
  )

  const openModalForDateRange = React.useCallback(
    (fromDate, toDate) => {
      if (!fromDate) return
      const resolvedTo = toDate || fromDate
      const [start, end] =
        fromDate <= resolvedTo ? [fromDate, resolvedTo] : [resolvedTo, fromDate]
      const startIso = toLocalDateKey(start)
      const endIso = toLocalDateKey(end)

      onSelectDateToAdd?.(startIso, endIso)
      setSelectedRange(undefined)
    },
    [onSelectDateToAdd]
  )

  // Complete drag-to-select on mouseup anywhere in the window
  React.useEffect(() => {
    const handleWindowMouseUp = () => {
      if (!isDraggingRef.current) return
      isDraggingRef.current = false
      const start = dragStartDateRef.current
      const end = dragEndDateRef.current || start
      dragStartDateRef.current = null
      dragEndDateRef.current = null
      if (start) {
        openModalForDateRange(start, end)
      }
    }

    window.addEventListener("mouseup", handleWindowMouseUp)
    return () => window.removeEventListener("mouseup", handleWindowMouseUp)
  }, [openModalForDateRange])

  const handleCalendarSelect = React.useCallback(
    (range) => {
      if (isDraggingRef.current) return
      setSelectedRange(range)
      if (range?.from && range?.to) {
        openModalForDateRange(range.from, range.to)
      }
    },
    [openModalForDateRange]
  )

  const handleDecisionClick = (event, nextStatus) => {
    setDecidedByMap((prev) => ({
      ...prev,
      [event.id]: roleConfig.label,
    }))
    onEventDecision?.(event, nextStatus)
  }

  const CustomDayButton = React.useCallback(
    function EventDayButton({ day, className, children }) {
      const dateKey = toLocalDateKey(day.date)
      const dayEvents = eventsByDate.get(dateKey) || []
      const hasEvents = dayEvents.length > 0
      const hasHighImpact = dayEvents.some((e) => e.impact === "High")

      return (
        <div
          role="button"
          tabIndex={0}
          onMouseDown={(e) => {
            if (e.button !== 0) return
            e.preventDefault()
            isDraggingRef.current = true
            dragStartDateRef.current = day.date
            dragEndDateRef.current = day.date
            setSelectedRange({ from: day.date, to: day.date })
          }}
          onMouseEnter={() => {
            if (!isDraggingRef.current || !dragStartDateRef.current) return
            dragEndDateRef.current = day.date
            const start = dragStartDateRef.current
            const [from, to] =
              start <= day.date ? [start, day.date] : [day.date, start]
            setSelectedRange({ from, to })
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault()
              openModalForDateRange(day.date, day.date)
            }
          }}
          className={cn(
            className,
            "relative flex min-h-14 w-full cursor-pointer flex-col items-center justify-start gap-1 rounded-md px-1 py-1.5 transition-colors outline-none select-none focus-visible:ring-2 focus-visible:ring-ring",
            hasHighImpact &&
              "bg-destructive/12 text-foreground ring-1 ring-destructive/25 hover:bg-destructive/20",
            !hasHighImpact && "hover:bg-accent"
          )}
        >
          <span className="text-xs leading-none font-medium">{children}</span>

          {hasEvents && (
            <div className="flex w-full flex-col items-center gap-0.5">
              {/* Clickable colored event dots (pulsing & muted if pending) */}
              <div className="flex flex-wrap items-center justify-center gap-1">
                {dayEvents.map((evt, idx) => {
                  const isPending =
                    String(evt.status || "").toLowerCase() === "pending"
                  const dotColor =
                    CATEGORY_DOT_COLORS[evt.category] || "bg-info"

                  return (
                    <button
                      key={`${evt.id || evt.title}-${idx}`}
                      type="button"
                      title={`${evt.title}${
                        evt.startTime
                          ? ` (${evt.startTime}${evt.endTime ? `–${evt.endTime}` : ""})`
                          : ""
                      } · ${evt.category} · ${evt.status}`}
                      aria-label={`Inspect event ${evt.title}`}
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation()
                        setSelectedEventId(evt.id)
                      }}
                      className={cn(
                        "size-2.5 cursor-pointer rounded-full transition-transform hover:scale-125 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                        dotColor,
                        isPending &&
                          "animate-pulse opacity-65 ring-1 ring-foreground/40"
                      )}
                    />
                  )
                })}
              </div>

              {/* Compact clickable event label for quick visual scanning */}
              <button
                type="button"
                title={
                  dayEvents[0].startTime
                    ? `${dayEvents[0].title} (${dayEvents[0].startTime}${dayEvents[0].endTime ? `–${dayEvents[0].endTime}` : ""})`
                    : dayEvents[0].title
                }
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation()
                  setSelectedEventId(dayEvents[0].id)
                }}
                className={cn(
                  "hidden max-w-full cursor-pointer truncate rounded px-1 py-0.5 text-[10px] leading-none font-medium text-foreground/85 hover:bg-background/80 sm:block",
                  String(dayEvents[0].status || "").toLowerCase() ===
                    "pending" && "opacity-75"
                )}
              >
                {dayEvents[0].title}
              </button>
            </div>
          )}
        </div>
      )
    },
    [eventsByDate, openModalForDateRange]
  )

  const selectedStatusLower = String(selectedEvent?.status || "").toLowerCase()
  const isSelectedPending = selectedStatusLower === "pending"
  const isSelectedDecided =
    selectedStatusLower === "approved" || selectedStatusLower === "rejected"
  const approverLabel =
    (selectedEvent && decidedByMap[selectedEvent.id]) || "Central Admin"

  return (
    <>
      <Card>
        <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>Events &amp; Risk Periods Calendar</CardTitle>
            <CardDescription>
              Click or drag across dates to schedule a new event. Click any event dot or label to review and approve.
            </CardDescription>
          </div>

          <Badge variant="outline" className="w-fit text-xs">
            {events.length} {events.length === 1 ? "Event" : "Events"} Mapped
          </Badge>
        </CardHeader>

        <CardContent className="space-y-4">
          {isLoading ? (
            <Skeleton className="h-[380px] w-full rounded-lg" />
          ) : (
            <Calendar
              mode="range"
              selected={selectedRange}
              onSelect={handleCalendarSelect}
              month={month}
              onMonthChange={setMonth}
              className="w-full rounded-lg border p-4"
              components={{
                DayButton: CustomDayButton,
              }}
            />
          )}

          {/* Calendar Legend */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3 text-xs text-muted-foreground">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-full bg-info" />
                Commercial
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-full bg-destructive" />
                Holiday
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-full bg-success" />
                Sports
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-full bg-warning" />
                Maintenance
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2 animate-pulse rounded-full bg-info opacity-65 ring-1 ring-foreground/40" />
                Pending Review
              </span>
            </div>

            <span className="inline-flex items-center gap-1.5 text-destructive">
              <span className="size-3 rounded-xs bg-destructive/15 ring-1 ring-destructive/35" />
              High-Impact Risk Period
            </span>
          </div>
        </CardContent>
      </Card>

      {/* Event Details & Approval Modal */}
      <Dialog
        open={Boolean(selectedEvent)}
        onOpenChange={(open) => {
          if (!open) setSelectedEventId(null)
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
                  {selectedEvent.impact === "High" && (
                    <Badge
                      variant="outline"
                      className="gap-1 border-destructive/30 bg-destructive/10 text-[11px] text-destructive"
                    >
                      <AlertTriangle className="size-3" />
                      Risk Period
                    </Badge>
                  )}
                </div>
                <DialogTitle className="pt-1 text-lg">
                  {selectedEvent.title}
                </DialogTitle>
                <DialogDescription>
                  Event ID:{" "}
                  <span className="font-mono text-xs">
                    {selectedEvent.id || "—"}
                  </span>
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-3 rounded-lg border bg-muted/30 p-3.5 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-xs text-muted-foreground">
                    <Tag className="size-3.5" />
                    Category
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                    <span
                      className={cn(
                        "size-2 rounded-full",
                        CATEGORY_DOT_COLORS[selectedEvent.category] ||
                          "bg-info"
                      )}
                    />
                    {selectedEvent.category}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-xs text-muted-foreground">
                    <CalendarDays className="size-3.5" />
                    Date &amp; Time
                  </span>
                  <span className="text-right text-xs font-medium">
                    {formatReadableDateRange(
                      selectedEvent.startDate,
                      selectedEvent.endDate,
                      selectedEvent.startTime,
                      selectedEvent.endTime
                    )}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-xs text-muted-foreground">
                    <Gauge className="size-3.5" />
                    Impact Level
                  </span>
                  <Badge variant={getImpactVariant(selectedEvent.impact)}>
                    {selectedEvent.impact}
                  </Badge>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-xs text-muted-foreground">
                    <Clock className="size-3.5" />
                    Status
                  </span>
                  <Badge variant={getStatusVariant(selectedEvent.status)}>
                    {selectedEvent.status}
                  </Badge>
                </div>
              </div>

              <EventImpactReplay key={`replay-${selectedEvent.id}`} event={selectedEvent} />

              <EventAuditTrail key={selectedEvent.id} eventId={selectedEvent.id} />

              <DialogFooter className="mt-2 flex-col gap-2 sm:flex-row sm:justify-between">
                {isSelectedPending && canApproveEvents ? (
                  <>
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      className="gap-1.5"
                      onClick={() =>
                        handleDecisionClick(selectedEvent, "Rejected")
                      }
                    >
                      <XCircle className="size-4" />
                      Reject Event
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      className="gap-1.5 bg-success text-white hover:bg-success"
                      onClick={() =>
                        handleDecisionClick(selectedEvent, "Approved")
                      }
                    >
                      <CheckCircle2 className="size-4" />
                      Approve Event
                    </Button>
                  </>
                ) : isSelectedDecided ? (
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="text-xs text-muted-foreground">
                      {selectedEvent.status} by{" "}
                      <strong className="text-foreground">
                        {approverLabel}
                      </strong>
                    </span>
                    <Button type="button" size="sm" variant="outline" disabled>
                      {selectedEvent.status}
                    </Button>
                  </div>
                ) : (
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="text-xs text-muted-foreground">
                      Awaiting admin review
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        const dateToAdd = selectedEvent.startDate
                        setSelectedEventId(null)
                        if (dateToAdd) onSelectDateToAdd?.(dateToAdd)
                      }}
                      className="gap-1.5"
                    >
                      <Plus className="size-3.5" />
                      Add Event on Date
                    </Button>
                  </div>
                )}
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
