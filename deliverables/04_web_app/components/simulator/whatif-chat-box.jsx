"use client"

import * as React from "react"
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import {
  Check,
  Loader2,
  MessageSquarePlus,
  Pencil,
  Play,
  Sparkles,
} from "lucide-react"
import { toast } from "sonner"
import { useRole } from "@/components/providers/role-provider"
import {
  EVENT_CATEGORIES,
  EVENT_CHANNELS,
} from "@/components/events/declare-event-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

const nf = new Intl.NumberFormat("en-US")

const hourFmt = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "Africa/Algiers",
})

const shortHourFmt = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  hour: "2-digit",
  hour12: false,
  timeZone: "Africa/Algiers",
})

function formatShort(iso) {
  if (!iso) return "—"
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? String(iso) : hourFmt.format(d)
}

function WhatIfTooltip({ active, payload }) {
  if (!active || !payload || payload.length === 0) return null
  const pt = payload[0]?.payload
  if (!pt) return null
  return (
    <div className="min-w-[180px] rounded-lg border bg-popover p-2.5 text-xs text-popover-foreground shadow-md">
      <p className="mb-1 border-b pb-1 font-medium text-foreground">
        {formatShort(pt.time)}
      </p>
      <div className="space-y-1 tabular-nums">
        <div className="flex items-center justify-between gap-3">
          <span className="text-muted-foreground">Baseline</span>
          <span className="font-mono">{nf.format(Math.round(pt.p50_current))} tx</span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-primary">With scenario</span>
          <span className="font-mono font-semibold">{nf.format(Math.round(pt.p50_with_event))} tx</span>
        </div>
      </div>
    </div>
  )
}

export function WhatIfChatBox() {
  const { role, roleConfig } = useRole()
  const isCentral = role === "Central Admin"

  const [question, setQuestion] = React.useState("")
  const [parsing, setParsing] = React.useState(false)
  const [parseError, setParseError] = React.useState(null)
  const [scenario, setScenario] = React.useState(null)
  const [editing, setEditing] = React.useState(false)

  const [running, setRunning] = React.useState(false)
  const [runError, setRunError] = React.useState(null)
  const [outcome, setOutcome] = React.useState(null)

  const handleParse = async (e) => {
    e.preventDefault()
    if (!question.trim() || parsing) return
    setParsing(true)
    setParseError(null)
    setOutcome(null)
    setRunError(null)
    try {
      const res = await fetch("/api/whatif-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: question.trim(),
          bank_id: roleConfig.bankId || undefined,
        }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(body?.error || `Could not parse scenario (${res.status})`)
      }
      setScenario(body.scenario)
      setEditing(false)
    } catch (err) {
      setParseError(err?.message || "Unable to parse question. You can use the manual simulator below.")
    } finally {
      setParsing(false)
    }
  }

  const handleRunScenario = async () => {
    if (!scenario || running) return
    setRunning(true)
    setRunError(null)
    try {
      const [whatifRes, banksRes] = await Promise.all([
        fetch("/api/whatif", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            bank_id: scenario.bank_id,
            channels: scenario.channels,
            start_datetime: scenario.start,
            end_datetime: scenario.end,
            event_type: scenario.event_type,
            impact: scenario.impact_level,
          }),
        }),
        fetch("/api/banks", { cache: "no-store" }),
      ])
      const body = await whatifRes.json().catch(() => ({}))
      if (!whatifRes.ok) {
        throw new Error(body?.error || `Scenario failed (${whatifRes.status})`)
      }
      const banksList = banksRes.ok ? await banksRes.json().catch(() => []) : []
      const bankRow = Array.isArray(banksList)
        ? banksList.find((b) => b.bank_id === scenario.bank_id)
        : null
      const capacity = Number(bankRow?.capacity_tx_per_hour) || null

      // Combine hourly curves across selected channels
      const hourMap = new Map()
      let totalBase = 0
      let totalScen = 0
      for (const ch of body.channels || []) {
        totalBase += Number(ch.p50_sum_current || 0)
        totalScen += Number(ch.p50_sum_with_event || 0)
        for (const h of ch.hours || []) {
          const prev = hourMap.get(h.time) || {
            time: h.time,
            p50_current: 0,
            p50_with_event: 0,
          }
          prev.p50_current += Number(h.p50_current || 0)
          prev.p50_with_event += Number(h.p50_with_event || 0)
          hourMap.set(h.time, prev)
        }
      }
      const hours = Array.from(hourMap.values()).sort((a, b) =>
        a.time.localeCompare(b.time)
      )
      const diff = totalScen - totalBase
      const peakPt = hours.reduce(
        (mx, cur) => (cur.p50_with_event > (mx?.p50_with_event ?? -1) ? cur : mx),
        null
      )
      const days = Math.max(1, Math.round(hours.length / 24))
      const capPct =
        capacity && peakPt
          ? Math.round((peakPt.p50_with_event / capacity) * 100)
          : null

      setOutcome({
        hours,
        diff,
        days,
        peakPt,
        capPct,
      })
      toast.success("What-if scenario computed")
    } catch (err) {
      setRunError(err?.message || "Failed to run scenario.")
    } finally {
      setRunning(false)
    }
  }

  const toggleChannel = (ch) => {
    if (!scenario) return
    const exists = scenario.channels.includes(ch)
    if (exists && scenario.channels.length === 1) return
    setScenario({
      ...scenario,
      channels: exists
        ? scenario.channels.filter((c) => c !== ch)
        : [...scenario.channels, ch],
    })
  }

  return (
    <Card className="ui-lift">
      <CardHeader className="pb-3">
        <div className="flex items-center gap-2.5">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
            <MessageSquarePlus className="size-4" />
          </div>
          <div>
            <CardTitle className="font-display text-xl font-normal tracking-tight">
              Ask a what-if question
            </CardTitle>
            <CardDescription className="text-xs">
              Describe a hypothetical event in plain words; review the extracted parameters before running the model.
            </CardDescription>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <form onSubmit={handleParse} className="flex flex-col gap-2 sm:flex-row">
          <Input
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder={
              isCentral
                ? 'e.g., "What if BNK_02 runs a high-impact promotion on ECOMMERCE from 2026-11-03 to 2026-11-05?"'
                : `e.g., "What if ${roleConfig.bankId || "our bank"} runs a high-impact merchant promotion on MOBILE from 2026-11-03 to 2026-11-05?"`
            }
            aria-label="Ask a what-if question"
            disabled={parsing}
            className="flex-1"
          />
          <Button type="submit" size="sm" disabled={parsing || question.trim().length < 4} className="gap-1.5">
            {parsing ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
            Parse scenario
          </Button>
        </form>

        {parseError && (
          <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
            {parseError}
          </p>
        )}

        {scenario && (
          <div className="space-y-3 rounded-xl border bg-muted/25 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="outline" className="font-mono text-xs">
                  {scenario.bank_id}
                </Badge>
                {scenario.channels.map((ch) => (
                  <Badge key={ch} variant="secondary" className="font-mono text-xs">
                    {ch}
                  </Badge>
                ))}
                <Badge variant="outline" className="text-xs">
                  {scenario.event_type}
                </Badge>
                <Badge variant="outline" className="text-xs capitalize">
                  {scenario.impact_level} impact
                </Badge>
                <Badge variant="outline" className="font-mono text-xs tabular-nums">
                  {formatShort(scenario.start)} → {formatShort(scenario.end)}
                </Badge>
              </div>

              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => setEditing((v) => !v)}
                  className="gap-1"
                >
                  {editing ? <Check className="size-3" /> : <Pencil className="size-3" />}
                  {editing ? "Done" : "Edit"}
                </Button>
                <Button
                  type="button"
                  size="xs"
                  disabled={running}
                  onClick={handleRunScenario}
                  className="gap-1"
                >
                  {running ? <Loader2 className="size-3 animate-spin" /> : <Play className="size-3" />}
                  Run scenario
                </Button>
              </div>
            </div>

            {editing && (
              <div className="grid grid-cols-1 gap-3 border-t pt-3 sm:grid-cols-2 lg:grid-cols-4">
                {isCentral && (
                  <div className="space-y-1">
                    <Label className="text-xs">Bank</Label>
                    <Select
                      value={scenario.bank_id}
                      onValueChange={(v) => setScenario({ ...scenario, bank_id: v })}
                    >
                      <SelectTrigger className="h-8 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {["BNK_01", "BNK_02", "BNK_03", "BNK_04", "BNK_05"].map((b) => (
                          <SelectItem key={b} value={b}>{b}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}

                <div className="space-y-1">
                  <Label className="text-xs">Event type</Label>
                  <Select
                    value={scenario.event_type}
                    onValueChange={(v) => setScenario({ ...scenario, event_type: v })}
                  >
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {EVENT_CATEGORIES.map((c) => (
                        <SelectItem key={c} value={c}>{c}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1">
                  <Label className="text-xs">Impact</Label>
                  <Select
                    value={scenario.impact_level}
                    onValueChange={(v) => setScenario({ ...scenario, impact_level: v })}
                  >
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="low">low</SelectItem>
                      <SelectItem value="medium">medium</SelectItem>
                      <SelectItem value="high">high</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1">
                  <Label className="text-xs">Channels</Label>
                  <div className="flex flex-wrap gap-1">
                    {EVENT_CHANNELS.map((ch) => (
                      <Button
                        key={ch}
                        type="button"
                        size="xs"
                        variant={scenario.channels.includes(ch) ? "default" : "outline"}
                        onClick={() => toggleChannel(ch)}
                        className="h-7 px-2 font-mono text-[10px]"
                      >
                        {ch}
                      </Button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {runError && (
              <p className="text-xs text-destructive">{runError}</p>
            )}

            {outcome && (
              <div className="space-y-3 border-t pt-3">
                <p className="text-sm font-medium text-foreground tabular-nums">
                  {outcome.diff >= 0 ? "+" : ""}
                  {nf.format(Math.round(outcome.diff))} transactions over {outcome.days} day(s)
                  {outcome.peakPt
                    ? `, peak ${formatShort(outcome.peakPt.time)} (${nf.format(Math.round(outcome.peakPt.p50_with_event))} tx/h` +
                      (outcome.capPct != null ? `, ${outcome.capPct}% of bank capacity)` : ")")
                    : ""}
                </p>

                <div className="h-[210px] w-full min-w-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={outcome.hours} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--chart-grid)" />
                      <XAxis
                        dataKey="time"
                        tickFormatter={(iso) => {
                          const d = new Date(iso)
                          return Number.isNaN(d.getTime()) ? iso : shortHourFmt.format(d)
                        }}
                        minTickGap={28}
                        tickLine={false}
                        axisLine={false}
                        fontSize={11}
                        className="fill-muted-foreground"
                      />
                      <YAxis
                        tickFormatter={(v) => (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(v))}
                        tickLine={false}
                        axisLine={false}
                        width={46}
                        fontSize={11}
                        className="fill-muted-foreground"
                      />
                      <Tooltip content={<WhatIfTooltip />} />
                      <Line
                        type="monotone"
                        dataKey="p50_current"
                        name="Baseline"
                        stroke="var(--chart-5)"
                        strokeWidth={2}
                        strokeDasharray="4 4"
                        dot={false}
                        isAnimationActive={false}
                      />
                      <Line
                        type="monotone"
                        dataKey="p50_with_event"
                        name="With scenario"
                        stroke="var(--chart-2)"
                        strokeWidth={2.5}
                        dot={false}
                        isAnimationActive={false}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
