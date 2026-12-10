"use client"

import * as React from "react"
import Link from "next/link"
import {
  Plus,
  CalendarDays,
  Sparkles,
  ShoppingBag,
  Trophy,
  Search,
  TrendingUp,
  ClipboardCheck,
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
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
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

const CATEGORIES = ["Holiday", "Commercial", "Sports"]

const CATEGORY_META = {
  Holiday: {
    icon: Sparkles,
    badgeClass:
      "bg-purple-500/10 text-purple-700 border-purple-500/20 dark:text-purple-300",
    defaultImpact: "High",
    defaultLift: "+26%",
  },
  Commercial: {
    icon: ShoppingBag,
    badgeClass:
      "bg-blue-500/10 text-blue-700 border-blue-500/20 dark:text-blue-300",
    defaultImpact: "High",
    defaultLift: "+21%",
  },
  Sports: {
    icon: Trophy,
    badgeClass:
      "bg-emerald-500/10 text-emerald-700 border-emerald-500/20 dark:text-emerald-300",
    defaultImpact: "Medium",
    defaultLift: "+14%",
  },
}

const INITIAL_EVENTS = [
  {
    id: "EVT-104",
    title: "Year-End National Holiday",
    category: "Holiday",
    startDate: "2026-12-25",
    endDate: "2026-12-26",
    status: "Scheduled",
    impact: "High",
    expectedLift: "+28%",
  },
  {
    id: "EVT-105",
    title: "Winter Retail Mega Sale",
    category: "Commercial",
    startDate: "2026-12-18",
    endDate: "2026-12-21",
    status: "Scheduled",
    impact: "High",
    expectedLift: "+24%",
  },
  {
    id: "EVT-106",
    title: "Continental Cup Final",
    category: "Sports",
    startDate: "2026-12-14",
    endDate: "2026-12-14",
    status: "Scheduled",
    impact: "Medium",
    expectedLift: "+15%",
  },
  {
    id: "EVT-107",
    title: "Mid-Month Payroll & E-Commerce Peak",
    category: "Commercial",
    startDate: "2026-12-10",
    endDate: "2026-12-12",
    status: "Active",
    impact: "High",
    expectedLift: "+19%",
  },
  {
    id: "EVT-108",
    title: "Regional Marathon Weekend",
    category: "Sports",
    startDate: "2026-12-05",
    endDate: "2026-12-06",
    status: "Completed",
    impact: "Low",
    expectedLift: "+8%",
  },
]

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
  const [year, month, day] = dateStr.split("-").map(Number)
  return new Date(Date.UTC(year, month - 1, day))
}

function formatDateRange(startDate, endDate) {
  if (!startDate) return "—"
  const start = parseUtcDate(startDate)
  if (!endDate || startDate === endDate) {
    return fullDateFmt.format(start)
  }
  const end = parseUtcDate(endDate)
  if (start.getUTCFullYear() === end.getUTCFullYear()) {
    return `${shortDateFmt.format(start)} – ${fullDateFmt.format(end)}`
  }
  return `${fullDateFmt.format(start)} – ${fullDateFmt.format(end)}`
}

function getStatusVariant(status) {
  if (status === "Active") return "default"
  if (status === "Scheduled" || status === "Declared") return "secondary"
  return "outline"
}

function getImpactVariant(impact) {
  if (impact === "High") return "destructive"
  if (impact === "Medium") return "secondary"
  return "outline"
}

export function EventsView() {
  const { role, roleConfig } = useRole()
  const canDeclareEvent = role !== "Central Admin"
  const [events, setEvents] = React.useState(INITIAL_EVENTS)
  const [categoryFilter, setCategoryFilter] = React.useState("All")
  const [searchQuery, setSearchQuery] = React.useState("")
  const [dialogOpen, setDialogOpen] = React.useState(false)

  // Modal form state
  const [title, setTitle] = React.useState("")
  const [startDate, setStartDate] = React.useState("")
  const [endDate, setEndDate] = React.useState("")
  const [category, setCategory] = React.useState("Holiday")
  const [formError, setFormError] = React.useState("")

  const resetForm = () => {
    setTitle("")
    setStartDate("")
    setEndDate("")
    setCategory("Holiday")
    setFormError("")
  }

  const handleOpenChange = (open) => {
    setDialogOpen(open)
    if (!open) {
      resetForm()
    }
  }

  const handleSubmit = (e) => {
    e.preventDefault()

    const trimmedTitle = title.trim()
    if (!trimmedTitle) {
      setFormError("Please enter an event title.")
      return
    }
    if (!startDate || !endDate) {
      setFormError("Please select both a start date and an end date.")
      return
    }
    if (endDate < startDate) {
      setFormError("End date must be on or after the start date.")
      return
    }
    if (!category) {
      setFormError("Please select a category.")
      return
    }

    const meta = CATEGORY_META[category] || CATEGORY_META.Holiday
    const nextNumber = 104 + events.length + 1
    const newEvent = {
      id: `EVT-${nextNumber}`,
      title: trimmedTitle,
      category,
      startDate,
      endDate,
      status: "Scheduled",
      impact: meta.defaultImpact,
      expectedLift: meta.defaultLift,
    }

    setEvents((prev) => [newEvent, ...prev])
    if (categoryFilter !== "All" && categoryFilter !== category) {
      setCategoryFilter("All")
    }
    setSearchQuery("")
    resetForm()
    setDialogOpen(false)

    toast.success(`Declared "${newEvent.title}"`, {
      description: `${newEvent.category} • ${formatDateRange(startDate, endDate)}`,
    })
  }

  const filteredEvents = React.useMemo(() => {
    return events.filter((event) => {
      const matchesCategory =
        categoryFilter === "All" || event.category === categoryFilter
      const matchesSearch =
        !searchQuery.trim() ||
        event.title.toLowerCase().includes(searchQuery.trim().toLowerCase()) ||
        event.id.toLowerCase().includes(searchQuery.trim().toLowerCase())
      return matchesCategory && matchesSearch
    })
  }, [events, categoryFilter, searchQuery])

  const categoryCounts = React.useMemo(() => {
    return CATEGORIES.reduce((acc, cat) => {
      acc[cat] = events.filter((e) => e.category === cat).length
      return acc
    }, {})
  }, [events])

  return (
    <div className="flex flex-col gap-6">
      {/* Page Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-2xl font-semibold tracking-tight">Events</h2>
            <Badge variant="secondary">{roleConfig.scope}</Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Track and declare calendar events that drive transaction volume anomalies.
          </p>
        </div>

        {canDeclareEvent && (
          <Button
            size="sm"
            className="w-fit gap-1.5"
            onClick={() => setDialogOpen(true)}
          >
            <Plus className="size-4" />
            Declare New Event
          </Button>
        )}
      </div>

      {/* Main Split Grid: Table on the Left, Summary on the Right */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left: Events Data Table */}
        <Card className="lg:col-span-8 xl:col-span-9">
          <CardHeader className="gap-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle>Declared Events</CardTitle>
                <CardDescription>
                  Showing {filteredEvents.length} of {events.length} events
                </CardDescription>
              </div>

              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search events..."
                  className="pl-8"
                  aria-label="Search events"
                />
              </div>
            </div>

            {/* Category filter chips */}
            <div className="flex flex-wrap items-center gap-1.5">
              {["All", ...CATEGORIES].map((cat) => (
                <Button
                  key={cat}
                  type="button"
                  size="xs"
                  variant={categoryFilter === cat ? "default" : "outline"}
                  onClick={() => setCategoryFilter(cat)}
                >
                  {cat}
                  {cat !== "All" && (
                    <span className="ml-1 opacity-75">
                      ({categoryCounts[cat] || 0})
                    </span>
                  )}
                </Button>
              ))}
            </div>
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
                    <TableHead className="pr-4 text-right">Impact</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredEvents.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={5}
                        className="h-24 text-center text-muted-foreground"
                      >
                        No events match your current filter.
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredEvents.map((event) => {
                      const meta =
                        CATEGORY_META[event.category] || CATEGORY_META.Holiday
                      const CategoryIcon = meta.icon

                      return (
                        <TableRow key={event.id}>
                          <TableCell className="pl-4 font-medium">
                            <div className="flex flex-col">
                              <span>{event.title}</span>
                              <span className="font-mono text-[11px] font-normal text-muted-foreground">
                                {event.id}
                              </span>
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
                            {formatDateRange(event.startDate, event.endDate)}
                          </TableCell>

                          <TableCell>
                            <Badge variant={getStatusVariant(event.status)}>
                              {event.status}
                            </Badge>
                          </TableCell>

                          <TableCell className="pr-4 text-right">
                            <div className="inline-flex items-center justify-end gap-2">
                              <span className="font-mono text-xs text-muted-foreground">
                                {event.expectedLift}
                              </span>
                              <Badge variant={getImpactVariant(event.impact)}>
                                {event.impact}
                              </Badge>
                            </div>
                          </TableCell>
                        </TableRow>
                      )
                    })
                  )}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>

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
              {CATEGORIES.map((cat) => {
                const meta = CATEGORY_META[cat]
                const Icon = meta.icon
                return (
                  <div
                    key={cat}
                    className="flex items-center justify-between rounded-lg border bg-muted/30 px-3 py-2.5"
                  >
                    <div className="flex items-center gap-2.5">
                      <div className="flex size-7 items-center justify-center rounded-md bg-background border">
                        <Icon className="size-3.5 text-muted-foreground" />
                      </div>
                      <span className="text-sm font-medium">{cat}</span>
                    </div>
                    <Badge variant="secondary">{categoryCounts[cat] || 0}</Badge>
                  </div>
                )
              })}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <TrendingUp className="size-4 text-orange-500" />
                Forecast Integration
              </CardTitle>
              <CardDescription>
                Declared events adjust expected transaction volume and uncertainty bounds.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-xs text-muted-foreground leading-relaxed">
                {canDeclareEvent
                  ? "Add upcoming holidays, commercial promotions, or major sports finals so the forecasting model accounts for traffic surges."
                  : "As Central Admin, you oversee declared events across all member banks and review submissions in the Approvals queue."}
              </p>
              {canDeclareEvent ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full gap-1.5"
                  onClick={() => setDialogOpen(true)}
                >
                  <Plus className="size-4" />
                  Declare New Event
                </Button>
              ) : (
                <Link href="/approvals" className="block">
                  <Button
                    variant="outline"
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

      {/* Declare New Event Dialog (Modal) — hidden for Central Admin */}
      {canDeclareEvent && (
        <Dialog open={dialogOpen} onOpenChange={handleOpenChange}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Declare New Event</DialogTitle>
            <DialogDescription>
              Add a new calendar event to include in your local forecast schedule.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            <div className="grid gap-2">
              <Label htmlFor="event-title">Title</Label>
              <Input
                id="event-title"
                placeholder="e.g., New Year Retail Surge"
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value)
                  if (formError) setFormError("")
                }}
                required
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-2">
                <Label htmlFor="event-start-date">Start Date</Label>
                <Input
                  id="event-start-date"
                  type="date"
                  value={startDate}
                  onChange={(e) => {
                    const nextStart = e.target.value
                    setStartDate(nextStart)
                    if (!endDate || endDate < nextStart) {
                      setEndDate(nextStart)
                    }
                    if (formError) setFormError("")
                  }}
                  required
                />
              </div>

              <div className="grid gap-2">
                <Label htmlFor="event-end-date">End Date</Label>
                <Input
                  id="event-end-date"
                  type="date"
                  value={endDate}
                  min={startDate || undefined}
                  onChange={(e) => {
                    setEndDate(e.target.value)
                    if (formError) setFormError("")
                  }}
                  required
                />
              </div>
            </div>

            <div className="grid gap-2">
              <Label htmlFor="event-category">Category</Label>
              <Select value={category} onValueChange={setCategory}>
                <SelectTrigger id="event-category" className="w-full">
                  <SelectValue placeholder="Select category" />
                </SelectTrigger>
                <SelectContent>
                  {CATEGORIES.map((cat) => (
                    <SelectItem key={cat} value={cat}>
                      {cat}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {formError && (
              <p className="text-xs font-medium text-destructive">
                {formError}
              </p>
            )}

            <DialogFooter className="mt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => handleOpenChange(false)}
              >
                Cancel
              </Button>
              <Button type="submit">Add Event</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      )}
    </div>
  )
}
