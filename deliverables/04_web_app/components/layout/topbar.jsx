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
  Search,
  Moon,
  Sun,
} from "lucide-react"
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
import { NAV_ITEMS, NAV_GROUPS, TOP_DIRECT_ITEM, BOTTOM_DIRECT_ITEM } from "@/components/layout/nav-items"
import { CommandPalette } from "@/components/brand/command-palette"
import { toggleTheme } from "@/components/brand/app-providers"
import { useFintechStore } from "@/store/use-fintech-store"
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

  const group = NAV_GROUPS.find((g) => g.items.some((i) => i.href === activeItem.href))
  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2 text-sm">
      <span className="hidden font-mono text-[11px] uppercase tracking-[0.22em] text-muted-foreground sm:inline">
        {group?.label || "satim"}
      </span>
      <span aria-hidden="true" className="hidden text-muted-foreground/60 sm:inline">›</span>
      <span aria-current="page" className="truncate font-semibold tracking-tight">{activeItem.title}</span>
    </nav>
  )
}

// The theme lives on <html class="dark">: follow it without copying it into effect state.
function subscribeTheme(onChange) {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] })
  return () => observer.disconnect()
}
const readIsDark = () => document.documentElement.classList.contains("dark")

export function Topbar({ onOpenMobileMenu, onToggleCollapse, collapsed }) {
  const router = useRouter()
  const { role, roleConfig, userProfile } = useRole()
  const ActiveRoleIcon = ROLE_ICONS[role] || ShieldCheck
  const [isSigningOut, setIsSigningOut] = React.useState(false)
  const [paletteOpen, setPaletteOpen] = React.useState(false)
  const isDark = React.useSyncExternalStore(subscribeTheme, readIsDark, () => false)
  const { hasRole } = useRole()
  const openAlerts = useFintechStore((state) => state.alerts.filter((a) => !a.acknowledged).length)
  const initials = (userProfile?.fullName || roleConfig.label || "U").split(/[\s—-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase()

  const paletteEntries = React.useMemo(() => [
    ...(hasRole(TOP_DIRECT_ITEM.allowedRoles) ? [{ ...TOP_DIRECT_ITEM, group: "Overview" }] : []),
    ...NAV_GROUPS.filter((g) => hasRole(g.allowedRoles)).flatMap((g) =>
      g.items.filter((i) => hasRole(i.allowedRoles)).map((i) => ({ ...i, group: g.label }))),
    ...(hasRole(BOTTOM_DIRECT_ITEM.allowedRoles) ? [{ ...BOTTOM_DIRECT_ITEM, group: "Settings" }] : []),
  ], [hasRole])

  React.useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault()
        setPaletteOpen((v) => !v)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  const handleLogout = async () => {
    if (isSigningOut) return
    setIsSigningOut(true)
    try {
      await fetch("/api/auth/logout", { method: "POST" })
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
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border bg-background/85 px-4 backdrop-blur md:px-6">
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
        <button
          type="button"
          onClick={() => setPaletteOpen(true)}
          aria-label="Go to a screen (Ctrl K)"
          className="hidden h-9 w-64 items-center gap-2 rounded-lg border border-border bg-card px-3 text-left text-[13px] text-muted-foreground shadow-card transition-colors hover:border-primary/30 md:flex"
        >
          <Search className="size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <span className="flex-1 truncate">Go to a screen…</span>
          <kbd className="rounded border border-border px-1.5 py-0.5 font-mono text-[10px]">Ctrl K</kbd>
        </button>
        <Button
          variant="ghost"
          size="icon"
          className="md:hidden"
          onClick={() => setPaletteOpen(true)}
          aria-label="Go to a screen"
        >
          <Search className="size-4" strokeWidth={1.75} />
        </Button>

        <Badge variant="secondary" className="hidden items-center gap-1.5 px-2.5 py-1 text-xs font-medium xl:inline-flex">
          <ActiveRoleIcon className="size-3.5 shrink-0 text-primary" strokeWidth={1.75} />
          <span className="max-w-[200px] truncate">{roleConfig.institution}</span>
        </Badge>

        <Button
          variant="ghost"
          size="icon"
          onClick={toggleTheme}
          aria-label={isDark ? "Switch to the light theme" : "Switch to the dark theme"}
          title={isDark ? "Light theme" : "Dark theme"}
        >
          {isDark ? <Sun className="size-4" strokeWidth={1.75} /> : <Moon className="size-4" strokeWidth={1.75} />}
        </Button>

        <Link
          href="/alerts"
          aria-label="View alerts"
          className="relative inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <Bell className="size-4" strokeWidth={1.75} />
          {openAlerts > 0 ? <span className="absolute top-1.5 right-1.5 size-2 rounded-full bg-destructive ring-2 ring-background" /> : null}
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
            <span className="grid size-8 place-items-center rounded-full bg-primary/10 font-mono text-[11px] font-semibold text-primary ring-1 ring-primary/20">
              {initials}
            </span>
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
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} entries={paletteEntries} />
    </header>
  )
}
