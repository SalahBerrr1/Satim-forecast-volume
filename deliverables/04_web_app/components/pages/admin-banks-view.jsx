"use client"

import * as React from "react"
import Link from "next/link"
import {
  Building2,
  Plus,
  MoreHorizontal,
  PauseCircle,
  CheckCircle2,
  Trash2,
  ShieldAlert,
  Search,
  Loader2,
} from "lucide-react"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { useRole } from "@/components/providers/role-provider"
import { TRUST_BADGE_STYLE } from "@/components/dashboard/trust-score-card"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"

function normalizeBank(row) {
  if (!row || typeof row !== "object") return null
  const rawStatus = String(row.status || "Active").toLowerCase()
  const status = rawStatus === "suspended" ? "Suspended" : "Active"
  return {
    id: String(row.bank_id ?? row.id ?? ""),
    name: row.bank_name ? `${row.bank_name} (${row.bank_id})` : row.name || "Unnamed Bank",
    adminEmail: row.admin_email || row.adminEmail || row.email || "—",
    status,
  }
}

export function AdminBanksView() {
  const { role } = useRole()
  const isCentralAdmin = role === "Central Admin"

  const [banks, setBanks] = React.useState([])
  const [trustByBank, setTrustByBank] = React.useState({})
  const [isLoading, setIsLoading] = React.useState(true)
  const [searchQuery, setSearchQuery] = React.useState("")
  const [dialogOpen, setDialogOpen] = React.useState(false)

  // Provision New Bank form state
  const [bankName, setBankName] = React.useState("")
  const [adminEmail, setAdminEmail] = React.useState("")
  const [isSubmitting, setIsSubmitting] = React.useState(false)

  React.useEffect(() => {
    if (!isCentralAdmin) return
    let isMounted = true

    async function loadBanks() {
      try {
        const [banksRes, trustRes] = await Promise.all([
          fetch("/api/banks", { cache: "no-store" }),
          fetch("/api/trust", { cache: "no-store" }),
        ])
        const data = banksRes.ok ? await banksRes.json() : []
        const trustData = trustRes.ok ? await trustRes.json() : null
        if (!isMounted) return
        setBanks(Array.isArray(data) ? data.map(normalizeBank).filter(Boolean) : [])
        const map = {}
        for (const item of trustData?.banks || []) {
          map[item.bank_id] = item
        }
        setTrustByBank(map)
      } catch {
        if (isMounted) setBanks([])
      } finally {
        if (isMounted) setIsLoading(false)
      }
    }

    loadBanks()
    return () => {
      isMounted = false
    }
  }, [isCentralAdmin])

  const filteredBanks = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return banks
    return banks.filter(
      (b) =>
        b.name.toLowerCase().includes(q) ||
        b.adminEmail.toLowerCase().includes(q) ||
        b.status.toLowerCase().includes(q)
    )
  }, [banks, searchQuery])

  const activeCount = banks.filter((b) => b.status === "Active").length
  const suspendedCount = banks.filter((b) => b.status === "Suspended").length

  const resetForm = () => {
    setBankName("")
    setAdminEmail("")
  }

  const demoReadOnly = (action) => toast.info(`${action} is not available in the local demo`, { description: "Users and banks come from the synthetic dataset seed (deliverables/database/seed.mjs); editing them is disabled in the local demo." })
  const handleProvisionBank = (e) => {
    e.preventDefault()
    demoReadOnly("Provisioning a bank")
    setIsSubmitting(false)
    resetForm()
    setDialogOpen(false)
  }
  const handleSuspendBank = () => demoReadOnly("Suspending a bank")
  const handleReactivateBank = () => demoReadOnly("Reactivating a bank")
  const handleDeleteBank = () => demoReadOnly("Deleting a bank")

  // Strictly hidden for Bank Admin and Bank User
  if (!isCentralAdmin) {
    return (
      <Card className="mx-auto max-w-lg border-dashed">
        <CardHeader>
          <div className="flex items-center gap-2.5">
            <div className="flex size-9 items-center justify-center rounded-lg bg-destructive/10 text-destructive">
              <ShieldAlert className="size-4.5" />
            </div>
            <div>
              <CardTitle>Central Admin Access Only</CardTitle>
              <CardDescription>
                Current role: <strong>{role}</strong>
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground">
          Bank provisioning and governance is strictly restricted to{" "}
          <strong>Central Admin</strong>. Switch to Central Admin in the Topbar
          Role Switcher to manage member banks.
        </CardContent>
        <CardFooter>
          <Link href="/dashboard">
            <Button variant="outline" size="sm">
              Return to Dashboard
            </Button>
          </Link>
        </CardFooter>
      </Card>
    )
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Page Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-display text-[38px] leading-[1.05] font-normal tracking-[-0.015em] sm:text-[42px]">
              Bank Management
            </h1>
            <Badge variant="secondary">Central Admin</Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Provision, monitor, and govern participating member banks across the clearing network.
          </p>
        </div>

        <Button
          size="sm"
          className="w-fit gap-1.5"
          onClick={() => setDialogOpen(true)}
        >
          <Plus className="size-4" />
          Provision New Bank
        </Button>
      </div>

      {/* Banks Data Table Card */}
      <Card>
        <CardHeader className="gap-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle>Member Banks</CardTitle>
              <CardDescription>
                {isLoading
                  ? "Loading member banks..."
                  : `${activeCount} Active, ${suspendedCount} Suspended (${filteredBanks.length} shown)`}
              </CardDescription>
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search banks..."
                className="pl-8"
                aria-label="Search banks"
              />
            </div>
          </div>
        </CardHeader>

        <CardContent className="px-0 sm:px-4">
          <div className="rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Bank Name</TableHead>
                  <TableHead>Bank Admin Email</TableHead>
                  <TableHead>Forecast Trust (7d)</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="pr-4 text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading ? (
                  Array.from({ length: 3 }).map((_, idx) => (
                    <TableRow key={idx}>
                      <TableCell className="pl-4">
                        <Skeleton className="h-4 w-24" />
                      </TableCell>
                      <TableCell>
                        <Skeleton className="h-4 w-44" />
                      </TableCell>
                      <TableCell>
                        <Skeleton className="h-5 w-32" />
                      </TableCell>
                      <TableCell>
                        <Skeleton className="h-5 w-20 rounded-full" />
                      </TableCell>
                      <TableCell className="pr-4 text-right">
                        <Skeleton className="ml-auto h-7 w-7 rounded-md" />
                      </TableCell>
                    </TableRow>
                  ))
                ) : filteredBanks.length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={5}
                      className="h-24 text-center text-muted-foreground"
                    >
                      No banks match your search.
                    </TableCell>
                  </TableRow>
                ) : (
                  filteredBanks.map((bank) => {
                    const isSuspended = bank.status === "Suspended"
                    return (
                      <TableRow key={bank.id}>
                        <TableCell className="pl-4 font-medium">
                          <div className="flex items-center gap-2">
                            <div className="flex size-7 items-center justify-center rounded-md border bg-muted/40">
                              <Building2 className="size-3.5 text-muted-foreground" />
                            </div>
                            <span>{bank.name}</span>
                          </div>
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          {bank.adminEmail}
                        </TableCell>
                        <TableCell>
                          {(() => {
                            const t = trustByBank[bank.id]
                            if (!t) {
                              return (
                                <span className="text-xs text-muted-foreground">
                                  Unavailable
                                </span>
                              )
                            }
                            const st = TRUST_BADGE_STYLE[t.label] || TRUST_BADGE_STYLE.Fair
                            const TIcon = st.icon
                            return (
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Badge
                                  variant="outline"
                                  className={cn("gap-1 text-[10px]", st.badgeClass)}
                                >
                                  <TIcon className="size-3" />
                                  {t.label}
                                </Badge>
                                <span className="font-mono text-xs text-muted-foreground tabular-nums">
                                  {Number(t.wape_pct).toFixed(1)}% error · {Math.round(Number(t.coverage_pct))}% range
                                </span>
                              </div>
                            )
                          })()}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={isSuspended ? "destructive" : "secondary"}
                            className={
                              !isSuspended
                                ? "border-success/30 bg-success/10 text-success"
                                : undefined
                            }
                          >
                            {bank.status}
                          </Badge>
                        </TableCell>
                        <TableCell className="pr-4 text-right">
                          <DropdownMenu>
                            <DropdownMenuTrigger
                              render={
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  aria-label={`Actions for ${bank.name}`}
                                />
                              }
                            >
                              <MoreHorizontal className="size-4" />
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-44">
                              {isSuspended ? (
                                <DropdownMenuItem
                                  onClick={() => handleReactivateBank(bank)}
                                  className="cursor-pointer"
                                >
                                  <CheckCircle2 className="size-3.5 text-success" />
                                  <span>Activate Bank</span>
                                </DropdownMenuItem>
                              ) : (
                                <DropdownMenuItem
                                  onClick={() => handleSuspendBank(bank)}
                                  className="cursor-pointer"
                                >
                                  <PauseCircle className="size-3.5 text-warning" />
                                  <span>Suspend Bank</span>
                                </DropdownMenuItem>
                              )}
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                onClick={() => handleDeleteBank(bank)}
                                className="cursor-pointer text-destructive focus:text-destructive"
                              >
                                <Trash2 className="size-3.5" />
                                <span>Delete Bank</span>
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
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

      {/* Provision New Bank Dialog */}
      <Dialog
        open={dialogOpen}
        onOpenChange={(open) => {
          setDialogOpen(open)
          if (!open) resetForm()
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Provision New Bank</DialogTitle>
            <DialogDescription>
              Register a new member bank and assign its primary Bank Admin.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleProvisionBank} className="flex flex-col gap-4">
            <div className="grid gap-1.5">
              <Label htmlFor="bank-name">Bank Name</Label>
              <Input
                id="bank-name"
                placeholder="e.g., BEA"
                value={bankName}
                onChange={(e) => setBankName(e.target.value)}
                required
                disabled={isSubmitting}
              />
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="bank-admin-email">Bank Admin Email</Label>
              <Input
                id="bank-admin-email"
                type="email"
                placeholder="admin@bea.dz"
                value={adminEmail}
                onChange={(e) => setAdminEmail(e.target.value)}
                required
                disabled={isSubmitting}
              />
            </div>

            <DialogFooter className="mt-2">
              <Button
                type="button"
                variant="outline"
                disabled={isSubmitting}
                onClick={() => setDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={isSubmitting}>
                {isSubmitting && (
                  <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                )}
                Provision Bank
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
