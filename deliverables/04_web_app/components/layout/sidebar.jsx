"use client"

import * as React from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { motion } from "motion/react"
import {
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
    insights: true,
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
          "group relative flex items-center gap-3 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
          collapsed && "justify-center px-2",
          !collapsed && indented && "pl-3",
          isActive
            ? "text-primary"
            : "text-sidebar-foreground/70 hover:bg-sidebar-accent/70 hover:text-sidebar-foreground"
        )}
      >
        {isActive && (
          <motion.span
            layoutId={onNavigate ? "nav-pill-mobile" : "nav-pill"}
            aria-hidden="true"
            className="absolute inset-0 rounded-lg bg-primary/10 ring-1 ring-primary/15"
            transition={{ type: "spring", stiffness: 420, damping: 36 }}
          >
            <span className="absolute top-1/2 left-0 h-4 w-[3px] -translate-y-1/2 rounded-r-full bg-primary" />
          </motion.span>
        )}
        <Icon
          strokeWidth={1.75}
          className={cn(
            "relative size-4 shrink-0",
            isActive ? "text-primary" : "text-muted-foreground group-hover:text-sidebar-foreground"
          )}
        />
        {!collapsed && (
          <>
            <span className="relative flex-1 truncate">{item.title}</span>
            {badgeValue && (
              <Badge
                variant="secondary"
                className="relative h-5 min-w-5 bg-destructive/10 px-1.5 font-mono text-[10px] text-destructive"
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

        {/* 2–4. Collapsible Groups (Operations, Insights, Administration) */}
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
                  "flex w-full cursor-pointer items-center justify-between rounded-md px-2.5 py-1.5 font-mono text-[10px] tracking-[0.22em] uppercase transition-colors hover:text-sidebar-foreground",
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
          "flex h-14 shrink-0 items-center gap-3 border-b border-sidebar-border px-5",
          collapsed && "justify-center px-2"
        )}
      >
        <Link
          href="/"
          onClick={onNavigate}
          className="flex items-center gap-2.5 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
        >
          {collapsed ? (
            <span className="font-display text-2xl leading-none">
              s<span className="text-primary">.</span>
            </span>
          ) : (
            <div className="flex flex-col">
              <span className="font-display text-[26px] leading-none tracking-tight">
                satim<span className="text-primary">.</span>
              </span>
              <span className="mt-1 font-mono text-[9.5px] leading-none tracking-[0.22em] text-muted-foreground uppercase">
                Volume forecast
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
            "flex items-center gap-2.5 rounded-lg border border-sidebar-border bg-card p-2.5 shadow-card",
            collapsed && "p-2"
          )}
          title={
            collapsed
              ? `${roleConfig.label} — ${roleConfig.institution}`
              : undefined
          }
        >
          <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
            <RoleIcon className="size-4" strokeWidth={1.75} />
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
        "sticky top-0 hidden h-screen border-r border-sidebar-border bg-sidebar transition-[width] duration-200 ease-in-out md:flex md:shrink-0 md:flex-col",
        collapsed ? "md:w-[70px]" : "md:w-[260px]"
      )}
    >
      <SidebarContent collapsed={collapsed} />
    </aside>
  )
}
