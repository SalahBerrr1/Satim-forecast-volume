import {
  LayoutDashboard,
  CalendarDays,
  ClipboardCheck,
  Bell,
  Landmark,
  Users,
  Settings,
  BarChart3,
  SlidersHorizontal,
  BrainCircuit,
  Flame,
  FileText,
} from "lucide-react"

export const TOP_DIRECT_ITEM = {
  title: "Dashboard",
  href: "/",
  matchPaths: ["/", "/dashboard"],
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
        description: "Validate declared events (bank admin: bank-only events; central admin: network events)",
        allowedRoles: ["bank_admin", "central_admin"],
      },
      {
        title: "Morning Brief",
        href: "/brief",
        icon: FileText,
        description: "Daily operational summary, PDF download, and central brief dispatch",
        allowedRoles: ["Central Admin", "Bank Admin", "Bank User"],
      },
    ],
  },
  {
    id: "insights",
    label: "Insights",
    collapsible: true,
    allowedRoles: ["Central Admin", "Bank Admin", "Bank User"],
    items: [
      {
        title: "Alerts",
        href: "/alerts",
        icon: Bell,
        description: "Volume anomalies and liquidity threshold alerts",
        allowedRoles: ["Central Admin", "Bank Admin", "Bank User"],
      },
      {
        title: "How the model thinks",
        href: "/explainability",
        icon: BrainCircuit,
        description: "Global forecast drivers, business effects, and trust checks",
        allowedRoles: ["Central Admin", "Bank Admin", "Bank User"],
      },
      {
        title: "Stress Map",
        href: "/stress-map",
        icon: Flame,
        description: "168-hour capacity utilization across banks",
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
