import {
  LayoutDashboard,
  CalendarDays,
  ClipboardCheck,
  TrendingUp,
  Bell,
  Landmark,
  Users,
  Settings,
  BarChart3,
  SlidersHorizontal,
} from "lucide-react"

export const TOP_DIRECT_ITEM = {
  title: "Dashboard",
  href: "/",
  exact: true,
  icon: LayoutDashboard,
  description: "Transaction volume forecasts and KPI overview",
  allowedRoles: ["Central Admin", "Bank Admin", "Bank User"],
}

export const BOTTOM_DIRECT_ITEM = {
  title: "Settings",
  href: "/settings",
  exact: true,
  icon: Settings,
  description: "Role permissions, thresholds, and workspace configuration",
  allowedRoles: ["Central Admin", "Bank Admin", "Bank User"],
}

export const NAV_GROUPS = [
  {
    id: "operations",
    label: "Operations",
    collapsible: true,
    allowedRoles: ["Central Admin", "Bank Admin", "Bank User"],
    items: [
      {
        title: "Event Calendar",
        href: "/events",
        matchPaths: ["/events", "/events/calendar"],
        icon: CalendarDays,
        description: "Visual calendar of events and high-impact risk periods",
        allowedRoles: ["Central Admin", "Bank Admin", "Bank User"],
      },
      {
        title: "Approvals",
        href: "/approvals",
        icon: ClipboardCheck,
        badge: "2",
        description: "Review and approve declared bank volume events",
        allowedRoles: ["Central Admin", "Bank Admin"],
      },
    ],
  },
  {
    id: "analytics",
    label: "Analytics",
    collapsible: true,
    allowedRoles: ["Central Admin", "Bank Admin", "Bank User"],
    items: [
      {
        title: "Forecast Overview",
        href: "/dashboard",
        exact: true,
        icon: TrendingUp,
        description: "Interactive volume projections and AI copilot advisory",
        allowedRoles: ["Central Admin", "Bank Admin", "Bank User"],
      },
      {
        title: "Alerts",
        href: "/alerts",
        icon: Bell,
        description: "Volume anomalies and liquidity threshold alerts",
        allowedRoles: ["Central Admin", "Bank Admin", "Bank User"],
      },
    ],
  },
  {
    id: "administration",
    label: "Administration",
    collapsible: true,
    allowedRoles: ["Central Admin", "Bank Admin"],
    items: [
      {
        title: "Manage Banks",
        href: "/banks",
        matchPaths: ["/banks", "/admin/banks"],
        icon: Landmark,
        description: "Provision and govern member banks across the clearing network",
        allowedRoles: ["Central Admin"],
      },
      {
        title: "Manage Users",
        href: "/users",
        matchPaths: ["/users", "/admin/users"],
        icon: Users,
        description: "Manage member bank users, roles, and access status",
        allowedRoles: ["Central Admin", "Bank Admin"],
      },
    ],
  },
]

// Flat list used by Topbar route heading resolution
export const NAV_ITEMS = [
  TOP_DIRECT_ITEM,
  ...NAV_GROUPS.flatMap((group) => group.items),
  {
    title: "Advanced Analytics",
    href: "/analytics",
    icon: BarChart3,
    description: "Category impact, bank volumes, alert timeline, and hourly heatmap",
    allowedRoles: ["Central Admin", "Bank Admin", "Bank User"],
  },
  {
    title: "What-If Simulator",
    href: "/simulator",
    icon: SlidersHorizontal,
    description: "Traffic spike simulator and synthetic system health",
    allowedRoles: ["Central Admin", "Bank Admin", "Bank User"],
  },
  BOTTOM_DIRECT_ITEM,
]
