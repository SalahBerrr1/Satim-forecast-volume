"use client"

import * as React from "react"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { toast } from "sonner"
import {
  Menu,
  PanelLeft,
  ShieldCheck,
  Building2,
  User,
  Bell,
  LogOut,
  CircleUserRound,
} from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { NAV_ITEMS } from "@/components/layout/nav-items"
import { useRole } from "@/components/providers/role-provider"

const ROLE_ICONS = {
  "Central Admin": ShieldCheck,
  "Bank Admin": Building2,
  "Bank User": User,
}

function CurrentRouteHeading() {
  const pathname = usePathname()
  const activeItem =
    NAV_ITEMS.find((item) =>
      item.href === "/"
        ? pathname === "/" || pathname === "/dashboard"
        : pathname === item.href || pathname.startsWith(`${item.href}/`)
    ) || NAV_ITEMS[0]

  return (
    <div className="flex min-w-0 items-center gap-2">
      <h1 className="truncate text-sm font-semibold tracking-tight sm:text-base">
        {activeItem.title}
      </h1>
      <span className="hidden text-xs text-muted-foreground lg:inline">
        / {activeItem.description}
      </span>
    </div>
  )
}

export function Topbar({ onOpenMobileMenu, onToggleCollapse, collapsed }) {
  const router = useRouter()
  const { role, roleConfig, userProfile } = useRole()
  const ActiveRoleIcon = ROLE_ICONS[role] || ShieldCheck
  const [isSigningOut, setIsSigningOut] = React.useState(false)

  const handleLogout = async () => {
    if (isSigningOut) return
    setIsSigningOut(true)
    try {
      const supabase = createClient()
      await supabase.auth.signOut()
      toast.success("Logged out successfully")
      router.push("/login")
      router.refresh()
    } catch (err) {
      toast.error("Failed to sign out", {
        description: err?.message || "Please try again.",
      })
    } finally {
      setIsSigningOut(false)
    }
  }

  return (
    <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center justify-between gap-3 border-b bg-background/95 px-4 backdrop-blur-sm md:px-6">
      {/* Left: Sidebar triggers & current page heading */}
      <div className="flex min-w-0 items-center gap-2.5">
        <Button
          variant="ghost"
          size="icon"
          className="md:hidden"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
        >
          <Menu className="size-5" />
        </Button>

        <Button
          variant="ghost"
          size="icon"
          className="hidden md:inline-flex"
          onClick={onToggleCollapse}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          <PanelLeft className="size-4.5" />
        </Button>

        <div className="hidden h-5 w-px bg-border sm:block" />

        <React.Suspense
          fallback={
            <span className="text-sm font-semibold tracking-tight sm:text-base">
              Dashboard
            </span>
          }
        >
          <CurrentRouteHeading />
        </React.Suspense>
      </div>

      {/* Right: Static Bank & Role Badge, Alerts shortcut & User Profile Menu */}
      <div className="flex items-center gap-2 sm:gap-3">
        <Badge
          variant="secondary"
          className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium"
        >
          <ActiveRoleIcon className="size-3.5 shrink-0 text-primary" />
          <span className="max-w-[220px] truncate">
            {roleConfig.institution} - {roleConfig.label}
          </span>
        </Badge>

        <Link
          href="/alerts"
          aria-label="View alerts"
          className="relative inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <Bell className="size-4" />
          <span className="absolute top-1.5 right-1.5 size-2 rounded-full bg-destructive ring-2 ring-background" />
        </Link>

        {/* User Profile Dropdown with Logout */}
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon"
                className="size-9 rounded-full"
                aria-label="User profile menu"
              />
            }
          >
            <CircleUserRound className="size-5 text-muted-foreground" />
          </DropdownMenuTrigger>

          <DropdownMenuContent align="end" className="w-60">
            <DropdownMenuGroup>
              <DropdownMenuLabel className="flex flex-col gap-0.5">
                <span className="text-sm font-medium">
                  {userProfile?.fullName || roleConfig.label}
                </span>
                {userProfile?.email && (
                  <span className="truncate text-xs font-normal text-muted-foreground">
                    {userProfile.email}
                  </span>
                )}
                <span className="text-xs font-normal text-muted-foreground">
                  {roleConfig.institution} - {roleConfig.label}
                </span>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={isSigningOut}
                onClick={handleLogout}
                className="cursor-pointer text-destructive focus:text-destructive"
              >
                <LogOut className="size-4" />
                <span>{isSigningOut ? "Logging out..." : "Logout"}</span>
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  )
}
