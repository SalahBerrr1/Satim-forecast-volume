"use client"

import { motion } from "motion/react"

/*
 * Background line art of the login page, drawn in one hairline stroke:
 * an hourly transaction-volume curve with its forecast band and a marked peak,
 * the capacity line it must stay under, and a payment card sketched in the corner.
 * Decorative only (aria-hidden).
 */

const draw = (delay, duration = 1.6) => ({
  initial: { pathLength: 0, opacity: 0 },
  animate: { pathLength: 1, opacity: 1 },
  transition: {
    pathLength: { duration, delay, ease: [0.65, 0, 0.35, 1] },
    opacity: { duration: 0.2, delay },
  },
})

// Two daily cycles, the second one with a peak (e.g. salary day).
const CURVE =
  "M0 760 C 80 760 110 700 170 690 S 260 740 320 730 S 420 640 480 620 S 560 700 640 705 S 740 560 800 470 S 880 600 960 640 S 1080 700 1180 690 S 1320 650 1440 660"
const BAND_UPPER =
  "M0 730 C 80 730 110 665 170 655 S 260 705 320 695 S 420 600 480 580 S 560 665 640 670 S 740 515 800 420 S 880 560 960 605 S 1080 668 1180 655 S 1320 615 1440 625"

export function LoginArt() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden text-primary">
      <div
        className="absolute inset-0 opacity-60"
        style={{
          backgroundImage:
            "linear-gradient(color-mix(in oklab, var(--primary) 6%, transparent) 1px, transparent 1px), linear-gradient(90deg, color-mix(in oklab, var(--primary) 6%, transparent) 1px, transparent 1px)",
          backgroundSize: "88px 88px",
          maskImage: "radial-gradient(ellipse 70% 60% at 30% 40%, black, transparent 80%)",
          WebkitMaskImage: "radial-gradient(ellipse 70% 60% at 30% 40%, black, transparent 80%)",
        }}
      />

      <svg className="absolute inset-0 h-full w-full" viewBox="0 0 1440 900" preserveAspectRatio="xMinYMax slice" fill="none">
        <g stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeOpacity="0.3">
          {/* Corner brackets around the headline */}
          <motion.path d="M96 150 V112 H152" {...draw(0.1, 0.7)} />
          <motion.path d="M560 112 H616 V150" {...draw(0.2, 0.7)} />

          {/* Capacity line */}
          <motion.path d="M0 400 H1440" strokeDasharray="3 9" {...draw(0.4, 2)} />

          <g transform="translate(0 110)">
          {/* Forecast band (upper edge) and the volume curve */}
          <motion.path d={BAND_UPPER} strokeDasharray="2 7" {...draw(0.9, 2.4)} />
          <motion.path d={CURVE} strokeOpacity="0.55" strokeWidth="1.6" {...draw(0.6, 2.4)} />

          {/* Peak marker */}
          <motion.circle
            cx="800"
            cy="470"
            r="7"
            strokeOpacity="0.8"
            initial={{ scale: 0, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ delay: 2.4, duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
            style={{ transformOrigin: "800px 470px" }}
          />
          <motion.path d="M800 455 V420" strokeOpacity="0.5" {...draw(2.6, 0.4)} />
          </g>
        </g>

        {/* Payment card, top right */}
        <g stroke="currentColor" strokeWidth="1.2" strokeOpacity="0.22" strokeLinecap="round">
          <motion.rect x="1150" y="90" width="230" height="146" rx="16" {...draw(1.2, 1.6)} />
          <motion.rect x="1176" y="130" width="36" height="28" rx="5" {...draw(1.8, 0.8)} />
          <motion.path d="M1176 196 H1236 M1250 196 H1310" {...draw(2.1, 0.8)} />
        </g>
      </svg>
    </div>
  )
}
