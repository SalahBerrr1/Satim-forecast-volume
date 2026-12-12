"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { AnimatePresence, motion, useAnimate } from "motion/react"
import { ArrowRight, CircleAlert, Eye, EyeOff, Loader2, ShieldCheck, Building2, User } from "lucide-react"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { Eyebrow, Handwriting, RisingWords } from "@/components/brand/motion-text"
import { LoginArt } from "@/components/brand/login-art"

// Seeded local demo accounts (deliverables/database/seed.mjs). Buttons only pre-fill the email:
// demo passwords are documented in deliverables/README.md, never shipped in the browser bundle.
const DEMO_LOGIN_ROLES = [
  { id: "Central Admin", label: "Central Admin", scope: "All banks", email: "supervision.centrale@switch-dz.org", icon: ShieldCheck },
  { id: "Bank Admin", label: "Bank Admin", scope: "BNK_01", email: "monetique.admin@bnk01.dz", icon: Building2 },
  { id: "Bank User", label: "Bank User", scope: "BNK_01", email: "switch.ops@bnk01.dz", icon: User },
  { id: "Bank Admin", label: "Bank Admin", scope: "BNK_02", email: "paiements.admin@bnk02.dz", icon: Building2 },
  { id: "Bank User", label: "Bank User", scope: "BNK_02", email: "ebanking.ops@bnk02.dz", icon: User },
]

const EASE = [0.22, 1, 0.36, 1]
const rise = (delay) => ({
  initial: { opacity: 0, y: 14 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.7, delay, ease: EASE },
})

const inputClass =
  "h-12 w-full rounded-lg border bg-card px-4 text-[15px] text-foreground outline-none transition-[border-color,box-shadow] placeholder:text-muted-foreground/70 focus:border-primary focus:ring-[3px] focus:ring-primary/15"

function FieldError({ id, message }) {
  return (
    <AnimatePresence initial={false}>
      {message ? (
        <motion.p
          id={id}
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: "auto" }}
          exit={{ opacity: 0, height: 0 }}
          className="flex items-center gap-1.5 overflow-hidden pt-2 text-[13px] text-destructive"
        >
          <CircleAlert className="size-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
          {message}
        </motion.p>
      ) : null}
    </AnimatePresence>
  )
}

export default function LoginPage() {
  const router = useRouter()
  const [email, setEmail] = React.useState("")
  const [password, setPassword] = React.useState("")
  const [errors, setErrors] = React.useState({})
  const [isLoading, setIsLoading] = React.useState(false)
  const [showPassword, setShowPassword] = React.useState(false)
  const [capsLock, setCapsLock] = React.useState(false)
  const [forgotOpen, setForgotOpen] = React.useState(false)
  const [scope, animate] = useAnimate()
  const passwordRef = React.useRef(null)

  const shake = () => {
    if (scope.current) animate(scope.current, { x: [0, -10, 9, -6, 5, -2, 0] }, { duration: 0.5 })
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    const next = {
      email: email.trim() ? undefined : "Enter your email address.",
      password: password ? undefined : "Enter your password.",
    }
    setErrors(next)
    if (next.email || next.password) return shake()

    setIsLoading(true)
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        setErrors({ root: body?.error || `Sign in failed (${res.status}).` })
        shake()
        return
      }
      toast.success("Signed in")
      router.push("/")
      router.refresh()
    } catch (err) {
      setErrors({ root: err?.message || "Sign in is not possible right now. Try again." })
      shake()
    } finally {
      setIsLoading(false)
    }
  }

  const handleQuickLogin = (demoRole) => {
    setEmail(demoRole.email)
    setPassword("")
    setErrors({})
    // Wait for the email to render, then move straight to the password field.
    requestAnimationFrame(() => passwordRef.current?.focus())
  }

  const onCaps = (e) => setCapsLock(e.getModifierState?.("CapsLock") ?? false)

  return (
    <div className="relative min-h-screen overflow-hidden bg-background text-foreground">
      <LoginArt />

      <header className="relative z-10 mx-auto flex max-w-[1320px] items-center justify-between px-6 py-7 lg:px-12">
        <motion.span {...rise(0)} className="inline-flex items-center gap-2 font-display text-[28px] leading-none tracking-tight">
          <svg aria-hidden="true" viewBox="0 0 28 20" className="h-4 w-6 text-primary" fill="none">
            <path d="M2 16 L8 8 L13 12 L19 4 L26 10" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span>
            satim<span className="text-primary">.</span>
          </span>
        </motion.span>
      </header>

      <main className="relative z-10 mx-auto grid max-w-[1320px] items-center gap-12 px-6 pt-2 pb-16 lg:min-h-[calc(100vh-96px)] lg:grid-cols-[minmax(0,1fr)_minmax(0,480px)] lg:gap-20 lg:px-12 lg:pb-24">
        <section className="max-w-xl lg:pl-4">
          <Eyebrow>Interbank switch · Forecast</Eyebrow>
          <h1 className="mt-6 font-display text-[60px] leading-[0.95] tracking-[-0.02em] sm:text-[84px] lg:text-[100px]">
            <RisingWords text="See the" delay={0.25} />{" "}
            <RisingWords text="peak coming" delay={0.45} className="text-primary italic" />
          </h1>
          <motion.p {...rise(0.9)} className="mt-6 max-w-md text-lg leading-8 text-muted-foreground">
            Hourly transaction volume for the next seven days, per bank and channel, with the events that move it.
          </motion.p>
          <motion.div
            initial={{ scaleX: 0 }}
            animate={{ scaleX: 1 }}
            transition={{ duration: 0.9, delay: 1, ease: EASE }}
            className="mt-10 h-px w-full max-w-md origin-left bg-foreground/15"
          />
          <motion.p {...rise(1.1)} className="mt-4 font-mono text-[11px] tracking-[0.24em] text-muted-foreground uppercase">
            SATIM · Volume forecast workspace
          </motion.p>
          <div className="mt-8 hidden sm:block">
            <Handwriting text="Plan capacity before the rush." delay={1.3} />
          </div>
        </section>

        <motion.section
          initial={{ opacity: 0, y: 24, scale: 0.985 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.8, delay: 0.35, ease: EASE }}
        >
          <div
            ref={scope}
            className="relative rounded-2xl border border-foreground/10 bg-card/90 p-7 shadow-pop backdrop-blur-sm sm:p-9"
          >
            <motion.span
              aria-hidden="true"
              className="absolute -top-px left-10 h-[2px] bg-primary"
              initial={{ width: 0 }}
              animate={{ width: 64 }}
              transition={{ duration: 0.8, delay: 0.9, ease: EASE }}
            />
            <p className="flex items-center gap-3 font-mono text-[11px] tracking-[0.28em] text-primary uppercase">
              Sign in
              <span className="h-px flex-1 bg-foreground/10" />
            </p>

            <form id="login-form" noValidate onSubmit={handleSubmit} className="mt-7 space-y-5">
              <AnimatePresence initial={false}>
                {errors.root ? (
                  <motion.div
                    role="alert"
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    className="overflow-hidden"
                  >
                    <p className="flex items-start gap-2.5 rounded-lg border border-destructive/25 bg-destructive/[0.06] px-4 py-3 text-[13px] leading-5 text-destructive">
                      <CircleAlert className="mt-0.5 size-4 shrink-0" strokeWidth={2} aria-hidden="true" />
                      {errors.root}
                    </p>
                  </motion.div>
                ) : null}
              </AnimatePresence>

              <div>
                <label htmlFor="login-email" className="mb-2 block text-sm font-medium">
                  Email
                </label>
                <input
                  id="login-email"
                  type="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="name@bank.dz"
                  value={email}
                  disabled={isLoading}
                  aria-invalid={Boolean(errors.email)}
                  aria-describedby={errors.email ? "email-error" : undefined}
                  className={cn(inputClass, errors.email ? "border-destructive/70" : "border-foreground/15 hover:border-foreground/30")}
                  onKeyUp={onCaps}
                  onChange={(e) => {
                    setEmail(e.target.value)
                    setErrors((x) => ({ ...x, email: undefined, root: undefined }))
                  }}
                />
                <FieldError id="email-error" message={errors.email} />
              </div>

              <div>
                <div className="mb-2 flex items-baseline justify-between gap-3">
                  <label htmlFor="login-password" className="block text-sm font-medium">
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={() => setForgotOpen((v) => !v)}
                    aria-expanded={forgotOpen}
                    className="text-[13px] font-medium text-primary underline-offset-4 hover:underline"
                  >
                    Forgot password?
                  </button>
                </div>
                <div className="relative">
                  <input
                    ref={passwordRef}
                    id="login-password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    value={password}
                    disabled={isLoading}
                    aria-invalid={Boolean(errors.password)}
                    aria-describedby={errors.password ? "password-error" : undefined}
                    className={cn(inputClass, "pr-14", errors.password ? "border-destructive/70" : "border-foreground/15 hover:border-foreground/30")}
                    onKeyUp={onCaps}
                    onChange={(e) => {
                      setPassword(e.target.value)
                      setErrors((x) => ({ ...x, password: undefined, root: undefined }))
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    aria-pressed={showPassword}
                    className="absolute top-1/2 right-2 grid size-9 -translate-y-1/2 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  >
                    {showPassword ? <EyeOff className="size-4" strokeWidth={1.75} /> : <Eye className="size-4" strokeWidth={1.75} />}
                  </button>
                </div>
                <FieldError id="password-error" message={errors.password} />
                {capsLock ? <p className="pt-2 text-[12px] text-warning">Caps Lock is on.</p> : null}
                <AnimatePresence initial={false}>
                  {forgotOpen ? (
                    <motion.p
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      className="overflow-hidden pt-3 text-[13px] leading-5 text-muted-foreground"
                    >
                      Accounts are managed by the SATIM central administrator. Ask them to reset your password.
                    </motion.p>
                  ) : null}
                </AnimatePresence>
              </div>

              <motion.button
                type="submit"
                disabled={isLoading}
                whileTap={{ scale: 0.985 }}
                className="group inline-flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-primary text-[15px] font-medium text-primary-foreground shadow-glow transition-[filter] hover:brightness-110 disabled:opacity-70"
              >
                {isLoading ? (
                  <>
                    <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                    Signing in…
                  </>
                ) : (
                  <>
                    Sign in
                    <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                  </>
                )}
              </motion.button>
            </form>

            <div className="mt-7">
              <p className="flex items-center gap-3 font-mono text-[10px] tracking-[0.24em] text-muted-foreground uppercase">
                Demo accounts
                <span className="h-px flex-1 bg-foreground/10" />
              </p>
              <ul className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {DEMO_LOGIN_ROLES.map((item) => {
                  const Icon = item.icon
                  const selected = email === item.email
                  return (
                    <li key={item.email} className={item.id === "Central Admin" ? "sm:col-span-2" : undefined}>
                      <button
                        type="button"
                        disabled={isLoading}
                        onClick={() => handleQuickLogin(item)}
                        aria-pressed={selected}
                        title={item.email}
                        className={cn(
                          "flex min-h-11 w-full items-center gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors disabled:opacity-60",
                          selected
                            ? "border-primary/40 bg-primary/10"
                            : "border-foreground/12 hover:border-primary/30 hover:bg-accent/60"
                        )}
                      >
                        <span
                          className={cn(
                            "grid size-7 shrink-0 place-items-center rounded-md",
                            selected ? "bg-primary text-primary-foreground" : "bg-primary/10 text-primary"
                          )}
                        >
                          <Icon className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                        </span>
                        <span className="min-w-0">
                          <span className="block text-[13px] leading-tight font-medium">{item.label}</span>
                          <span className="block font-mono text-[10.5px] leading-tight tracking-wide text-muted-foreground">
                            {item.scope}
                          </span>
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
              <p className="mt-3 text-[12px] leading-5 text-muted-foreground">
                Pick an account to fill in its email, then type its demo password (listed in the project README).
              </p>
            </div>
          </div>
        </motion.section>
      </main>
    </div>
  )
}
