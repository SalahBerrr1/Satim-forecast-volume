"use client"

import * as React from "react"
import { animate, useReducedMotion } from "motion/react"

/** Counts up to `value` once, then follows later changes. Screen readers only get the exact final value. */
export function AnimatedNumber({ value, format = (v) => new Intl.NumberFormat("en-US").format(Math.round(v)) }) {
  const reduce = useReducedMotion()
  const [shown, setShown] = React.useState(reduce ? value : 0)
  const fromRef = React.useRef(reduce ? value : 0)

  React.useEffect(() => {
    if (reduce) return
    const controls = animate(fromRef.current, value, {
      duration: 0.95,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (latest) => setShown(latest),
      onComplete: () => setShown(value),
    })
    fromRef.current = value
    return () => controls.stop()
  }, [value, reduce])

  return (
    <>
      <span aria-hidden="true">{format(reduce ? value : shown)}</span>
      <span className="sr-only">{format(value)}</span>
    </>
  )
}
