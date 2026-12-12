"use client"

import * as React from "react"
import { Gauge } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"

const nf = new Intl.NumberFormat("en-US")
const WATCH_SHARE = 0.8 // a capacity watch is raised from 80 % of capacity_tx_per_hour (settings: capacity_watch)

/**
 * Capacity watch — the ONLY place where capacity wording is used: it compares the highest P90 forecast shown on screen
 * with the bank's capacity_tx_per_hour from the database. Anywhere else a high forecast is an "expected volume peak".
 */
export function CapacityWatchCard({ peakP90 = 0, hasForecast = false }) {
  const [bank, setBank] = React.useState(null)
  const [state, setState] = React.useState("loading")

  React.useEffect(() => {
    let alive = true
    fetch("/api/banks", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows) => {
        if (!alive) return
        if (Array.isArray(rows) && rows.length === 1) {
          setBank(rows[0])
          setState("ready")
        } else setState(rows?.length > 1 ? "network" : "unavailable")
      })
      .catch(() => alive && setState("unavailable"))
    return () => {
      alive = false
    }
  }, [])

  const capacity = Number(bank?.capacity_tx_per_hour) || 0
  const share = capacity > 0 && hasForecast ? peakP90 / capacity : 0
  const watch = share >= WATCH_SHARE

  return (
    <Card className="flex flex-col justify-between">
      <CardHeader className="flex flex-row items-start justify-between gap-2 pb-3">
        <div className="flex items-center gap-2.5">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
            <Gauge className="size-4" />
          </div>
          <div>
            <CardTitle className="text-sm font-semibold">Capacity watch</CardTitle>
            <CardDescription className="text-xs">Highest P90 forecast compared with the bank&apos;s capacity_tx_per_hour</CardDescription>
          </div>
        </div>
        <Badge variant={watch ? "destructive" : "outline"} className="text-[11px]">
          {!hasForecast ? "Awaiting forecast" : state !== "ready" ? "Select a bank" : watch ? "Capacity watch" : "Below 80 %"}
        </Badge>
      </CardHeader>
      <CardContent className="space-y-2 text-xs text-muted-foreground">
        {state === "network" && <p>The central view covers several banks: the capacity watch is computed per bank by the forecasting backend.</p>}
        {state === "unavailable" && <p>Bank capacity unavailable.</p>}
        {state === "ready" && (
          <>
            <p>
              {bank.bank_name}: capacity <strong className="text-foreground">{nf.format(capacity)}</strong> tx/h
              {hasForecast && (
                <>
                  {" "}· highest P90 shown <strong className="text-foreground">{nf.format(Math.round(peakP90))}</strong> tx/h
                  {" "}(<strong className="text-foreground">{Math.round(share * 100)} %</strong> of capacity)
                </>
              )}
            </p>
            <p>The chart shows one channel; the bank-wide check (sum of channel P90s) is done by the backend&apos;s capacity alerts.</p>
          </>
        )}
      </CardContent>
    </Card>
  )
}
