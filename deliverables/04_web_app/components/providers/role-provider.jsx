"use client"

import * as React from "react"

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
    bankId: null,
    institution: "Your bank",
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
    bankId: null,
    institution: "Your bank",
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

  // Role and bank come from the server-side session (/api/auth/me reads them from the database on every request).
  React.useEffect(() => {
    let isMounted = true
    async function syncSessionProfile() {
      try {
        const res = await fetch("/api/auth/me", { cache: "no-store" })
        if (!isMounted) return
        if (!res.ok) {
          setUserProfile(null)
          setRoleState(DEFAULT_ROLE_ID)
          return
        }
        const { user } = await res.json()
        const resolvedRole = normalizeProfileRole(user?.role) || DEFAULT_ROLE_ID
        setUserProfile({
          id: user.userId,
          email: user.email || "",
          fullName: user.fullName || user.email?.split("@")[0] || "User",
          role: resolvedRole,
          bankId: user.bankId ?? null,
          bankName: user.bankName ?? null,
        })
        setRoleState(resolvedRole)
      } catch {
        if (isMounted) setRoleState(DEFAULT_ROLE_ID)
      } finally {
        if (isMounted) setIsLoadingRole(false)
      }
    }
    syncSessionProfile()
    return () => {
      isMounted = false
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
