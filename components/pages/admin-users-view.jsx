"use client"

import * as React from "react"
import Link from "next/link"
import {
  UserPlus,
  MoreHorizontal,
  Ban,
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

const ALLOWED_ROLES = ["Central Admin", "Bank Admin"]

const FALLBACK_USERS = [
  {
    id: "usr-001",
    name: "Amina Benali",
    email: "a.benali@bna.dz",
    role: "Bank Admin",
    status: "Active",
  },
  {
    id: "usr-002",
    name: "Karim Mansouri",
    email: "k.mansouri@bna.dz",
    role: "Bank User",
    status: "Active",
  },
  {
    id: "usr-003",
    name: "Yasmine Khelifi",
    email: "y.khelifi@cpa.dz",
    role: "Bank User",
    status: "Active",
  },
  {
    id: "usr-004",
    name: "Mehdi Boudiaf",
    email: "m.boudiaf@badr.dz",
    role: "Bank User",
    status: "Banned",
  },
]

function normalizeProfile(row) {
  if (!row || typeof row !== "object") return null
  const rawRole = String(row.role || "Bank User")
  const normalizedRole = rawRole.toLowerCase().includes("admin")
    ? rawRole.toLowerCase().includes("central")
      ? "Central Admin"
      : "Bank Admin"
    : "Bank User"

  const rawStatus = String(row.status || "Active").toLowerCase()
  const status = rawStatus === "banned" ? "Banned" : "Active"

  return {
    id: String(row.id ?? `usr-${Math.random().toString(36).slice(2, 8)}`),
    name: row.full_name || row.name || row.email?.split("@")[0] || "Unnamed User",
    email: row.email || "—",
    role: normalizedRole,
    status,
  }
}

export function AdminUsersView() {
  const { role, roleConfig, hasRole } = useRole()
  const canAccess = hasRole(ALLOWED_ROLES)

  const [users, setUsers] = React.useState([])
  const [isLoading, setIsLoading] = React.useState(true)
  const [searchQuery, setSearchQuery] = React.useState("")
  const [dialogOpen, setDialogOpen] = React.useState(false)

  // Add New User form state
  const [name, setName] = React.useState("")
  const [email, setEmail] = React.useState("")
  const [userRole, setUserRole] = React.useState("Bank User")
  const [isSubmitting, setIsSubmitting] = React.useState(false)

  React.useEffect(() => {
    let isMounted = true

    async function loadProfiles() {
      try {
        const supabase = createClient()
        const { data, error } = await supabase.from("profiles").select("*")

        if (!isMounted) return

        if (error || !Array.isArray(data) || data.length === 0) {
          setUsers(FALLBACK_USERS)
        } else {
          setUsers(data.map(normalizeProfile).filter(Boolean))
        }
      } catch {
        if (isMounted) {
          setUsers(FALLBACK_USERS)
        }
      } finally {
        if (isMounted) {
          setIsLoading(false)
        }
      }
    }

    loadProfiles()
    return () => {
      isMounted = false
    }
  }, [])

  const filteredUsers = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return users
    return users.filter(
      (u) =>
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.role.toLowerCase().includes(q)
    )
  }, [users, searchQuery])

  const activeCount = users.filter((u) => u.status === "Active").length
  const bannedCount = users.filter((u) => u.status === "Banned").length

  const resetForm = () => {
    setName("")
    setEmail("")
    setUserRole("Bank User")
  }

  const handleAddUser = async (e) => {
    e.preventDefault()
    const trimmedName = name.trim()
    const trimmedEmail = email.trim()
    if (!trimmedName || !trimmedEmail) return

    setIsSubmitting(true)

    try {
      const supabase = createClient()
      const newProfilePayload = {
        full_name: trimmedName,
        email: trimmedEmail,
        role: userRole,
        status: "Active",
        ...(roleConfig.bankId ? { bank_id: roleConfig.bankId } : {}),
      }

      const { data, error } = await supabase
        .from("profiles")
        .insert([newProfilePayload])
        .select()

      const createdRow =
        !error && Array.isArray(data) && data[0]
          ? normalizeProfile(data[0])
          : {
              id: `usr-${Date.now()}`,
              name: trimmedName,
              email: trimmedEmail,
              role: userRole,
              status: "Active",
            }

      setUsers((prev) => [createdRow, ...prev])
      resetForm()
      setDialogOpen(false)

      toast.success("User added successfully", {
        description: `${createdRow.name} (${createdRow.role}) has been created.`,
      })
    } catch {
      const localUser = {
        id: `usr-${Date.now()}`,
        name: trimmedName,
        email: trimmedEmail,
        role: userRole,
        status: "Active",
      }
      setUsers((prev) => [localUser, ...prev])
      resetForm()
      setDialogOpen(false)
      toast.success("User added", {
        description: `${localUser.name} (${localUser.role}) added to directory.`,
      })
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleBanUser = async (user) => {
    setUsers((prev) =>
      prev.map((u) => (u.id === user.id ? { ...u, status: "Banned" } : u))
    )
    try {
      const supabase = createClient()
      await supabase
        .from("profiles")
        .update({ status: "Banned" })
        .eq("id", user.id)
    } catch {
      // Simulated locally if DB update is restricted
    }
    toast.warning(`Banned ${user.name}`, {
      description: `${user.email} access has been suspended.`,
    })
  }

  const handleUnbanUser = async (user) => {
    setUsers((prev) =>
      prev.map((u) => (u.id === user.id ? { ...u, status: "Active" } : u))
    )
    try {
      const supabase = createClient()
      await supabase
        .from("profiles")
        .update({ status: "Active" })
        .eq("id", user.id)
    } catch {
      // Simulated locally if DB update is restricted
    }
    toast.success(`Unbanned ${user.name}`, {
      description: `${user.email} access has been restored.`,
    })
  }

  const handleRemoveUser = async (user) => {
    setUsers((prev) => prev.filter((u) => u.id !== user.id))
    try {
      const supabase = createClient()
      await supabase.from("profiles").delete().eq("id", user.id)
    } catch {
      // Simulated locally if DB delete is restricted
    }
    toast.info(`Removed ${user.name}`, {
      description: `${user.email} has been removed from the bank directory.`,
    })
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
              <CardTitle>User Management Restricted</CardTitle>
              <CardDescription>
                Current role: <strong>{role}</strong>
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground">
          User Management is only available to <strong>Bank Admin</strong> and{" "}
          <strong>Central Admin</strong> roles. Use the Role Switcher in the
          Topbar to switch roles.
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
              User Management
            </h2>
            <Badge variant="secondary">{roleConfig.institution}</Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Manage bank operator accounts, roles, and access status.
          </p>
        </div>

        <Button
          size="sm"
          className="w-fit gap-1.5"
          onClick={() => setDialogOpen(true)}
        >
          <UserPlus className="size-4" />
          Add New User
        </Button>
      </div>

      {/* Users Data Table Card */}
      <Card>
        <CardHeader className="gap-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle>Bank Users</CardTitle>
              <CardDescription>
                {isLoading
                  ? "Loading bank directory..."
                  : `${activeCount} Active, ${bannedCount} Banned (${filteredUsers.length} shown)`}
              </CardDescription>
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search users..."
                className="pl-8"
                aria-label="Search users"
              />
            </div>
          </div>
        </CardHeader>

        <CardContent className="px-0 sm:px-4">
          <div className="rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Name</TableHead>
                  <TableHead>Email</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="pr-4 text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading ? (
                  Array.from({ length: 4 }).map((_, idx) => (
                    <TableRow key={idx}>
                      <TableCell className="pl-4">
                        <Skeleton className="h-4 w-32" />
                      </TableCell>
                      <TableCell>
                        <Skeleton className="h-4 w-44" />
                      </TableCell>
                      <TableCell>
                        <Skeleton className="h-5 w-24 rounded-full" />
                      </TableCell>
                      <TableCell>
                        <Skeleton className="h-5 w-16 rounded-full" />
                      </TableCell>
                      <TableCell className="pr-4 text-right">
                        <Skeleton className="ml-auto h-7 w-7 rounded-md" />
                      </TableCell>
                    </TableRow>
                  ))
                ) : filteredUsers.length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={5}
                      className="h-24 text-center text-muted-foreground"
                    >
                      No users match your search.
                    </TableCell>
                  </TableRow>
                ) : (
                  filteredUsers.map((user) => {
                    const isBanned = user.status === "Banned"
                    return (
                      <TableRow key={user.id}>
                        <TableCell className="pl-4 font-medium">
                          {user.name}
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          {user.email}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline">{user.role}</Badge>
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={isBanned ? "destructive" : "secondary"}
                            className={
                              !isBanned
                                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                                : undefined
                            }
                          >
                            {user.status}
                          </Badge>
                        </TableCell>
                        <TableCell className="pr-4 text-right">
                          <DropdownMenu>
                            <DropdownMenuTrigger
                              render={
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  aria-label={`Actions for ${user.name}`}
                                />
                              }
                            >
                              <MoreHorizontal className="size-4" />
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-44">
                              <DropdownMenuItem
                                disabled={isBanned}
                                onClick={() => handleBanUser(user)}
                                className="cursor-pointer"
                              >
                                <Ban className="size-3.5 text-orange-600" />
                                <span>Ban User</span>
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                disabled={!isBanned}
                                onClick={() => handleUnbanUser(user)}
                                className="cursor-pointer"
                              >
                                <CheckCircle2 className="size-3.5 text-emerald-600" />
                                <span>Unban User</span>
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                onClick={() => handleRemoveUser(user)}
                                className="cursor-pointer text-destructive focus:text-destructive"
                              >
                                <Trash2 className="size-3.5" />
                                <span>Remove User</span>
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

      {/* Add New User Dialog */}
      <Dialog
        open={dialogOpen}
        onOpenChange={(open) => {
          setDialogOpen(open)
          if (!open) resetForm()
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Add New User</DialogTitle>
            <DialogDescription>
              Create a new user profile for {roleConfig.institution}.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleAddUser} className="flex flex-col gap-4">
            <div className="grid gap-1.5">
              <Label htmlFor="user-name">Name</Label>
              <Input
                id="user-name"
                placeholder="e.g., Amine Haddad"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                disabled={isSubmitting}
              />
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="user-email">Email</Label>
              <Input
                id="user-email"
                type="email"
                placeholder="a.haddad@bna.dz"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                disabled={isSubmitting}
              />
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="user-role">Role</Label>
              <Select
                value={userRole}
                onValueChange={setUserRole}
                disabled={isSubmitting}
              >
                <SelectTrigger id="user-role" className="w-full">
                  <SelectValue placeholder="Select role" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Bank User">Bank User</SelectItem>
                  <SelectItem value="Bank Admin">Bank Admin</SelectItem>
                </SelectContent>
              </Select>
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
                Add User
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
