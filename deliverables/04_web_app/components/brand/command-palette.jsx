"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { AnimatePresence, motion } from "motion/react"
import { CornerDownLeft, Search } from "lucide-react"
import { cn } from "@/lib/utils"

/**
 * Ctrl/⌘ + K palette: jump to any screen the user may open. Entries are passed already filtered by role.
 * Keyboard: ↑/↓ to move, Enter to open, Escape to close.
 */
export function CommandPalette({ open, onOpenChange, entries }) {
  const router = useRouter()
  const [query, setQuery] = React.useState("")
  const [active, setActive] = React.useState(0)
  const inputRef = React.useRef(null)

  const results = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? entries.filter((e) => `${e.title} ${e.group || ""} ${e.description || ""}`.toLowerCase().includes(q)) : entries
  }, [entries, query])

  React.useEffect(() => {
    if (!open) return
    const id = window.setTimeout(() => inputRef.current?.focus(), 30)
    return () => window.clearTimeout(id)
  }, [open])

  const close = () => {
    onOpenChange(false)
    setQuery("")
    setActive(0)
  }
  const go = (entry) => {
    if (!entry) return
    close()
    router.push(entry.href)
  }
  const onKeyDown = (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((i) => Math.min(i + 1, results.length - 1)) }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)) }
    else if (e.key === "Enter") { e.preventDefault(); go(results[active]) }
    else if (e.key === "Escape") { e.preventDefault(); close() }
  }

  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          className="fixed inset-0 z-50 flex items-start justify-center bg-foreground/20 px-4 pt-[14vh] backdrop-blur-[2px]"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onMouseDown={(e) => { if (e.target === e.currentTarget) close() }}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Go to a screen"
            className="w-full max-w-lg overflow-hidden rounded-2xl border border-border bg-popover shadow-pop"
            initial={{ opacity: 0, scale: 0.98, y: -6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98, y: -6 }}
            transition={{ duration: 0.2 }}
          >
            <div className="flex items-center gap-3 border-b border-border px-4">
              <Search className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => { setQuery(e.target.value); setActive(0) }}
                onKeyDown={onKeyDown}
                placeholder="Go to a screen…"
                aria-label="Search screens"
                className="h-12 w-full bg-transparent text-[15px] outline-none placeholder:text-muted-foreground/80 focus-visible:shadow-none"
              />
              <kbd className="rounded border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">Esc</kbd>
            </div>
            <ul role="listbox" aria-label="Screens" className="max-h-80 overflow-y-auto p-2">
              {results.length === 0 ? (
                <li className="px-3 py-6 text-center text-sm text-muted-foreground">No screen matches “{query}”.</li>
              ) : (
                results.map((entry, i) => {
                  const Icon = entry.icon
                  return (
                    <li key={entry.href} role="option" aria-selected={i === active}>
                      <button
                        type="button"
                        onMouseEnter={() => setActive(i)}
                        onClick={() => go(entry)}
                        className={cn(
                          "flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm transition-colors",
                          i === active ? "bg-accent text-accent-foreground" : "text-foreground/85"
                        )}
                      >
                        {Icon ? <Icon className={cn("size-4 shrink-0", i === active ? "text-primary" : "text-muted-foreground")} strokeWidth={1.75} aria-hidden="true" /> : null}
                        <span className="flex-1">
                          <span className="font-medium">{entry.title}</span>
                          {entry.group ? <span className="ml-2 font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">{entry.group}</span> : null}
                        </span>
                        {i === active ? <CornerDownLeft className="size-3.5 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" /> : null}
                      </button>
                    </li>
                  )
                })
              )}
            </ul>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  )
}
