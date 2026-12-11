"use client"

import * as React from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import {
  Landmark,
  ShieldCheck,
  Building2,
  User,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { Badge } from "@/components/ui/badge"
import { Separator } from "@/components/ui/separator"
import { NAV_ITEMS } from "@/components/layout/nav-items"
import { useRole } from "@/components/providers/role-provider"
import { useFintechStore } from "@/store/use-fintech-store"

const ROLE_ICONS = {
  "Central Admin": ShieldCheck,
  "Bank Admin": Building2,
  "Bank User": User,
}

function SidebarNavLinks({ collapsed = false, onNavigate }) {
  const pathname = usePathname()
  const { hasRole } = useRole()
  const openAlertsCount = useFintechStore(
    (state) => state.alerts.filter((a) => !a.acknowledged).length
  )
  const visibleItems = NAV_ITEMS.filter((item) => hasRole(item.allowedRoles))

  return (
    <nav aria-label="Primary Navigation" className="flex flex-col gap-1 px-3 py-4">
      {!collapsed && (
        <p className="px-2.5 pb-1.5 text-[11px] font-medium tracking-wider text-muted-foreground uppercase">
          Workspace
        </p>
      )}
      {visibleItems.map((item) => {
        const Icon = item.icon
        const isActive =
          item.href === "/"
            ? pathname === "/" || pathname === "/dashboard"
            : pathname === item.href || pathname.startsWith(`${item.href}/`)

        const badgeValue =
          item.href === "/alerts"
            ? openAlertsCount > 0
              ? String(openAlertsCount)
              : null
            : item.badge

        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={onNavigate}
            aria-current={isActive ? "page" : undefined}
            title={collapsed ? item.title : undefined}
            className={cn(
              "group flex items-center gap-3 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
              collapsed && "justify-center px-2",
              isActive
                ? "bg-sidebar-primary text-sidebar-primary-foreground shadow-xs"
                : "text-sidebar-foreground/75 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
            )}
          >
            <Icon
              className={cn(
                "size-4 shrink-0",
                isActive
                  ? "text-sidebar-primary-foreground"
                  : "text-muted-foreground group-hover:text-sidebar-accent-foreground"
              )}
            />
            {!collapsed && (
              <>
                <span className="flex-1 truncate">{item.title}</span>
                {badgeValue && (
                  <Badge
                    variant={isActive ? "secondary" : "destructive"}
                    className={cn(
                      "h-5 min-w-5 px-1.5 text-[11px]",
                      isActive &&
                        "bg-sidebar-primary-foreground/15 text-sidebar-primary-foreground"
                    )}
                  >
                    {badgeValue}
                  </Badge>
                )}
              </>
            )}
          </Link>
        )
      })}
    </nav>
  )
}

function SidebarNavFallback({ collapsed = false }) {
  const { hasRole } = useRole()
  const visibleItems = NAV_ITEMS.filter((item) => hasRole(item.allowedRoles))

  return (
    <nav aria-label="Primary Navigation" className="flex flex-col gap-1 px-3 py-4">
      {!collapsed && (
        <p className="px-2.5 pb-1.5 text-[11px] font-medium tracking-wider text-muted-foreground uppercase">
          Workspace
        </p>
      )}
      {visibleItems.map((item) => {
        const Icon = item.icon
        return (
          <Link
            key={item.href}
            href={item.href}
            className={cn(
              "flex items-center gap-3 rounded-lg px-2.5 py-2 text-sm font-medium text-sidebar-foreground/75",
              collapsed && "justify-center px-2"
            )}
          >
            <Icon className="size-4 shrink-0 text-muted-foreground" />
            {!collapsed && <span className="flex-1 truncate">{item.title}</span>}
          </Link>
        )
      })}
    </nav>
  )
}

export function SidebarContent({ collapsed = false, onNavigate }) {
  const { role, roleConfig } = useRole()
  const RoleIcon = ROLE_ICONS[role] || ShieldCheck

  return (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      {/* Brand header */}
      <div
        className={cn(
          "flex h-16 shrink-0 items-center gap-3 border-b border-sidebar-border px-4",
          collapsed && "justify-center px-2"
        )}
      >
        <Link
          href="/"
          onClick={onNavigate}
          className="flex items-center gap-2.5 outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring rounded-lg"
        >
          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground shadow-xs">
            <Landmark className="size-4.5" />
          </div>
          {!collapsed && (
            <div className="flex flex-col">
              <span className="text-sm font-semibold tracking-tight leading-none">
                SITAM FinTech
              </span>
              <span className="mt-1 text-[11px] text-muted-foreground leading-none">
                Volume Forecast Suite
              </span>
            </div>
          )}
        </Link>
      </div>

      {/* Navigation links */}
      <div className="flex-1 overflow-y-auto">
        <React.Suspense fallback={<SidebarNavFallback collapsed={collapsed} />}>
          <SidebarNavLinks collapsed={collapsed} onNavigate={onNavigate} />
        </React.Suspense>
      </div>

      <Separator />

      {/* Active Role Summary Footer */}
      <div className={cn("p-3", collapsed && "flex justify-center p-2")}>
        <div
          className={cn(
            "flex items-center gap-2.5 rounded-lg border border-sidebar-border bg-background/60 p-2.5",
            collapsed && "p-2"
          )}
          title={
            collapsed
              ? `${roleConfig.label} — ${roleConfig.institution}`
              : undefined
          }
        >
          <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-sidebar-accent text-sidebar-accent-foreground">
            <RoleIcon className="size-4" />
          </div>
          {!collapsed && (
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold leading-tight">
                {roleConfig.label}
              </p>
              <p className="truncate text-[11px] text-muted-foreground leading-tight mt-0.5">
                {roleConfig.institution}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export function Sidebar({ collapsed = false }) {
  return (
    <aside
      className={cn(
        "hidden md:flex md:shrink-0 md:flex-col border-r border-sidebar-border bg-sidebar transition-[width] duration-200 ease-in-out",
        collapsed ? "md:w-[70px]" : "md:w-64"
      )}
    >
      <SidebarContent collapsed={collapsed} />
    </aside>
  )
}
