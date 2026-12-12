"use client"

import { MotionConfig } from "motion/react"
import { PointerLight } from "@/components/brand/pointer-light"

/** House motion settings for every animation (follows the user's reduced-motion setting) + the global cursor light. */
export function AppProviders({ children }) {
  return (
    <MotionConfig reducedMotion="user" transition={{ ease: [0.22, 1, 0.36, 1], duration: 0.4 }}>
      <PointerLight />
      {children}
    </MotionConfig>
  )
}

/** Light <-> dark, persisted, applied on <html> (class "dark" for Tailwind + data-theme). */
export function toggleTheme() {
  const next = document.documentElement.classList.contains("dark") ? "light" : "dark"
  document.documentElement.classList.toggle("dark", next === "dark")
  document.documentElement.dataset.theme = next
  try {
    localStorage.setItem("ui.theme", next)
  } catch {
    /* private mode */
  }
  return next
}
