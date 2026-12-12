"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { ShieldAlert } from "lucide-react"
import { useRole } from "@/components/providers/role-provider"
import { ApprovalsView } from "@/components/pages/approvals-view"
import { Card, CardContent } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"

export default function ApprovalsPage() {
  const router = useRouter()
  const { roleKey, isLoadingRole } = useRole()
  const isBankAdmin = roleKey === "bank_admin" || roleKey === "central_admin"

  React.useEffect(() => {
    if (!isLoadingRole && !isBankAdmin) {
      router.push("/dashboard")
    }
  }, [isLoadingRole, isBankAdmin, router])

  if (isLoadingRole) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-40 w-full rounded-xl" />
      </div>
    )
  }

  if (!isBankAdmin) {
    return (
      <Card className="border-destructive/40 bg-destructive/5">
        <CardContent className="flex flex-col items-center justify-center gap-2 py-12 text-center">
          <ShieldAlert className="size-8 text-destructive" />
          <h2 className="text-lg font-semibold">Unauthorized</h2>
          <p className="text-sm text-muted-foreground">
            This page is restricted to administrators. Redirecting to the
            dashboard...
          </p>
        </CardContent>
      </Card>
    )
  }

  return <ApprovalsView />
}
