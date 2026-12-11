"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import {
  Landmark,
  Loader2,
  LogIn,
  ShieldCheck,
  Building2,
  User,
} from "lucide-react"
import { toast } from "sonner"
import { createClient } from "@/lib/supabase/client"
import { useRole } from "@/components/providers/role-provider"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"

const DEMO_LOGIN_ROLES = [
  {
    id: "Central Admin",
    label: "Login as Central Admin",
    email: "admin@satim.dz",
    password: "123123",
    icon: ShieldCheck,
  },
  {
    id: "Bank Admin",
    label: "Login as Bank Admin",
    email: "admin@bna.dz",
    password: "123123",
    icon: Building2,
  },
  {
    id: "Bank User",
    label: "Login as Bank User",
    email: "user@bna.dz",
    password: "123123",
    icon: User,
  },
]

export default function LoginPage() {
  const router = useRouter()
  const { setRole } = useRole()
  const [email, setEmail] = React.useState("")
  const [password, setPassword] = React.useState("")
  const [error, setError] = React.useState(null)
  const [isLoading, setIsLoading] = React.useState(false)
  const [activeDemoRole, setActiveDemoRole] = React.useState(null)

  const signInAndRedirect = async ({
    targetEmail,
    targetPassword,
    targetRole = null,
  }) => {
    setError(null)
    setIsLoading(true)
    if (targetRole) setActiveDemoRole(targetRole)

    try {
      const supabase = createClient()
      const { error: signInError } = await supabase.auth.signInWithPassword({
        email: targetEmail.trim(),
        password: targetPassword,
      })

      if (signInError) {
        setError(signInError.message)
        toast.error("Sign in failed", {
          description: signInError.message,
        })
        return
      }

      if (targetRole) {
        setRole(targetRole)
      }

      toast.success(
        targetRole ? `Signed in as ${targetRole}` : "Signed in successfully"
      )
      router.push("/")
      router.refresh()
    } catch (err) {
      const message = err?.message || "An unexpected error occurred."
      setError(message)
      toast.error("Sign in failed", { description: message })
    } finally {
      setIsLoading(false)
      setActiveDemoRole(null)
    }
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    await signInAndRedirect({
      targetEmail: email,
      targetPassword: password,
    })
  }

  const handleQuickLogin = async (demoRole) => {
    await signInAndRedirect({
      targetEmail: demoRole.email,
      targetPassword: demoRole.password,
      targetRole: demoRole.id,
    })
  }

  return (
    <div className="flex min-h-screen w-full items-center justify-center bg-muted/30 px-4 py-12">
      <Card className="w-full max-w-md">
        <CardHeader className="space-y-2 text-center">
          <div className="mx-auto flex size-10 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-xs">
            <Landmark className="size-5" />
          </div>
          <CardTitle className="text-xl">Sign in to SITAM FinTech</CardTitle>
          <CardDescription>
            Choose a quick demo persona or sign in with your credentials.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-5">
          {error && (
            <div
              role="alert"
              className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </div>
          )}

          {/* Demo Quick-Login Buttons */}
          <div className="space-y-2">
            <p className="text-xs font-medium text-muted-foreground">
              Demo Quick Login
            </p>
            <div className="grid gap-2">
              {DEMO_LOGIN_ROLES.map((item) => {
                const Icon = item.icon
                const isThisLoading = isLoading && activeDemoRole === item.id
                return (
                  <Button
                    key={item.id}
                    type="button"
                    variant={item.id === "Central Admin" ? "default" : "outline"}
                    className="w-full justify-start gap-2"
                    disabled={isLoading}
                    onClick={() => handleQuickLogin(item)}
                  >
                    {isThisLoading ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <Icon className="size-4" />
                    )}
                    <span>{item.label}</span>
                  </Button>
                )
              })}
            </div>
          </div>

          <div className="relative flex items-center justify-center">
            <Separator />
            <span className="absolute bg-card px-2 text-[11px] text-muted-foreground uppercase">
              or email &amp; password
            </span>
          </div>

          <form id="login-form" onSubmit={handleSubmit} className="space-y-4">
            <div className="grid gap-1.5">
              <Label htmlFor="login-email">Email</Label>
              <Input
                id="login-email"
                type="email"
                autoComplete="email"
                placeholder="admin@satim.dz"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                disabled={isLoading}
              />
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="login-password">Password</Label>
              <Input
                id="login-password"
                type="password"
                autoComplete="current-password"
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                disabled={isLoading}
              />
            </div>
          </form>
        </CardContent>

        <CardFooter className="flex flex-col gap-3">
          <Button
            type="submit"
            form="login-form"
            variant="secondary"
            className="w-full gap-1.5"
            disabled={isLoading}
          >
            {isLoading && !activeDemoRole ? (
              <>
                <Loader2 className="size-4 animate-spin" />
                Signing in...
              </>
            ) : (
              <>
                <LogIn className="size-4" />
                Sign In with Email
              </>
            )}
          </Button>
        </CardFooter>
      </Card>
    </div>
  )
}
