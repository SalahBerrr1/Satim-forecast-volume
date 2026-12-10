import {
  LayoutDashboard,
  CalendarClock,
  Bell,
  Settings,
} from "lucide-react"

export const NAV_ITEMS = [
  {
    title: "Dashboard",
    href: "/",
    icon: LayoutDashboard,
    description: "Transaction volume forecasts and KPI overview",
  },
  {
    title: "Events",
    href: "/events",
    icon: CalendarClock,
    description: "Scheduled settlement windows and macro volume drivers",
  },
  {
    title: "Alerts",
    href: "/alerts",
    icon: Bell,
    badge: "3",
    description: "Volume anomalies and liquidity threshold alerts",
  },
  {
    title: "Settings",
    href: "/settings",
    icon: Settings,
    description: "Role permissions, thresholds, and workspace configuration",
  },
]
