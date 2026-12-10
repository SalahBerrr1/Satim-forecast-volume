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
import { useFintechStore } from "@/store/use-fintech-store"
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
const IMPACT_LEVELS = ["High", "Medium", "Low"]

const CATEGORY_META = {
  Holiday: {
    icon: Sparkles,
    badgeClass:
      "bg-purple-500/10 text-purple-700 border-purple-500/20 dark:text-purple-300",
    defaultImpact: "High",
  },
  Commercial: {
    icon: ShoppingBag,
    badgeClass:
      "bg-blue-500/10 text-blue-700 border-blue-500/20 dark:text-blue-300",
    defaultImpact: "High",
  },
  Sports: {
    icon: Trophy,
    badgeClass:
      "bg-emerald-500/10 text-emerald-700 border-emerald-500/20 dark:text-emerald-300",
    defaultImpact: "Medium",
  },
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
  const events = useFintechStore((state) => state.events)
  const declareEvent = useFintechStore((state) => state.declareEvent)

  const canDeclareEvent = role !== "Central Admin"
  const [categoryFilter, setCategoryFilter] = React.useState("All")
  const [searchQuery, setSearchQuery] = React.useState("")
  const [dialogOpen, setDialogOpen] = React.useState(false)

  // Modal form state
  const [title, setTitle] = React.useState("")
  const [startDate, setStartDate] = React.useState("")
  const [endDate, setEndDate] = React.useState("")
  const [category, setCategory] = React.useState("Holiday")
  const [impact, setImpact] = React.useState("High")
  const [formError, setFormError] = React.useState("")

  const resetForm = () => {
    setTitle("")
    setStartDate("")
    setEndDate("")
    setCategory("Holiday")
    setImpact("High")
    setFormError("")
  }

  const handleOpenChange = (open) => {
    setDialogOpen(open)
    if (!open) {
      resetForm()
    }
  }

  const handleCategoryChange = (nextCategory) => {
    setCategory(nextCategory)
    const meta = CATEGORY_META[nextCategory]
    if (meta) {
      setImpact(meta.defaultImpact)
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

    const { event, recalculated } = declareEvent({
      title: trimmedTitle,
      category,
      startDate,
      endDate,
      impact,
      institution: roleConfig.institution,
    })

    if (categoryFilter !== "All" && categoryFilter !== category) {
      setCategoryFilter("All")
    }
    setSearchQuery("")
    resetForm()
    setDialogOpen(false)

    toast.success(`Declared "${event.title}"`, {
      description: recalculated
        ? "Forecast recalculated (+20%) and a new High-severity alert was created."
        : "Added to schedule and a new volume alert was created.",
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
                      <div className="flex size-7 items-center justify-center rounded-md border bg-background">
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
                High-impact events automatically recalculate forecast volume (+20%) and trigger alerts.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-xs leading-relaxed text-muted-foreground">
                {canDeclareEvent
                  ? "Declare upcoming holidays, commercial promotions, or major sports events to update the Dashboard forecast curve and alert feed."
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
                Add an event to global state. High-impact events recalculate the
                forecast (+20%) and push a new alert.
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

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="grid gap-2">
                  <Label htmlFor="event-category">Category</Label>
                  <Select value={category} onValueChange={handleCategoryChange}>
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

                <div className="grid gap-2">
                  <Label htmlFor="event-impact">Expected Impact</Label>
                  <Select value={impact} onValueChange={setImpact}>
                    <SelectTrigger id="event-impact" className="w-full">
                      <SelectValue placeholder="Select impact" />
                    </SelectTrigger>
                    <SelectContent>
                      {IMPACT_LEVELS.map((level) => (
                        <SelectItem key={level} value={level}>
                          {level}
                          {level === "High" ? " (+20% forecast)" : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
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
