"use client"

import * as React from "react"
import { createClient } from "@/lib/supabase/client"

export const ROLES = [
  {
    id: "Central Admin",
    key: "central_admin",
    label: "Central Admin",
    shortLabel: "Central",
    scope: "Global Network",
    bankId: null,
    institution: "SATIM Central",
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
    key: "bank_admin",
    label: "Bank Admin",
    shortLabel: "Bank Admin",
    scope: "Institution",
    bankId: "11111111-1111-1111-1111-111111111111",
    institution: "BNA Bank",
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
    key: "bank_user",
    label: "Bank User",
    shortLabel: "Analyst",
    scope: "Operations",
    bankId: "11111111-1111-1111-1111-111111111111",
    institution: "BNA Bank",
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

const DEFAULT_ROLE_ID = "Bank User"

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
  const [role, setRoleState] = React.useState(DEFAULT_ROLE_ID)
  const [userProfile, setUserProfile] = React.useState(null)
  const [isLoadingRole, setIsLoadingRole] = React.useState(true)

  // Strictly derive role and bank from the authenticated Supabase session + profiles table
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
          setRoleState(DEFAULT_ROLE_ID)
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

        const resolvedRole =
          normalizeProfileRole(profileRow?.role) || DEFAULT_ROLE_ID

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
        setRoleState(resolvedRole)
      } catch {
        if (isMounted) {
          setRoleState(DEFAULT_ROLE_ID)
        }
      } finally {
        if (isMounted) {
          setIsLoadingRole(false)
        }
      }
    }

    syncAuthProfile()

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!session?.user) {
        setUserProfile(null)
        setRoleState(DEFAULT_ROLE_ID)
        setIsLoadingRole(false)
        return
      }
      syncAuthProfile()
    })

    return () => {
      isMounted = false
      subscription?.unsubscribe()
    }
  }, [])

  const roleConfig = React.useMemo(() => {
    const base = ROLES.find((r) => r.id === role) || ROLES[2]
    if (!userProfile) {
      return base
    }
    return {
      ...base,
      bankId: userProfile.bankId ?? base.bankId,
      institution: userProfile.bankName || base.institution,
    }
  }, [role, userProfile])

  const roleKey = roleConfig.key

  const hasRole = React.useCallback(
    (allowedRoles) => {
      if (!allowedRoles || allowedRoles.length === 0) return true
      return allowedRoles.some((allowed) => {
        if (allowed === role || allowed === roleKey) return true
        return normalizeProfileRole(allowed) === role
      })
    },
    [role, roleKey]
  )

  const value = React.useMemo(
    () => ({
      role,
      roleKey,
      roleConfig,
      roles: ROLES,
      hasRole,
      userProfile,
      isLoadingRole,
    }),
    [role, roleKey, roleConfig, hasRole, userProfile, isLoadingRole]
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
