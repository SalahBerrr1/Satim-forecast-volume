import {
  LayoutDashboard,
  CalendarClock,
  CalendarDays,
  ClipboardCheck,
  Bell,
  Settings,
  Users,
  Landmark,
  BarChart3,
  SlidersHorizontal,
} from "lucide-react"

export const NAV_GROUPS = [
  {
    id: "command-center",
    label: "Command Center",
    collapsible: false,
    allowedRoles: ["Central Admin", "Bank Admin", "Bank User"],
    items: [
      {
        title: "Dashboard",
        href: "/",
        icon: LayoutDashboard,
        description: "Transaction volume forecasts and KPI overview",
        allowedRoles: ["Central Admin", "Bank Admin", "Bank User"],
      },
    ],
  },
  {
    id: "event-management",
    label: "Event Management",
    collapsible: true,
    allowedRoles: ["Central Admin", "Bank Admin", "Bank User"],
    items: [
      {
        title: "All Events",
        href: "/events",
        exact: true,
        icon: CalendarClock,
        description: "Declared events and scheduled volume drivers",
        allowedRoles: ["Central Admin", "Bank Admin", "Bank User"],
      },
      {
        title: "Calendar",
        href: "/events/calendar",
        exact: true,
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
    id: "insights",
    label: "Insights",
    collapsible: true,
    allowedRoles: ["Central Admin", "Bank Admin", "Bank User"],
    items: [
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
    ],
  },
  {
    id: "administration",
    label: "Administration",
    collapsible: true,
    allowedRoles: ["Central Admin"],
    items: [
      {
        title: "Alerts",
        href: "/alerts",
        icon: Bell,
        description: "Volume anomalies and liquidity threshold alerts",
        allowedRoles: ["Central Admin"],
      },
      {
        title: "Banks",
        href: "/admin/banks",
        icon: Landmark,
        description: "Provision and govern member banks across the clearing network",
        allowedRoles: ["Central Admin"],
      },
      {
        title: "Users",
        href: "/admin/users",
        icon: Users,
        description: "Manage member bank users, roles, and access status",
        allowedRoles: ["Central Admin"],
      },
    ],
  },
]

// Flat list used by Topbar route heading resolution
export const NAV_ITEMS = [
  ...NAV_GROUPS.flatMap((group) => group.items),
  {
    title: "Settings",
    href: "/settings",
    icon: Settings,
    description: "Role permissions, thresholds, and workspace configuration",
    allowedRoles: ["Central Admin", "Bank Admin", "Bank User"],
  },
]
