"use client"

import * as React from "react"
import Link from "next/link"
import {
  CheckCircle2,
  XCircle,
  Clock,
  Building2,
  CalendarDays,
  ShieldAlert,
  TrendingUp,
} from "lucide-react"
import { toast } from "sonner"
import { useRole } from "@/components/providers/role-provider"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"

const INITIAL_APPROVALS = [
  {
    id: "APR-301",
    title: "Flash Cashback Weekend Promo",
    category: "Commercial",
    submittedBy: "Atlas Commercial Bank",
    dateRange: "Dec 18 – Dec 20, 2026",
    estimatedLift: "+24% Volume",
    submittedAt: "25 mins ago",
    status: "Pending",
    notes:
      "Card acquiring and instant transfers expected to surge across retail merchant partners.",
  },
  {
    id: "APR-302",
    title: "National Cup Final Fan Zone",
    category: "Sports",
    submittedBy: "Meridian Retail Bank",
    dateRange: "Dec 22, 2026",
    estimatedLift: "+16% Volume",
    submittedAt: "1 hour ago",
    status: "Pending",
    notes:
      "Elevated evening POS and mobile wallet settlement load around stadium districts.",
  },
  {
    id: "APR-298",
    title: "Year-End National Holiday",
    category: "Holiday",
    submittedBy: "Atlas Commercial Bank",
    dateRange: "Dec 25 – Dec 26, 2026",
    estimatedLift: "+28% Volume",
    submittedAt: "Yesterday",
    status: "Approved",
    notes:
      "Pre-holiday ATM withdrawals and retail card clearing surge incorporated into forecast.",
  },
]

const ALLOWED_APPROVAL_ROLES = ["Central Admin", "Bank Admin"]

export function ApprovalsView() {
  const { role, roleConfig, hasRole } = useRole()
  const [requests, setRequests] = React.useState(INITIAL_APPROVALS)

  const canAccess = hasRole(ALLOWED_APPROVAL_ROLES)

  const handleDecision = (id, title, nextStatus) => {
    setRequests((prev) =>
      prev.map((item) =>
        item.id === id ? { ...item, status: nextStatus } : item
      )
    )
    if (nextStatus === "Approved") {
      toast.success(`Approved "${title}"`, {
        description: `Approved by ${roleConfig.label}`,
      })
    } else {
      toast.info(`Rejected "${title}"`, {
        description: `Rejected by ${roleConfig.label}`,
      })
    }
  }

  if (!canAccess) {
    return (
      <Card className="mx-auto max-w-lg border-dashed">
        <CardHeader>
          <div className="flex items-center gap-2.5">
            <div className="flex size-9 items-center justify-center rounded-lg bg-destructive/10 text-destructive">
              <ShieldAlert className="size-4.5" />
            </div>
            <div>
              <CardTitle>Approvals Access Restricted</CardTitle>
              <CardDescription>
                Current role: <strong>{role}</strong>
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground">
          The Approvals queue is only available to{" "}
          <strong>Bank Admin</strong> and <strong>Central Admin</strong> roles.
          Use the Role Switcher in the Topbar to switch roles.
        </CardContent>
        <CardFooter>
          <Link href="/">
            <Button variant="outline" size="sm">
              Return to Dashboard
            </Button>
          </Link>
        </CardFooter>
      </Card>
    )
  }

  const pendingCount = requests.filter((r) => r.status === "Pending").length

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-2xl font-semibold tracking-tight">Approvals</h2>
            <Badge variant={pendingCount > 0 ? "default" : "secondary"}>
              {pendingCount} Pending
            </Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Review event declarations submitted for volume forecast integration
            ({roleConfig.label} — {roleConfig.scope}).
          </p>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {requests.map((req) => {
          const isPending = req.status === "Pending"
          return (
            <Card key={req.id}>
              <CardHeader className="pb-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs text-muted-foreground">
                        {req.id}
                      </span>
                      <Badge variant="outline">{req.category}</Badge>
                      <Badge
                        variant={
                          req.status === "Approved"
                            ? "secondary"
                            : req.status === "Rejected"
                              ? "destructive"
                              : "default"
                        }
                      >
                        {req.status}
                      </Badge>
                    </div>
                    <CardTitle className="text-base">{req.title}</CardTitle>
                  </div>
                  <Badge variant="outline" className="shrink-0 gap-1">
                    <TrendingUp className="size-3" />
                    {req.estimatedLift}
                  </Badge>
                </div>
                <CardDescription>{req.notes}</CardDescription>
              </CardHeader>

              <CardContent className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <Building2 className="size-3.5" />
                  {req.submittedBy}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <CalendarDays className="size-3.5" />
                  {req.dateRange}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="size-3.5" />
                  {req.submittedAt}
                </span>
              </CardContent>

              <CardFooter className="mt-auto justify-end gap-2">
                {isPending ? (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      className="gap-1.5"
                      onClick={() =>
                        handleDecision(req.id, req.title, "Rejected")
                      }
                    >
                      <XCircle className="size-3.5" />
                      Reject
                    </Button>
                    <Button
                      size="sm"
                      className="gap-1.5"
                      onClick={() =>
                        handleDecision(req.id, req.title, "Approved")
                      }
                    >
                      <CheckCircle2 className="size-3.5" />
                      Approve
                    </Button>
                  </>
                ) : (
                  <span className="text-xs text-muted-foreground">
                    Decision recorded: <strong>{req.status}</strong>
                  </span>
                )}
              </CardFooter>
            </Card>
          )
        })}
      </div>
    </div>
  )
}
