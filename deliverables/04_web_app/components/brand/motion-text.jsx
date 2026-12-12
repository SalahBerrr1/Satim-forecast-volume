"use client"

import { motion, useReducedMotion } from "motion/react"

const EASE = [0.22, 1, 0.36, 1]

/** Each letter rises out of a soft blur, one after another. The full text stays available to screen readers. */
export function RisingWords({ text, delay = 0, className = "" }) {
  const reduce = useReducedMotion()
  if (reduce) return <span className={className}>{text}</span>
  return (
    <span className={`relative inline-block ${className}`}>
      <span className="sr-only">{text}</span>
      {Array.from(text).map((char, index) => (
        <motion.span
          key={`${char}-${index}`}
          aria-hidden="true"
          className="inline-block"
          initial={{ opacity: 0, y: "45%", filter: "blur(8px)" }}
          animate={{ opacity: 1, y: "0%", filter: "blur(0px)" }}
          transition={{ duration: 0.75, delay: delay + index * 0.045, ease: EASE }}
        >
          {char === " " ? " " : char}
        </motion.span>
      ))}
    </span>
  )
}

/** A handwritten line revealed left to right like a pen, then underlined. One per screen at most. */
export function Handwriting({ text, delay = 0, className = "" }) {
  return (
    <div className={`relative inline-block ${className}`}>
      <motion.p
        className="font-script text-[38px] leading-none text-primary"
        style={{ rotate: -3 }}
        initial={{ clipPath: "inset(-20% 100% -20% 0)" }}
        animate={{ clipPath: "inset(-20% 0% -20% 0)" }}
        transition={{ duration: 1.8, delay, ease: [0.45, 0.05, 0.55, 0.95] }}
      >
        {text}
      </motion.p>
      <svg aria-hidden="true" viewBox="0 0 300 24" className="absolute -bottom-5 left-[18%] h-6 w-[72%]" fill="none">
        <motion.path
          d="M4 16 C 60 6, 120 20, 180 11 S 270 6, 296 12"
          stroke="currentColor"
          className="text-primary/70"
          strokeWidth="2"
          strokeLinecap="round"
          initial={{ pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 0.9, delay: delay + 1.6, ease: "easeInOut" }}
        />
      </svg>
    </div>
  )
}

/** Mono uppercase label preceded by a hairline that draws itself: "— SECTION". */
export function Eyebrow({ children, className = "" }) {
  return (
    <motion.p
      initial={{ opacity: 0, x: -6 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: 0.5, ease: EASE }}
      className={`flex items-center gap-3 font-mono text-[11px] font-medium uppercase tracking-[0.26em] text-primary ${className}`}
    >
      <motion.span
        aria-hidden="true"
        className="h-px bg-primary/60"
        initial={{ width: 0 }}
        animate={{ width: 28 }}
        transition={{ duration: 0.6, ease: EASE }}
      />
      {children}
    </motion.p>
  )
}
