import {
  LayoutDashboard,
  CalendarClock,
  ClipboardCheck,
  Bell,
  Settings,
} from "lucide-react"

export const NAV_ITEMS = [
  {
    title: "Dashboard",
    href: "/",
    icon: LayoutDashboard,
    description: "Transaction volume forecasts and KPI overview",
    allowedRoles: ["Central Admin", "Bank Admin", "Bank User"],
  },
  {
    title: "Events",
    href: "/events",
    icon: CalendarClock,
    description: "Scheduled settlement windows and macro volume drivers",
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
  {
    title: "Alerts",
    href: "/alerts",
    icon: Bell,
    badge: "4",
    description: "Volume anomalies and liquidity threshold alerts",
    allowedRoles: ["Central Admin", "Bank Admin", "Bank User"],
  },
  {
    title: "Settings",
    href: "/settings",
    icon: Settings,
    description: "Role permissions, thresholds, and workspace configuration",
    allowedRoles: ["Central Admin", "Bank Admin", "Bank User"],
  },
]
