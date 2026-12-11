"use client"

import * as React from "react"
import Link from "next/link"
import { useForm, Controller, useWatch } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { z } from "zod"
import {
  Plus,
  CalendarDays,
  Sparkles,
  ShoppingBag,
  Trophy,
  Search,
  TrendingUp,
  ClipboardCheck,
  Loader2,
  CheckCircle2,
  XCircle,
} from "lucide-react"
import { toast } from "sonner"
import { useRole } from "@/components/providers/role-provider"
import { normalizeEvent, normalizeEventsList } from "@/lib/api-mappers"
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
import { Skeleton } from "@/components/ui/skeleton"

const CATEGORIES = ["Holiday", "Commercial", "Sports"]
const IMPACT_LEVELS = ["High", "Medium", "Low"]

const declareEventSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(5, "Title must be at least 5 characters."),
    startDate: z.string().min(1, "Start Date is required."),
    endDate: z.string().optional().default(""),
    category: z.enum(["Holiday", "Commercial", "Sports"], {
      error: "Please select a category.",
    }),
    impact: z.enum(["High", "Medium", "Low"]),
  })
  .refine(
    (data) =>
      !data.startDate || !data.endDate || data.endDate >= data.startDate,
    {
      message: "End Date must be on or after Start Date.",
      path: ["endDate"],
    }
  )

const DEFAULT_FORM_VALUES = {
  title: "",
  startDate: "",
  endDate: "",
  category: "Holiday",
  impact: "High",
}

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
  const parts = String(dateStr).split("-").map(Number)
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null
  return new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]))
}

function formatDateRange(startDate, endDate) {
  if (!startDate) return "—"
  const start = parseUtcDate(startDate)
  if (!start) return startDate
  if (!endDate || startDate === endDate) {
    return fullDateFmt.format(start)
  }
  const end = parseUtcDate(endDate)
  if (!end) return fullDateFmt.format(start)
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

export function EventsView() {
  const { role, roleConfig } = useRole()

  const [events, setEvents] = React.useState([])
  const [isLoading, setIsLoading] = React.useState(true)
  const [error, setError] = React.useState(null)
  const [isSubmitting, setIsSubmitting] = React.useState(false)

  const isCentralAdmin = role === "Central Admin"
  const canDeclareEvent = !isCentralAdmin
  const canApproveEvents = role !== "Bank User"
  const tableColSpan = canApproveEvents ? 6 : 5
  const [categoryFilter, setCategoryFilter] = React.useState("All")
  const [searchQuery, setSearchQuery] = React.useState("")
  const [dialogOpen, setDialogOpen] = React.useState(false)
  const [reloadKey, setReloadKey] = React.useState(0)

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
  }, [reloadKey])

  const handleRetry = () => {
    setIsLoading(true)
    setError(null)
    setReloadKey((prev) => prev + 1)
  }

  const {
    register,
    control,
    handleSubmit,
    setValue,
    getValues,
    reset,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(declareEventSchema),
    defaultValues: DEFAULT_FORM_VALUES,
  })

  const watchedStartDate = useWatch({ control, name: "startDate" })

  const handleOpenChange = (open) => {
    setDialogOpen(open)
    if (!open) {
      reset(DEFAULT_FORM_VALUES)
    }
  }

  const onSubmit = async (values) => {
    const resolvedEndDate = values.endDate || values.startDate
    setIsSubmitting(true)

    try {
      const res = await fetch("/api/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: values.title.trim(),
          start_time: values.startDate,
          end_time: resolvedEndDate,
          category: values.category,
          impact: values.impact,
        }),
      })

      const payload = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(payload?.error || `Failed to declare event (${res.status})`)
      }

      const createdRaw = Array.isArray(payload) ? payload[0] : payload
      const createdEvent = normalizeEvent(createdRaw)
      if (createdEvent) {
        setEvents((prev) => [createdEvent, ...prev])
      }

      if (categoryFilter !== "All" && categoryFilter !== values.category) {
        setCategoryFilter("All")
      }
      setSearchQuery("")
      reset(DEFAULT_FORM_VALUES)
      setDialogOpen(false)

      toast.success("Event Declared Successfully", {
        description: `"${values.title.trim()}" has been added to the events list.`,
      })

      setReloadKey((prev) => prev + 1)
    } catch (err) {
      toast.error("Unable to declare event", {
        description: err?.message || "Please try again.",
      })
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleEventDecision = (event, nextStatus) => {
    setEvents((prev) =>
      prev.map((item) =>
        item.id === event.id ? { ...item, status: nextStatus } : item
      )
    )
    if (nextStatus === "Approved") {
      toast.success(`Approved "${event.title}"`, {
        description: `Approved by ${roleConfig.label}`,
      })
    } else {
      toast.info(`Rejected "${event.title}"`, {
        description: `Rejected by ${roleConfig.label}`,
      })
    }
  }

  const startDateRegister = register("startDate")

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
      const matchesSearch =
        !searchQuery.trim() ||
        event.title.toLowerCase().includes(searchQuery.trim().toLowerCase()) ||
        event.id.toLowerCase().includes(searchQuery.trim().toLowerCase())
      return matchesCategory && matchesSearch
    })
  }, [roleScopedEvents, categoryFilter, searchQuery])

  const categoryCounts = React.useMemo(() => {
    return CATEGORIES.reduce((acc, cat) => {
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
                  {isLoading ? (
                    <Skeleton className="mt-1 h-4 w-36" />
                  ) : (
                    `Showing ${filteredEvents.length} of ${roleScopedEvents.length} events (${isCentralAdmin ? "All Banks" : roleConfig.institution})`
                  )}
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
                  {cat !== "All" && !isLoading && (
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
                    <TableHead className={canApproveEvents ? "text-right" : "pr-4 text-right"}>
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
                        <TableCell className={canApproveEvents ? "text-right" : "pr-4 text-right"}>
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
                      <TableCell colSpan={tableColSpan} className="h-28 text-center">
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
                        CATEGORY_META[event.category] || CATEGORY_META.Holiday
                      const CategoryIcon = meta.icon
                      const isPending = event.status === "Pending"

                      return (
                        <TableRow key={event.id}>
                          <TableCell className="pl-4 font-medium">
                            <div className="flex flex-col">
                              <span>{event.title}</span>
                              {event.id && (
                                <span className="font-mono text-[11px] font-normal text-muted-foreground">
                                  {event.id}
                                </span>
                              )}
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

                          <TableCell className={canApproveEvents ? "text-right" : "pr-4 text-right"}>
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
                <TrendingUp className="size-4 text-orange-500" />
                Forecast Integration
              </CardTitle>
              <CardDescription>
                Declared events are stored in the backend and factored into volume forecasts.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-xs leading-relaxed text-muted-foreground">
                {canDeclareEvent
                  ? "Declare upcoming holidays, commercial promotions, or major sports events to update the volume schedule."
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
                Submit a new calendar event to the backend for forecast integration.
              </DialogDescription>
            </DialogHeader>

            <form
              onSubmit={handleSubmit(onSubmit)}
              noValidate
              className="flex flex-col gap-4"
            >
              <div className="grid gap-1.5">
                <Label htmlFor="event-title">Title</Label>
                <Input
                  id="event-title"
                  placeholder="e.g., New Year Retail Surge"
                  aria-invalid={!!errors.title}
                  {...register("title")}
                />
                {errors.title && (
                  <p className="text-xs font-medium text-red-600 dark:text-red-400">
                    {errors.title.message}
                  </p>
                )}
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="grid gap-1.5">
                  <Label htmlFor="event-start-date">Start Date</Label>
                  <Input
                    id="event-start-date"
                    type="date"
                    aria-invalid={!!errors.startDate}
                    {...startDateRegister}
                    onChange={(e) => {
                      startDateRegister.onChange(e)
                      const nextStart = e.target.value
                      const currentEnd = getValues("endDate")
                      if (nextStart && (!currentEnd || currentEnd < nextStart)) {
                        setValue("endDate", nextStart, { shouldValidate: true })
                      }
                    }}
                  />
                  {errors.startDate && (
                    <p className="text-xs font-medium text-red-600 dark:text-red-400">
                      {errors.startDate.message}
                    </p>
                  )}
                </div>

                <div className="grid gap-1.5">
                  <Label htmlFor="event-end-date">End Date</Label>
                  <Input
                    id="event-end-date"
                    type="date"
                    min={watchedStartDate || undefined}
                    aria-invalid={!!errors.endDate}
                    {...register("endDate")}
                  />
                  {errors.endDate && (
                    <p className="text-xs font-medium text-red-600 dark:text-red-400">
                      {errors.endDate.message}
                    </p>
                  )}
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="grid gap-1.5">
                  <Label htmlFor="event-category">Category</Label>
                  <Controller
                    control={control}
                    name="category"
                    render={({ field }) => (
                      <Select
                        value={field.value}
                        onValueChange={(nextCategory) => {
                          field.onChange(nextCategory)
                          const meta = CATEGORY_META[nextCategory]
                          if (meta) {
                            setValue("impact", meta.defaultImpact)
                          }
                        }}
                      >
                        <SelectTrigger
                          id="event-category"
                          className="w-full"
                          aria-invalid={!!errors.category}
                        >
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
                    )}
                  />
                  {errors.category && (
                    <p className="text-xs font-medium text-red-600 dark:text-red-400">
                      {errors.category.message}
                    </p>
                  )}
                </div>

                <div className="grid gap-1.5">
                  <Label htmlFor="event-impact">Expected Impact</Label>
                  <Controller
                    control={control}
                    name="impact"
                    render={({ field }) => (
                      <Select
                        value={field.value}
                        onValueChange={field.onChange}
                      >
                        <SelectTrigger id="event-impact" className="w-full">
                          <SelectValue placeholder="Select impact" />
                        </SelectTrigger>
                        <SelectContent>
                          {IMPACT_LEVELS.map((level) => (
                            <SelectItem key={level} value={level}>
                              {level}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                  {errors.impact && (
                    <p className="text-xs font-medium text-red-600 dark:text-red-400">
                      {errors.impact.message}
                    </p>
                  )}
                </div>
              </div>

              <DialogFooter className="mt-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={isSubmitting}
                  onClick={() => handleOpenChange(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={isSubmitting}>
                  {isSubmitting && (
                    <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                  )}
                  Add Event
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}
