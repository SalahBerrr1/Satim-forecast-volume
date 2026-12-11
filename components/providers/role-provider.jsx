"use client"

import * as React from "react"
import { createClient } from "@/lib/supabase/client"

export const ROLES = [
  {
    id: "Central Admin",
    label: "Central Admin",
    shortLabel: "Central",
    scope: "Global Network",
    bankId: null,
    institution: "Central Clearing Authority",
    description:
      "Network-wide volume forecasting, bank oversight, and global policies.",
    permissions: [
      "View aggregated volume across all member banks",
      "Review and approve bank-submitted event declarations",
      "Manage system-wide anomaly thresholds & rules",
      "Audit bank admin activity and system settings",
    ],
  },
  {
    id: "Bank Admin",
    label: "Bank Admin",
    shortLabel: "Bank Admin",
    scope: "Institution",
    bankId: "11111111-1111-1111-1111-111111111111",
    institution: "Atlas Commercial Bank",
    description:
      "Institution-level forecasting, alert routing, and team management.",
    permissions: [
      "View and export institution volume forecasts",
      "Configure institution alert thresholds & channels",
      "Manage bank-specific scheduled liquidity events",
      "Manage Bank User access within the institution",
    ],
  },
  {
    id: "Bank User",
    label: "Bank User",
    shortLabel: "Analyst",
    scope: "Operations",
    bankId: "11111111-1111-1111-1111-111111111111",
    institution: "Atlas Commercial Bank",
    description:
      "Monitor daily volume forecasts, upcoming events, and operational alerts.",
    permissions: [
      "Monitor real-time & 7-day volume forecast dashboards",
      "Inspect upcoming market and operational events",
      "Acknowledge and comment on assigned alerts",
      "Manage personal notification preferences",
    ],
  },
]

const STORAGE_KEY = "sitam-active-role"
const ROLE_EVENT = "sitam-role-change"
const DEFAULT_ROLE = ROLES[0].id

let memoryRole = DEFAULT_ROLE

function subscribeRole(callback) {
  if (typeof window === "undefined") return () => {}
  const onStorage = (event) => {
    if (event.key === null || event.key === STORAGE_KEY) {
      callback()
    }
  }
  window.addEventListener("storage", onStorage)
  window.addEventListener(ROLE_EVENT, callback)
  return () => {
    window.removeEventListener("storage", onStorage)
    window.removeEventListener(ROLE_EVENT, callback)
  }
}

function getClientRoleSnapshot() {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY)
    if (saved && ROLES.some((r) => r.id === saved)) {
      memoryRole = saved
      return saved
    }
  } catch {
    // Fallback to in-memory role when storage is unavailable
  }
  return memoryRole
}

function getServerRoleSnapshot() {
  return DEFAULT_ROLE
}

function normalizeProfileRole(rawRole) {
  if (!rawRole || typeof rawRole !== "string") return null
  const normalized = rawRole.trim().toLowerCase().replace(/[_-]+/g, " ")
  if (normalized.includes("central")) return "Central Admin"
  if (normalized.includes("admin")) return "Bank Admin"
  if (normalized.includes("user") || normalized.includes("analyst")) {
    return "Bank User"
  }
  return null
}

const RoleContext = React.createContext(null)

export function RoleProvider({ children }) {
  const role = React.useSyncExternalStore(
    subscribeRole,
    getClientRoleSnapshot,
    getServerRoleSnapshot
  )

  const [userProfile, setUserProfile] = React.useState(null)

  const setRole = React.useCallback((nextRole) => {
    if (!ROLES.some((r) => r.id === nextRole)) return
    memoryRole = nextRole
    try {
      window.localStorage.setItem(STORAGE_KEY, nextRole)
    } catch {
      // Ignore storage access errors in restricted environments
    }
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event(ROLE_EVENT))
    }
  }, [])

  // Fetch the logged-in Supabase user's profile on page load & auth changes
  React.useEffect(() => {
    let isMounted = true
    const supabase = createClient()

    async function syncAuthProfile() {
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser()

        if (!isMounted) return

        if (!user) {
          setUserProfile(null)
          return
        }

        let profileRow = null
        const byId = await supabase
          .from("profiles")
          .select("*")
          .eq("id", user.id)
          .maybeSingle()

        if (!byId.error && byId.data) {
          profileRow = byId.data
        } else if (user.email) {
          const byEmail = await supabase
            .from("profiles")
            .select("*")
            .eq("email", user.email)
            .maybeSingle()
          if (!byEmail.error && byEmail.data) {
            profileRow = byEmail.data
          }
        }

        if (!isMounted) return

        let bankName =
          profileRow?.bank_name ||
          profileRow?.institution ||
          profileRow?.banks?.name ||
          null

        const bankId = profileRow?.bank_id ?? null

        if (!bankName && bankId) {
          const bankRes = await supabase
            .from("banks")
            .select("name")
            .eq("id", bankId)
            .maybeSingle()
          if (!bankRes.error && bankRes.data?.name) {
            bankName = bankRes.data.name
          }
        }

        if (!isMounted) return

        const resolvedRole = normalizeProfileRole(profileRow?.role)
        const nextProfile = {
          id: user.id,
          email: profileRow?.email || user.email || "",
          fullName:
            profileRow?.full_name ||
            profileRow?.name ||
            user.user_metadata?.full_name ||
            user.email?.split("@")[0] ||
            "User",
          role: resolvedRole,
          bankId,
          bankName,
        }

        setUserProfile(nextProfile)

        if (resolvedRole) {
          setRole(resolvedRole)
        }
      } catch {
        // Keep current role fallback if profile fetch fails
      }
    }

    syncAuthProfile()

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!session?.user) {
        setUserProfile(null)
        return
      }
      syncAuthProfile()
    })

    return () => {
      isMounted = false
      subscription?.unsubscribe()
    }
  }, [setRole])

  const roleConfig = React.useMemo(() => {
    const base = ROLES.find((r) => r.id === role) || ROLES[0]
    if (!userProfile || (userProfile.role && userProfile.role !== role)) {
      return base
    }
    return {
      ...base,
      bankId: userProfile.bankId ?? base.bankId,
      institution: userProfile.bankName || base.institution,
    }
  }, [role, userProfile])

  const hasRole = React.useCallback(
    (allowedRoles) => {
      if (!allowedRoles || allowedRoles.length === 0) return true
      return allowedRoles.includes(role)
    },
    [role]
  )

  const value = React.useMemo(
    () => ({
      role,
      setRole,
      roleConfig,
      roles: ROLES,
      hasRole,
      userProfile,
    }),
    [role, setRole, roleConfig, hasRole, userProfile]
  )

  return <RoleContext.Provider value={value}>{children}</RoleContext.Provider>
}

export function useRole() {
  const context = React.useContext(RoleContext)
  if (!context) {
    throw new Error("useRole must be used within a RoleProvider")
  }
  return context
}
