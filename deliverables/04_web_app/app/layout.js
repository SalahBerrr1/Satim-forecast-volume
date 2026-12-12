import { Suspense } from "react"
import { Geist, Geist_Mono } from "next/font/google"
import "./globals.css"
import { RoleProvider } from "@/components/providers/role-provider"
import { DashboardLayout } from "@/components/layout/dashboard-layout"
import { Toaster } from "@/components/ui/sonner"

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
})

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
})

export const metadata = {
  title: {
    default: "Dashboard | SITAM FinTech",
    template: "%s | SITAM FinTech",
  },
  description:
    "FinTech transaction volume forecasting, event tracking, and alert monitoring dashboard.",
}

export default function RootLayout({ children }) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full bg-background font-sans text-foreground">
        <RoleProvider>
          <DashboardLayout>
            {/* Pages read the clock and per-user data: stream them at request time (Cache Components) */}
            <Suspense fallback={<div className="p-6 text-sm text-muted-foreground">Loading…</div>}>{children}</Suspense>
          </DashboardLayout>
          <Toaster position="top-right" />
        </RoleProvider>
      </body>
    </html>
  )
}
