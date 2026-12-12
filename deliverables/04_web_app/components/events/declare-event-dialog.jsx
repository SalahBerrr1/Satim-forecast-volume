"use client"

import * as React from "react"
import { useForm, Controller, useWatch } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { z } from "zod"
import { Loader2, CalendarIcon } from "lucide-react"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { normalizeEvent } from "@/lib/api-mappers"
import { useFintechStore } from "@/store/use-fintech-store"
import { useRole } from "@/components/providers/role-provider"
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
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Calendar } from "@/components/ui/calendar"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"

export const EVENT_CATEGORIES = ["Holiday", "Commercial", "Sports", "Maintenance"]
export const EVENT_IMPACT_LEVELS = ["High", "Medium", "Low"]

let fallbackSessionEventCounter = 1

const CATEGORY_DEFAULT_IMPACT = {
  Holiday: "High",
  Commercial: "High",
  Sports: "Medium",
  Maintenance: "Low",
}

const declareEventSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(3, "Title must be at least 3 characters."),
    startDate: z.string().min(1, "Start Date is required."),
    startTime: z.string().min(1, "Start Time is required.").default("09:00"),
    endDate: z.string().optional().default(""),
    endTime: z.string().min(1, "End Time is required.").default("17:00"),
    category: z.enum(["Holiday", "Commercial", "Sports", "Maintenance"], {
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
  .refine(
    (data) => {
      const resolvedEnd = data.endDate || data.startDate
      if (!data.startDate || !resolvedEnd || resolvedEnd !== data.startDate) {
        return true
      }
      if (!data.startTime || !data.endTime) return true
      return data.endTime >= data.startTime
    },
    {
      message: "End Time must be on or after Start Time.",
      path: ["endTime"],
    }
  )

const DEFAULT_FORM_VALUES = {
  title: "",
  startDate: "",
  startTime: "09:00",
  endDate: "",
  endTime: "17:00",
  category: "Holiday",
  impact: "High",
}

function toIsoDateOnly(value) {
  if (!value) return ""
  const str = String(value).trim()
  if (!str) return ""
  const parsed = new Date(str)
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().split("T")[0]
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
    return str.slice(0, 10)
  }
  return ""
}

function isoToLocalDate(isoStr) {
  if (!isoStr) return undefined
  const parts = String(isoStr).slice(0, 10).split("-").map(Number)
  if (parts.length !== 3 || parts.some(Number.isNaN)) return undefined
  return new Date(parts[0], parts[1] - 1, parts[2])
}

function localDateToIso(date) {
  if (!date) return ""
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  return `${year}-${month}-${day}`
}

const displayDateFmt = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "2-digit",
  year: "numeric",
})

function formatDisplayDate(isoStr) {
  const date = isoToLocalDate(isoStr)
  return date ? displayDateFmt.format(date) : null
}

function normalizeCategory(value) {
  if (!value || typeof value !== "string") return "Commercial"
  const match = EVENT_CATEGORIES.find(
    (cat) => cat.toLowerCase() === value.trim().toLowerCase()
  )
  return match || "Commercial"
}

function normalizeImpact(value) {
  if (!value || typeof value !== "string") return "Medium"
  const match = EVENT_IMPACT_LEVELS.find(
    (level) => level.toLowerCase() === value.trim().toLowerCase()
  )
  return match || "Medium"
}

function extractIsoTime(value, fallback) {
  if (!value) return fallback
  const match = String(value).trim().match(/[T ](\d{2}:\d{2})/)
  return match ? match[1] : fallback
}

function combineDateAndTimeIso(dateStr, timeStr) {
  const safeTime = timeStr && /^\d{2}:\d{2}$/.test(timeStr) ? timeStr : "00:00"
  return `${dateStr}T${safeTime}:00Z`
}

export function mapAiResponseToFormValues(aiData) {
  if (!aiData || typeof aiData !== "object") return DEFAULT_FORM_VALUES
  const rawStart = aiData.start_time ?? aiData.start_date ?? aiData.startDate
  const rawEnd = aiData.end_time ?? aiData.end_date ?? aiData.endDate
  const startDate = toIsoDateOnly(rawStart)
  const endDate = toIsoDateOnly(rawEnd) || startDate

  return {
    title: typeof aiData.title === "string" ? aiData.title.trim() : "",
    startDate,
    startTime: extractIsoTime(rawStart, "09:00"),
    endDate,
    endTime: extractIsoTime(rawEnd, "17:00"),
    category: normalizeCategory(aiData.category),
    impact: normalizeImpact(aiData.impact),
  }
}

export function DeclareEventDialog({
  open,
  onOpenChange,
  initialValues = null,
  onEventCreated,
  description,
}) {
  const { role, roleConfig } = useRole()
  const isCentralAdmin = role === "Central Admin"
  const triggerEventsRefresh = useFintechStore(
    (state) => state.triggerEventsRefresh
  )
  const addSessionEvent = useFintechStore((state) => state.addSessionEvent)
  const [isSubmitting, setIsSubmitting] = React.useState(false)

  const dialogTitle = isCentralAdmin
    ? "Add Global Event"
    : "Declare Local Event"
  const resolvedDescription =
    description ||
    (isCentralAdmin
      ? "Publish a global event visible on all member banks' calendars (auto-approved)."
      : "Submit a local bank event for approval and forecast integration.")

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

  // Sync form fields whenever the modal opens with pre-filled values (never auto-submits)
  React.useEffect(() => {
    if (open) {
      if (initialValues) {
        reset({
          ...DEFAULT_FORM_VALUES,
          ...initialValues,
        })
      } else {
        reset(DEFAULT_FORM_VALUES)
      }
    }
  }, [open, initialValues, reset])

  const watchedStartDate = useWatch({ control, name: "startDate" })
  const [startPickerOpen, setStartPickerOpen] = React.useState(false)
  const [endPickerOpen, setEndPickerOpen] = React.useState(false)

  const handleOpenChange = (nextOpen) => {
    onOpenChange(nextOpen)
    if (!nextOpen) {
      reset(DEFAULT_FORM_VALUES)
    }
  }

  const onSubmit = async (values) => {
    const resolvedEndDate = values.endDate || values.startDate
    setIsSubmitting(true)

    try {
      const requestBody = {
        title: values.title.trim(),
        start_time: combineDateAndTimeIso(values.startDate, values.startTime),
        end_time: combineDateAndTimeIso(resolvedEndDate, values.endTime),
        category: values.category,
        impact: values.impact,
        bank_id: isCentralAdmin
          ? null
          : roleConfig.bankId || "11111111-1111-1111-1111-111111111111",
        status: isCentralAdmin ? "approved" : "pending",
      }

      const res = await fetch("/api/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestBody),
      })

      const payload = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(
          payload?.error || `Failed to declare event (${res.status})`
        )
      }

      const createdRaw = Array.isArray(payload) ? payload[0] : payload
      const createdEvent = normalizeEvent(createdRaw)

      // Track newly created event in global state for live forecast simulation
      addSessionEvent(
        createdEvent || {
          id: `session-${fallbackSessionEventCounter++}`,
          title: values.title.trim(),
          category: values.category,
          impact: values.impact,
          startDate: values.startDate,
          endDate: resolvedEndDate,
          status: isCentralAdmin ? "Approved" : "Pending",
        }
      )

      reset(DEFAULT_FORM_VALUES)
      onOpenChange(false)

      toast.success(
        isCentralAdmin
          ? "Global Event Published"
          : "Event Declared Successfully",
        {
          description: isCentralAdmin
            ? `"${values.title.trim()}" is approved and visible across all banks.`
            : `"${values.title.trim()}" has been submitted for approval.`,
        }
      )

      triggerEventsRefresh()
      onEventCreated?.(createdEvent, values)
    } catch (err) {
      toast.error("Unable to declare event", {
        description: err?.message || "Please try again.",
      })
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{dialogTitle}</DialogTitle>
          <DialogDescription>{resolvedDescription}</DialogDescription>
        </DialogHeader>

        <form
          onSubmit={handleSubmit(onSubmit)}
          noValidate
          className="flex flex-col gap-4"
        >
          <div className="grid gap-1.5">
            <Label htmlFor="declare-event-title">Title</Label>
            <Input
              id="declare-event-title"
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

          {/* Start Date & Start Time */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="declare-event-start-date">Start Date</Label>
              <Controller
                control={control}
                name="startDate"
                render={({ field }) => {
                  const selectedDate = isoToLocalDate(field.value)
                  const label = formatDisplayDate(field.value)
                  return (
                    <Popover
                      open={startPickerOpen}
                      onOpenChange={setStartPickerOpen}
                    >
                      <PopoverTrigger
                        render={
                          <Button
                            id="declare-event-start-date"
                            type="button"
                            variant="outline"
                            aria-invalid={!!errors.startDate}
                            className={cn(
                              "w-full justify-start gap-2 text-left font-normal",
                              !label && "text-muted-foreground"
                            )}
                          />
                        }
                      >
                        <CalendarIcon className="size-4 shrink-0 text-muted-foreground" />
                        <span>{label || "Pick start date"}</span>
                      </PopoverTrigger>
                      <PopoverContent align="start" className="w-auto p-0">
                        <Calendar
                          mode="single"
                          selected={selectedDate}
                          defaultMonth={selectedDate}
                          onSelect={(date) => {
                            if (!date) return
                            const nextIso = localDateToIso(date)
                            field.onChange(nextIso)
                            const currentEnd = getValues("endDate")
                            if (!currentEnd || currentEnd < nextIso) {
                              setValue("endDate", nextIso, {
                                shouldValidate: true,
                              })
                            }
                            setStartPickerOpen(false)
                          }}
                        />
                      </PopoverContent>
                    </Popover>
                  )
                }}
              />
              {errors.startDate && (
                <p className="text-xs font-medium text-red-600 dark:text-red-400">
                  {errors.startDate.message}
                </p>
              )}
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="declare-event-start-time">Start Time</Label>
              <Input
                id="declare-event-start-time"
                type="time"
                aria-invalid={!!errors.startTime}
                {...register("startTime")}
              />
              {errors.startTime && (
                <p className="text-xs font-medium text-red-600 dark:text-red-400">
                  {errors.startTime.message}
                </p>
              )}
            </div>
          </div>

          {/* End Date & End Time */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="declare-event-end-date">End Date</Label>
              <Controller
                control={control}
                name="endDate"
                render={({ field }) => {
                  const selectedDate = isoToLocalDate(field.value)
                  const minDate = isoToLocalDate(watchedStartDate)
                  const label = formatDisplayDate(field.value)
                  return (
                    <Popover
                      open={endPickerOpen}
                      onOpenChange={setEndPickerOpen}
                    >
                      <PopoverTrigger
                        render={
                          <Button
                            id="declare-event-end-date"
                            type="button"
                            variant="outline"
                            aria-invalid={!!errors.endDate}
                            className={cn(
                              "w-full justify-start gap-2 text-left font-normal",
                              !label && "text-muted-foreground"
                            )}
                          />
                        }
                      >
                        <CalendarIcon className="size-4 shrink-0 text-muted-foreground" />
                        <span>{label || "Pick end date"}</span>
                      </PopoverTrigger>
                      <PopoverContent align="start" className="w-auto p-0">
                        <Calendar
                          mode="single"
                          selected={selectedDate}
                          defaultMonth={selectedDate || minDate}
                          disabled={minDate ? { before: minDate } : undefined}
                          onSelect={(date) => {
                            if (!date) return
                            field.onChange(localDateToIso(date))
                            setEndPickerOpen(false)
                          }}
                        />
                      </PopoverContent>
                    </Popover>
                  )
                }}
              />
              {errors.endDate && (
                <p className="text-xs font-medium text-red-600 dark:text-red-400">
                  {errors.endDate.message}
                </p>
              )}
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="declare-event-end-time">End Time</Label>
              <Input
                id="declare-event-end-time"
                type="time"
                aria-invalid={!!errors.endTime}
                {...register("endTime")}
              />
              {errors.endTime && (
                <p className="text-xs font-medium text-red-600 dark:text-red-400">
                  {errors.endTime.message}
                </p>
              )}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="declare-event-category">Category</Label>
              <Controller
                control={control}
                name="category"
                render={({ field }) => (
                  <Select
                    value={field.value}
                    onValueChange={(nextCategory) => {
                      field.onChange(nextCategory)
                      const defaultImpact =
                        CATEGORY_DEFAULT_IMPACT[nextCategory]
                      if (defaultImpact) {
                        setValue("impact", defaultImpact)
                      }
                    }}
                  >
                    <SelectTrigger
                      id="declare-event-category"
                      className="w-full"
                      aria-invalid={!!errors.category}
                    >
                      <SelectValue placeholder="Select category" />
                    </SelectTrigger>
                    <SelectContent>
                      {EVENT_CATEGORIES.map((cat) => (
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
              <Label htmlFor="declare-event-impact">Expected Impact</Label>
              <Controller
                control={control}
                name="impact"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger
                      id="declare-event-impact"
                      className="w-full"
                    >
                      <SelectValue placeholder="Select impact" />
                    </SelectTrigger>
                    <SelectContent>
                      {EVENT_IMPACT_LEVELS.map((level) => (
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
              Submit
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
