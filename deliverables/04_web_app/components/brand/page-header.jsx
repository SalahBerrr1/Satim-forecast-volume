"use client"

import { Eyebrow } from "@/components/brand/motion-text"

/** Editorial page header: mono eyebrow with a drawn hairline, serif title, muted description, actions on the right. */
export function PageHeader({ title, emphasis, eyebrow, description, children, badges }) {
  return (
    <section className="mb-8 flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
      <div className="min-w-0 max-w-3xl">
        {eyebrow ? <Eyebrow className="mb-3">{eyebrow}</Eyebrow> : null}
        <h1 className="font-display text-[40px] font-normal leading-[1.05] tracking-[-0.015em] sm:text-[44px]">
          {title}
          {emphasis ? <> <span className="italic text-primary">{emphasis}</span></> : null}
        </h1>
        {badges ? <div className="mt-3 flex flex-wrap items-center gap-2">{badges}</div> : null}
        {description ? <p className="mt-3 max-w-2xl text-[15px] leading-6 text-muted-foreground">{description}</p> : null}
      </div>
      {children ? <div className="flex flex-wrap items-center gap-2">{children}</div> : null}
    </section>
  )
}
