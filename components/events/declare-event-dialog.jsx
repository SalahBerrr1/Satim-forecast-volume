"use client"

import * as React from "react"
import { useForm, Controller, useWatch } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { z } from "zod"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { normalizeEvent } from "@/lib/api-mappers"
import { useFintechStore } from "@/store/use-fintech-store"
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

export const EVENT_CATEGORIES = ["Holiday", "Commercial", "Sports", "Maintenance"]
export const EVENT_IMPACT_LEVELS = ["High", "Medium", "Low"]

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
    endDate: z.string().optional().default(""),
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

const DEFAULT_FORM_VALUES = {
  title: "",
  startDate: "",
  endDate: "",
  category: "Holiday",
  impact: "High",
}

function toIsoDateOnly(value) {
  if (!value) return ""
  const str = String(value).trim()
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
    return str.slice(0, 10)
  }
  const parsed = new Date(str)
  if (Number.isNaN(parsed.getTime())) return ""
  return parsed.toISOString().slice(0, 10)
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

export function mapAiResponseToFormValues(aiData) {
  if (!aiData || typeof aiData !== "object") return DEFAULT_FORM_VALUES
  const startDate = toIsoDateOnly(aiData.start_date ?? aiData.startDate)
  const endDate =
    toIsoDateOnly(aiData.end_date ?? aiData.endDate) || startDate

  return {
    title: typeof aiData.title === "string" ? aiData.title.trim() : "",
    startDate,
    endDate,
    category: normalizeCategory(aiData.category),
    impact: normalizeImpact(aiData.impact),
  }
}

export function DeclareEventDialog({
  open,
  onOpenChange,
  initialValues = null,
  onEventCreated,
  description = "Submit a new calendar event to the backend for forecast integration.",
}) {
  const triggerEventsRefresh = useFintechStore(
    (state) => state.triggerEventsRefresh
  )
  const [isSubmitting, setIsSubmitting] = React.useState(false)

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
  const startDateRegister = register("startDate")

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
        throw new Error(
          payload?.error || `Failed to declare event (${res.status})`
        )
      }

      const createdRaw = Array.isArray(payload) ? payload[0] : payload
      const createdEvent = normalizeEvent(createdRaw)

      reset(DEFAULT_FORM_VALUES)
      onOpenChange(false)

      toast.success("Event Declared Successfully", {
        description: `"${values.title.trim()}" has been added to the events list.`,
      })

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
          <DialogTitle>Declare New Event</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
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

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="declare-event-start-date">Start Date</Label>
              <Input
                id="declare-event-start-date"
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
              <Label htmlFor="declare-event-end-date">End Date</Label>
              <Input
                id="declare-event-end-date"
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
