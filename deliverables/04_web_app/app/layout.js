import { Suspense } from "react"
import { Space_Grotesk, Instrument_Serif, Space_Mono, Caveat } from "next/font/google"
import "./globals.css"
import { RoleProvider } from "@/components/providers/role-provider"
import { DashboardLayout } from "@/components/layout/dashboard-layout"
import { AppProviders } from "@/components/brand/app-providers"
import { Toaster } from "@/components/ui/sonner"

const sans = Space_Grotesk({ variable: "--font-space-grotesk", subsets: ["latin"], display: "swap" })
const display = Instrument_Serif({
  variable: "--font-instrument-serif",
  subsets: ["latin"],
  weight: "400",
  style: ["normal", "italic"],
  display: "swap",
})
const mono = Space_Mono({ variable: "--font-space-mono", subsets: ["latin"], weight: ["400", "700"], display: "swap" })
const script = Caveat({ variable: "--font-caveat", subsets: ["latin"], weight: "500", display: "swap" })

export const metadata = {
  title: {
    default: "Dashboard | SATIM Forecast",
    template: "%s | SATIM Forecast",
  },
  description: "SATIM transaction volume forecasting, event tracking and alert monitoring.",
}

// Applies the saved (or system) theme before the first paint, so there is no light flash in dark mode.
const themeBootstrap = `(function(){try{var t=localStorage.getItem("ui.theme");if(!t){t=window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"}if(t==="dark"){document.documentElement.classList.add("dark")}document.documentElement.dataset.theme=t}catch(e){}})()`

export default function RootLayout({ children }) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${sans.variable} ${display.variable} ${mono.variable} ${script.variable} h-full antialiased`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeBootstrap }} />
      </head>
      <body className="min-h-full bg-background font-sans text-foreground">
        <AppProviders>
          <RoleProvider>
            <DashboardLayout>
              {/* Pages read the clock and per-user data: stream them at request time (Cache Components) */}
              <Suspense fallback={<div className="p-6 text-sm text-muted-foreground">Loading…</div>}>{children}</Suspense>
            </DashboardLayout>
            <Toaster position="bottom-right" />
          </RoleProvider>
        </AppProviders>
      </body>
    </html>
  )
}
