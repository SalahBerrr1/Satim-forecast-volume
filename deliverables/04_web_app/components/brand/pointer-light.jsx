"use client"

import * as React from "react"

/*
 * Cursor light, everywhere in the app: two soft halos behind the content (a core that follows the pointer closely and a
 * trail that catches up with a delay), plus a spotlight on the card under the pointer (--mx/--my + data-lit).
 * Mouse and pen only; still for touch screens and for people who ask for reduced motion.
 */
const CARD_SELECTOR = '[data-slot="card"], [data-spotlight]'
const CORE_EASE = 0.3
const TRAIL_EASE = 0.075

export function PointerLight() {
  const coreRef = React.useRef(null)
  const trailRef = React.useRef(null)
  const layerRef = React.useRef(null)

  React.useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return
    if (window.matchMedia("(hover: none)").matches) return
    const target = { x: window.innerWidth / 2, y: window.innerHeight / 3 }
    const core = { ...target }
    const trail = { ...target }
    let frame = 0
    let litCard = null
    let lastTarget = null
    const release = () => {
      litCard?.removeAttribute("data-lit")
      litCard = null
    }
    const tick = () => {
      core.x += (target.x - core.x) * CORE_EASE
      core.y += (target.y - core.y) * CORE_EASE
      trail.x += (target.x - trail.x) * TRAIL_EASE
      trail.y += (target.y - trail.y) * TRAIL_EASE
      if (coreRef.current) coreRef.current.style.transform = `translate3d(${core.x}px, ${core.y}px, 0)`
      if (trailRef.current) trailRef.current.style.transform = `translate3d(${trail.x}px, ${trail.y}px, 0)`
      const card = lastTarget?.closest?.(CARD_SELECTOR) ?? null
      if (card !== litCard) {
        release()
        if (card) {
          card.setAttribute("data-lit", "")
          litCard = card
        }
      }
      if (litCard) {
        const rect = litCard.getBoundingClientRect()
        litCard.style.setProperty("--mx", `${target.x - rect.left}px`)
        litCard.style.setProperty("--my", `${target.y - rect.top}px`)
      }
      const settled = Math.abs(target.x - trail.x) < 0.5 && Math.abs(target.y - trail.y) < 0.5
      frame = settled ? 0 : window.requestAnimationFrame(tick)
    }
    const onMove = (event) => {
      if (event.pointerType === "touch") return
      target.x = event.clientX
      target.y = event.clientY
      lastTarget = event.target instanceof Element ? event.target : null
      layerRef.current?.setAttribute("data-on", "")
      if (!frame) frame = window.requestAnimationFrame(tick)
    }
    const onLeave = () => {
      layerRef.current?.removeAttribute("data-on")
      release()
    }
    window.addEventListener("pointermove", onMove, { passive: true })
    document.documentElement.addEventListener("pointerleave", onLeave)
    window.addEventListener("blur", onLeave)
    return () => {
      window.removeEventListener("pointermove", onMove)
      document.documentElement.removeEventListener("pointerleave", onLeave)
      window.removeEventListener("blur", onLeave)
      if (frame) window.cancelAnimationFrame(frame)
      onLeave()
    }
  }, [])

  return (
    <div ref={layerRef} aria-hidden="true" className="ui-cursor-layer">
      <div ref={trailRef} className="ui-cursor-glow ui-cursor-trail" />
      <div ref={coreRef} className="ui-cursor-glow ui-cursor-core" />
    </div>
  )
}
