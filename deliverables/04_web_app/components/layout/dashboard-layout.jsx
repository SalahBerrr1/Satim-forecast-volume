"use client"

import * as React from "react"
import { usePathname } from "next/navigation"
import { motion } from "motion/react"
import { Sidebar, SidebarContent } from "@/components/layout/sidebar"
import { Topbar } from "@/components/layout/topbar"
import { AiAssistantSheet } from "@/components/dashboard/ai-assistant-sheet"
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet"

function DashboardShell({ children }) {
  const pathname = usePathname()
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = React.useState(false)

  if (pathname === "/login" || pathname === "/wall") {
    return <>{children}</>
  }

  return (
    <div className="ui-ambient relative flex min-h-screen w-full text-foreground">
      {/* Persistent Desktop Sidebar */}
      <Sidebar collapsed={sidebarCollapsed} />

      {/* Mobile Drawer Sidebar */}
      <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
        <SheetContent
          side="left"
          showCloseButton={true}
          className="w-72 p-0 sm:max-w-xs"
        >
          <SheetTitle className="sr-only">Navigation Menu</SheetTitle>
          <SheetDescription className="sr-only">
            Switch between Dashboard, Events, Alerts, and Settings
          </SheetDescription>
          <SidebarContent
            collapsed={false}
            onNavigate={() => setMobileMenuOpen(false)}
          />
        </SheetContent>
      </Sheet>

      {/* Main Column: Topbar + Page Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar
          collapsed={sidebarCollapsed}
          onToggleCollapse={() => setSidebarCollapsed((prev) => !prev)}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
        />

        <main className="flex-1 px-4 py-6 md:px-6 lg:px-8">
          <motion.div
            key={pathname}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.38, ease: [0.22, 1, 0.36, 1] }}
            className="mx-auto w-full max-w-7xl"
          >
            {children}
          </motion.div>
        </main>
      </div>

      {/* Global Floating AI Assistant */}
      <AiAssistantSheet />
    </div>
  )
}

export function DashboardLayout({ children }) {
  return (
    <React.Suspense
      fallback={
        <div className="min-h-screen w-full text-foreground">
          {children}
        </div>
      }
    >
      <DashboardShell>{children}</DashboardShell>
    </React.Suspense>
  )
}
