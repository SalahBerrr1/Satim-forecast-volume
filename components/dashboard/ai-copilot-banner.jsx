"use client"

import * as React from "react"
import { Sparkles, CheckCircle2 } from "lucide-react"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"

const numberFormatter = new Intl.NumberFormat("en-US")

function resolveInstantAction(peakVolume) {
  if (peakVolume > 2000) {
    return {
      action: "Provision 2 Additional Servers",
      badgeLabel: "⚠️ Action Required: Provision 2 Additional Servers",
      isWarning: true,
    }
  }
  if (peakVolume < 1000) {
    return {
      action: "Scale Down 1 Server",
      badgeLabel: "✅ Action Required: Scale Down 1 Server",
      isWarning: false,
    }
  }
  return {
    action: "Stable: No infrastructure changes required",
    badgeLabel: "✅ Stable: No infrastructure changes required.",
    isWarning: false,
  }
}

function buildFallbackExplanation({ action, peakVolume, averageVolume, eventName }) {
  const peakStr = numberFormatter.format(peakVolume)
  const avgStr = numberFormatter.format(averageVolume)
  const driver = eventName || "normal seasonality"
  return `Predicted peak volume is ${peakStr} tx/hour compared to a historical average of ${avgStr} tx/hour, primarily driven by ${driver}. Recommended action: ${action}.`
}

export function AiCopilotBanner({
  peakVolume = 0,
  averageVolume = 0,
  eventName = "Normal Seasonality",
}) {
  const [explanation, setExplanation] = React.useState(null)
  const [isLoading, setIsLoading] = React.useState(true)
  const [isApplied, setIsApplied] = React.useState(false)

  const { action, badgeLabel, isWarning } = React.useMemo(
    () => resolveInstantAction(peakVolume),
    [peakVolume]
  )

  React.useEffect(() => {
    const controller = new AbortController()
    let isActive = true

    async function fetchExplanation() {
      try {
        const res = await fetch("/api/recommendation", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            action,
            peakVolume,
            averageVolume,
            eventName,
          }),
        })

        const payload = await res.json().catch(() => ({}))
        if (!res.ok || !payload?.explanation) {
          throw new Error(payload?.error || "Failed to fetch recommendation")
        }

        if (isActive) {
          setExplanation(payload.explanation)
        }
      } catch (err) {
        if (err?.name === "AbortError") return
        if (isActive) {
          setExplanation(
            buildFallbackExplanation({
              action,
              peakVolume,
              averageVolume,
              eventName,
            })
          )
        }
      } finally {
        if (isActive && !controller.signal.aborted) {
          setIsLoading(false)
        }
      }
    }

    fetchExplanation()

    return () => {
      isActive = false
      controller.abort()
    }
  }, [action, peakVolume, averageVolume, eventName])

  const handleApply = () => {
    setIsApplied(true)
    toast.success("Infrastructure scaling approved by operations")
  }

  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-xl border bg-gradient-to-r from-blue-500/10 via-indigo-500/10 to-orange-500/10 p-4 shadow-sm backdrop-blur-md transition-all animate-in fade-in duration-300",
        isWarning
          ? "border-orange-500/35 dark:border-orange-400/35"
          : "border-emerald-500/35 dark:border-emerald-400/35"
      )}
    >
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-blue-600 to-indigo-600 text-white shadow-xs">
            <Sparkles className="size-4" />
          </div>

          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                AI Copilot Recommendation
              </span>
              <Badge
                variant="outline"
                className={cn(
                  "px-2.5 py-0.5 text-xs font-bold",
                  isWarning
                    ? "border-orange-500/40 bg-orange-500/15 text-orange-800 dark:text-orange-200"
                    : "border-emerald-500/40 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200"
                )}
              >
                {badgeLabel}
              </Badge>
            </div>

            {isLoading ? (
              <div className="space-y-1.5 pt-0.5">
                <Skeleton className="h-3.5 w-full max-w-xl" />
                <Skeleton className="h-3.5 w-3/4 max-w-md" />
              </div>
            ) : (
              <p className="max-w-3xl text-xs leading-relaxed text-muted-foreground">
                {explanation}
              </p>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2 pl-12 lg:pl-0">
          <Button
            type="button"
            size="sm"
            variant={isApplied ? "outline" : "default"}
            disabled={isApplied}
            onClick={handleApply}
            className="gap-1.5"
          >
            {isApplied ? (
              <>
                <CheckCircle2 className="size-3.5 text-emerald-600" />
                Applied
              </>
            ) : (
              "Acknowledge & Apply"
            )}
          </Button>
        </div>
      </div>
    </div>
  )
}
