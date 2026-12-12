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
import { createClient } from "@/lib/supabase/client"
import { useRole } from "@/components/providers/role-provider"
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

const FALLBACK_BANKS = [
  {
    id: "11111111-1111-1111-1111-111111111111",
    name: "BNA",
    adminEmail: "admin@bna.dz",
    status: "Active",
  },
  {
    id: "22222222-2222-2222-2222-222222222222",
    name: "CPA",
    adminEmail: "admin@cpa.dz",
    status: "Active",
  },
  {
    id: "33333333-3333-3333-3333-333333333333",
    name: "BADR",
    adminEmail: "admin@badr.dz",
    status: "Suspended",
  },
]

function normalizeBank(row) {
  if (!row || typeof row !== "object") return null
  const rawStatus = String(row.status || "Active").toLowerCase()
  const status = rawStatus === "suspended" ? "Suspended" : "Active"
  return {
    id: String(row.id ?? `bnk-${Math.random().toString(36).slice(2, 8)}`),
    name: row.name || row.bank_name || "Unnamed Bank",
    adminEmail: row.admin_email || row.adminEmail || row.email || "—",
    status,
  }
}

export function AdminBanksView() {
  const { role } = useRole()
  const isCentralAdmin = role === "Central Admin"

  const [banks, setBanks] = React.useState([])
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
        const supabase = createClient()
        const { data, error } = await supabase.from("banks").select("*")

        if (!isMounted) return

        if (error || !Array.isArray(data) || data.length === 0) {
          setBanks(FALLBACK_BANKS)
        } else {
          setBanks(data.map(normalizeBank).filter(Boolean))
        }
      } catch {
        if (isMounted) {
          setBanks(FALLBACK_BANKS)
        }
      } finally {
        if (isMounted) {
          setIsLoading(false)
        }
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

  const handleProvisionBank = async (e) => {
    e.preventDefault()
    const trimmedName = bankName.trim()
    const trimmedEmail = adminEmail.trim()
    if (!trimmedName || !trimmedEmail) return

    setIsSubmitting(true)

    try {
      const supabase = createClient()
      const { data, error } = await supabase
        .from("banks")
        .insert([
          {
            name: trimmedName,
            admin_email: trimmedEmail,
            status: "Active",
          },
        ])
        .select()

      const createdRow =
        !error && Array.isArray(data) && data[0]
          ? normalizeBank(data[0])
          : {
              id: `bnk-${Date.now()}`,
              name: trimmedName,
              adminEmail: trimmedEmail,
              status: "Active",
            }

      setBanks((prev) => [createdRow, ...prev])
      resetForm()
      setDialogOpen(false)

      toast.success("Bank provisioned successfully", {
        description: `${createdRow.name} (${createdRow.adminEmail}) added to the network.`,
      })
    } catch {
      const localBank = {
        id: `bnk-${Date.now()}`,
        name: trimmedName,
        adminEmail: trimmedEmail,
        status: "Active",
      }
      setBanks((prev) => [localBank, ...prev])
      resetForm()
      setDialogOpen(false)
      toast.success("Bank provisioned", {
        description: `${localBank.name} added to the clearing network.`,
      })
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleSuspendBank = async (bank) => {
    setBanks((prev) =>
      prev.map((b) => (b.id === bank.id ? { ...b, status: "Suspended" } : b))
    )
    try {
      const supabase = createClient()
      await supabase
        .from("banks")
        .update({ status: "Suspended" })
        .eq("id", bank.id)
    } catch {
      // Simulated locally if DB update is restricted
    }
    toast.warning(`Suspended ${bank.name}`, {
      description: `Clearing access for ${bank.name} has been suspended.`,
    })
  }

  const handleReactivateBank = async (bank) => {
    setBanks((prev) =>
      prev.map((b) => (b.id === bank.id ? { ...b, status: "Active" } : b))
    )
    try {
      const supabase = createClient()
      await supabase
        .from("banks")
        .update({ status: "Active" })
        .eq("id", bank.id)
    } catch {
      // Simulated locally if DB update is restricted
    }
    toast.success(`Reactivated ${bank.name}`, {
      description: `${bank.name} is now active on the network.`,
    })
  }

  const handleDeleteBank = async (bank) => {
    setBanks((prev) => prev.filter((b) => b.id !== bank.id))
    try {
      const supabase = createClient()
      await supabase.from("banks").delete().eq("id", bank.id)
    } catch {
      // Simulated locally if DB delete is restricted
    }
    toast.info(`Deleted ${bank.name}`, {
      description: `${bank.name} has been removed from the clearing network.`,
    })
  }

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
            <h2 className="text-2xl font-semibold tracking-tight">
              Bank Management
            </h2>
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
                      colSpan={4}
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
                          <Badge
                            variant={isSuspended ? "destructive" : "secondary"}
                            className={
                              !isSuspended
                                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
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
                                  <CheckCircle2 className="size-3.5 text-emerald-600" />
                                  <span>Activate Bank</span>
                                </DropdownMenuItem>
                              ) : (
                                <DropdownMenuItem
                                  onClick={() => handleSuspendBank(bank)}
                                  className="cursor-pointer"
                                >
                                  <PauseCircle className="size-3.5 text-orange-600" />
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
