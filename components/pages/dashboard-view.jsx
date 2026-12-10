"use client"

import Link from "next/link"
import {
  TrendingUp,
  Activity,
  Building2,
  BellRing,
  ArrowUpRight,
  CalendarClock,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react"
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

const ROLE_METRICS = {
  "Central Admin": [
    {
      label: "Projected Network Volume",
      value: "$4.82B",
      change: "+6.4% vs 7-day avg",
      icon: TrendingUp,
    },
    {
      label: "Forecast Model Accuracy",
      value: "98.4%",
      change: "MAPE 1.6% across 24 banks",
      icon: Activity,
    },
    {
      label: "Connected Institutions",
      value: "24",
      change: "All clearing feeds healthy",
      icon: Building2,
    },
    {
      label: "Active Volume Alerts",
      value: "3",
      change: "1 critical, 2 warnings",
      icon: BellRing,
    },
  ],
  "Bank Admin": [
    {
      label: "Projected Bank Volume",
      value: "$412.6M",
      change: "+4.1% vs 7-day avg",
      icon: TrendingUp,
    },
    {
      label: "Forecast Model Accuracy",
      value: "97.9%",
      change: "Atlas Commercial Bank",
      icon: Activity,
    },
    {
      label: "Active Clearing Channels",
      value: "6",
      change: "RTGS, ACH, Instant & Cards",
      icon: Building2,
    },
    {
      label: "Bank Alerts Requiring Review",
      value: "2",
      change: "1 threshold, 1 variance",
      icon: BellRing,
    },
  ],
  "Bank User": [
    {
      label: "Today's Projected Volume",
      value: "$412.6M",
      change: "Peak expected at 14:30",
      icon: TrendingUp,
    },
    {
      label: "Intraday Confidence Band",
      value: "±1.9%",
      change: "95% prediction interval",
      icon: Activity,
    },
    {
      label: "Upcoming Scheduled Events",
      value: "4",
      change: "Next: Payroll Cycle Peak",
      icon: CalendarClock,
    },
    {
      label: "Assigned Alerts",
      value: "1",
      change: "Pending acknowledgement",
      icon: BellRing,
    },
  ],
}

const FORECAST_WINDOWS = [
  {
    window: "08:00 – 11:00",
    channel: "RTGS Settlement",
    projected: "$1.18B",
    variance: "+2.3%",
    status: "Normal",
  },
  {
    window: "11:00 – 14:00",
    channel: "Instant Payments",
    projected: "$1.64B",
    variance: "+11.8%",
    status: "Elevated",
  },
  {
    window: "14:00 – 17:00",
    channel: "ACH Batch Clearing",
    projected: "$1.42B",
    variance: "+4.9%",
    status: "Normal",
  },
  {
    window: "17:00 – 20:00",
    channel: "Card Network Settlement",
    projected: "$580M",
    variance: "-1.2%",
    status: "Low Risk",
  },
]

export function DashboardView() {
  const { role, roleConfig } = useRole()
  const metrics = ROLE_METRICS[role] || ROLE_METRICS["Central Admin"]

  return (
    <div className="flex flex-col gap-6">
      {/* Header Banner */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-2xl font-semibold tracking-tight">
              Volume Forecast Overview
            </h2>
            <Badge variant="secondary">{roleConfig.label}</Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {roleConfig.institution} — {roleConfig.description}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Link href="/events">
            <Button variant="outline" size="sm" className="gap-1.5">
              <CalendarClock className="size-3.5" />
              View Events
            </Button>
          </Link>
          <Link href="/alerts">
            <Button size="sm" className="gap-1.5">
              <BellRing className="size-3.5" />
              Review Alerts
            </Button>
          </Link>
        </div>
      </div>

      {/* KPI Grid */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {metrics.map((metric) => {
          const Icon = metric.icon
          return (
            <Card key={metric.label}>
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardDescription className="text-xs font-medium">
                  {metric.label}
                </CardDescription>
                <div className="flex size-8 items-center justify-center rounded-md bg-muted text-muted-foreground">
                  <Icon className="size-4" />
                </div>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold tracking-tight">
                  {metric.value}
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {metric.change}
                </p>
              </CardContent>
            </Card>
          )
        })}
      </div>

      {/* Secondary Grid */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Intraday Forecast Windows</CardTitle>
            <CardDescription>
              Dummy clearing volume forecast breakdown for today&apos;s settlement windows.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="divide-y rounded-lg border">
              {FORECAST_WINDOWS.map((row) => (
                <div
                  key={row.window}
                  className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <p className="font-medium text-sm">{row.channel}</p>
                    <p className="text-xs text-muted-foreground">
                      Window: {row.window}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="text-right">
                      <p className="text-sm font-semibold">{row.projected}</p>
                      <p className="text-xs text-muted-foreground">
                        {row.variance}
                      </p>
                    </div>
                    <Badge
                      variant={
                        row.status === "Elevated" ? "destructive" : "secondary"
                      }
                    >
                      {row.status}
                    </Badge>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ShieldCheck className="size-4 text-primary" />
              Active Role Scope
            </CardTitle>
            <CardDescription>
              Use the Topbar Role Switcher to preview permissions.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="rounded-lg border bg-muted/40 p-3">
              <p className="text-xs font-medium text-muted-foreground">
                Current Persona
              </p>
              <p className="mt-0.5 text-sm font-semibold">{roleConfig.label}</p>
              <p className="text-xs text-muted-foreground">
                Scope: {roleConfig.scope}
              </p>
            </div>

            <ul className="space-y-2 text-xs text-muted-foreground">
              {roleConfig.permissions.map((perm) => (
                <li key={perm} className="flex items-start gap-2">
                  <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-primary" />
                  <span>{perm}</span>
                </li>
              ))}
            </ul>

            <Link href="/settings" className="mt-auto">
              <Button variant="outline" size="sm" className="w-full gap-1.5">
                <SlidersHorizontal className="size-3.5" />
                Open Role Settings
                <ArrowUpRight className="ml-auto size-3.5" />
              </Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
