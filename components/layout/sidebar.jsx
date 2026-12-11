"use client"

import * as React from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import {
  Landmark,
  ShieldCheck,
  Building2,
  User,
  ChevronRight,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { Badge } from "@/components/ui/badge"
import { Separator } from "@/components/ui/separator"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  TOP_DIRECT_ITEM,
  BOTTOM_DIRECT_ITEM,
  NAV_GROUPS,
} from "@/components/layout/nav-items"
import { useRole } from "@/components/providers/role-provider"
import { useFintechStore } from "@/store/use-fintech-store"

const ROLE_ICONS = {
  "Central Admin": ShieldCheck,
  "Bank Admin": Building2,
  "Bank User": User,
}

function isLinkActive(pathname, item) {
  if (Array.isArray(item.matchPaths)) {
    return item.matchPaths.some(
      (p) => pathname === p || pathname.startsWith(`${p}/`)
    )
  }
  if (item.exact || item.href === "/") {
    return pathname === item.href
  }
  return pathname === item.href || pathname.startsWith(`${item.href}/`)
}

function SidebarNavLinks({ collapsed = false, onNavigate }) {
  const pathname = usePathname()
  const { hasRole } = useRole()
  const openAlertsCount = useFintechStore(
    (state) => state.alerts.filter((a) => !a.acknowledged).length
  )

  const [openGroups, setOpenGroups] = React.useState({
    operations: true,
    analytics: true,
    administration: true,
  })

  const visibleGroups = NAV_GROUPS.filter((group) =>
    hasRole(group.allowedRoles)
  )
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => hasRole(item.allowedRoles)),
    }))
    .filter((group) => group.items.length > 0)

  const renderNavLink = (item, indented = false) => {
    const Icon = item.icon
    const isActive = isLinkActive(pathname, item)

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
          !collapsed && indented && "pl-3",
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
  }

  return (
    <nav
      aria-label="Primary Navigation"
      className="flex h-full flex-col justify-between gap-4 px-3 py-4"
    >
      <div className="flex flex-col gap-3">
        {/* 1. Dashboard (Direct link at the top, no group) */}
        {hasRole(TOP_DIRECT_ITEM.allowedRoles) &&
          renderNavLink(TOP_DIRECT_ITEM, false)}

        {/* 2–4. Collapsible Groups (Operations, Analytics, Administration) */}
        {visibleGroups.map((group) => {
          if (collapsed) {
            return (
              <div key={group.id} className="flex flex-col gap-1">
                {group.items.map((item) => renderNavLink(item, false))}
              </div>
            )
          }

          const isOpen = openGroups[group.id] ?? true
          const hasActiveChild = group.items.some((item) =>
            isLinkActive(pathname, item)
          )

          return (
            <Collapsible
              key={group.id}
              open={isOpen}
              onOpenChange={(nextOpen) =>
                setOpenGroups((prev) => ({ ...prev, [group.id]: nextOpen }))
              }
              className="flex flex-col gap-1"
            >
              <CollapsibleTrigger
                className={cn(
                  "flex w-full cursor-pointer items-center justify-between rounded-md px-2.5 py-1.5 text-[11px] font-semibold tracking-wider uppercase transition-colors hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
                  hasActiveChild
                    ? "text-sidebar-foreground"
                    : "text-muted-foreground"
                )}
              >
                <span>{group.label}</span>
                <ChevronRight
                  className={cn(
                    "size-3.5 shrink-0 transition-transform duration-200",
                    isOpen && "rotate-90"
                  )}
                />
              </CollapsibleTrigger>

              <CollapsibleContent className="flex flex-col gap-1 pt-0.5">
                {group.items.map((item) => renderNavLink(item, true))}
              </CollapsibleContent>
            </Collapsible>
          )
        })}
      </div>

      {/* 5. Settings (Direct link at the bottom) */}
      {hasRole(BOTTOM_DIRECT_ITEM.allowedRoles) && (
        <div className="border-t border-sidebar-border pt-3">
          {renderNavLink(BOTTOM_DIRECT_ITEM, false)}
        </div>
      )}
    </nav>
  )
}

function SidebarNavFallback({ collapsed = false }) {
  const { hasRole } = useRole()
  const items = [
    TOP_DIRECT_ITEM,
    ...NAV_GROUPS.filter((g) => hasRole(g.allowedRoles))
      .flatMap((g) => g.items)
      .filter((item) => hasRole(item.allowedRoles)),
    BOTTOM_DIRECT_ITEM,
  ]

  return (
    <nav
      aria-label="Primary Navigation"
      className="flex flex-col gap-1 px-3 py-4"
    >
      {items.map((item) => {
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
          className="flex items-center gap-2.5 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
        >
          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground shadow-xs">
            <Landmark className="size-4.5" />
          </div>
          {!collapsed && (
            <div className="flex flex-col">
              <span className="text-sm leading-none font-semibold tracking-tight">
                SITAM FinTech
              </span>
              <span className="mt-1 text-[11px] leading-none text-muted-foreground">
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
              <p className="truncate text-xs leading-tight font-semibold">
                {roleConfig.label}
              </p>
              <p className="mt-0.5 truncate text-[11px] leading-tight text-muted-foreground">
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
        "hidden border-r border-sidebar-border bg-sidebar transition-[width] duration-200 ease-in-out md:flex md:shrink-0 md:flex-col",
        collapsed ? "md:w-[70px]" : "md:w-64"
      )}
    >
      <SidebarContent collapsed={collapsed} />
    </aside>
  )
}
