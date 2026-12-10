"use client"

import * as React from "react"
import {
  CalendarClock,
  TrendingUp,
  Clock,
  Globe,
  Building2,
  Plus,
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
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"

const DUMMY_EVENTS = [
  {
    id: "EVT-104",
    title: "Monthly Public Payroll Cycle",
    category: "Scheduled",
    impact: "High Impact",
    expectedLift: "+28% Volume",
    date: "Dec 25, 2026 • 06:00 – 16:00",
    scope: "Global Network",
    description:
      "Recurring salary disbursement batch across central and commercial retail rails.",
  },
  {
    id: "EVT-105",
    title: "Quarter-End Liquidity Cutoff",
    category: "Scheduled",
    impact: "High Impact",
    expectedLift: "+19% Volume",
    date: "Dec 31, 2026 • 13:00 – 18:00",
    scope: "Global Network",
    description:
      "Elevated interbank RTGS and treasury rebalancing activity prior to close.",
  },
  {
    id: "EVT-106",
    title: "Instant Rails Maintenance Window",
    category: "Operational",
    impact: "Medium Impact",
    expectedLift: "-12% Instant / +8% ACH",
    date: "Dec 18, 2026 • 01:00 – 03:30",
    scope: "Atlas Commercial Bank",
    description:
      "Planned clearing gateway upgrade with temporary failover to deferred net settlement.",
  },
  {
    id: "EVT-107",
    title: "Regional Retail Holiday Spike",
    category: "Macro",
    impact: "Medium Impact",
    expectedLift: "+15% Card Volume",
    date: "Dec 20, 2026 • All Day",
    scope: "Global Network",
    description:
      "Seasonal card acquiring and POS settlement volume surge across partner banks.",
  },
]

export function EventsView() {
  const { role, roleConfig } = useRole()
  const canCreateEvents = role === "Central Admin" || role === "Bank Admin"

  const renderList = (events) => (
    <div className="grid gap-4 md:grid-cols-2">
      {events.map((event) => (
        <Card key={event.id}>
          <CardHeader className="pb-3">
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs text-muted-foreground">
                    {event.id}
                  </span>
                  <Badge
                    variant={
                      event.impact === "High Impact"
                        ? "destructive"
                        : "secondary"
                    }
                  >
                    {event.impact}
                  </Badge>
                </div>
                <CardTitle className="text-base">{event.title}</CardTitle>
              </div>
              <Badge variant="outline" className="gap-1 shrink-0">
                <TrendingUp className="size-3" />
                {event.expectedLift}
              </Badge>
            </div>
            <CardDescription>{event.description}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <Clock className="size-3.5" />
              {event.date}
            </span>
            <span className="inline-flex items-center gap-1.5">
              {event.scope === "Global Network" ? (
                <Globe className="size-3.5" />
              ) : (
                <Building2 className="size-3.5" />
              )}
              {event.scope}
            </span>
          </CardContent>
        </Card>
      ))}
    </div>
  )

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-2xl font-semibold tracking-tight">Events</h2>
            <Badge variant="secondary">{roleConfig.scope}</Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Calendar of settlement windows, holidays, and liquidity events impacting volume forecasts.
          </p>
        </div>

        <Button
          size="sm"
          className="gap-1.5 w-fit"
          disabled={!canCreateEvents}
          onClick={() =>
            toast.info("Event scheduling dialog is a placeholder in this dummy page.")
          }
        >
          <Plus className="size-4" />
          Schedule Event
        </Button>
      </div>

      {!canCreateEvents && (
        <div className="flex items-center gap-2 rounded-lg border bg-muted/50 px-3.5 py-2.5 text-xs text-muted-foreground">
          <CalendarClock className="size-4 shrink-0" />
          <span>
            Viewing in read-only mode as <strong>{role}</strong>. Switch to{" "}
            <strong>Central Admin</strong> or <strong>Bank Admin</strong> in the Topbar to schedule events.
          </span>
        </div>
      )}

      <Tabs defaultValue="all" className="gap-4">
        <TabsList>
          <TabsTrigger value="all">All Events ({DUMMY_EVENTS.length})</TabsTrigger>
          <TabsTrigger value="high">
            High Impact (
            {DUMMY_EVENTS.filter((e) => e.impact === "High Impact").length})
          </TabsTrigger>
          <TabsTrigger value="scheduled">
            Scheduled (
            {DUMMY_EVENTS.filter((e) => e.category === "Scheduled").length})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="all">{renderList(DUMMY_EVENTS)}</TabsContent>
        <TabsContent value="high">
          {renderList(DUMMY_EVENTS.filter((e) => e.impact === "High Impact"))}
        </TabsContent>
        <TabsContent value="scheduled">
          {renderList(DUMMY_EVENTS.filter((e) => e.category === "Scheduled"))}
        </TabsContent>
      </Tabs>
    </div>
  )
}
