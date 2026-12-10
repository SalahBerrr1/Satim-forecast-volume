"use client"

import { create } from "zustand"
import { MOCK_FORECAST_DATA } from "@/lib/mock-forecast-data"

export const INITIAL_EVENTS = [
  {
    id: "EVT-104",
    title: "Year-End National Holiday",
    category: "Holiday",
    startDate: "2026-12-25",
    endDate: "2026-12-26",
    status: "Scheduled",
    impact: "High",
    expectedLift: "+28%",
  },
  {
    id: "EVT-105",
    title: "Winter Retail Mega Sale",
    category: "Commercial",
    startDate: "2026-12-18",
    endDate: "2026-12-21",
    status: "Scheduled",
    impact: "High",
    expectedLift: "+24%",
  },
  {
    id: "EVT-106",
    title: "Continental Cup Final",
    category: "Sports",
    startDate: "2026-12-14",
    endDate: "2026-12-14",
    status: "Scheduled",
    impact: "Medium",
    expectedLift: "+15%",
  },
  {
    id: "EVT-107",
    title: "Mid-Month Payroll & E-Commerce Peak",
    category: "Commercial",
    startDate: "2026-12-10",
    endDate: "2026-12-12",
    status: "Active",
    impact: "High",
    expectedLift: "+19%",
  },
  {
    id: "EVT-108",
    title: "Regional Marathon Weekend",
    category: "Sports",
    startDate: "2026-12-05",
    endDate: "2026-12-06",
    status: "Completed",
    impact: "Low",
    expectedLift: "+8%",
  },
]

export const INITIAL_ALERTS = [
  {
    id: "ALT-904",
    severity: "High",
    title: "Instant Payment Volume Exceeded +18% Upper Bound",
    institution: "Atlas Commercial Bank",
    channel: "Instant Rails",
    deviation: "+18.4%",
    timestamp: "8 mins ago",
    detail:
      "Observed throughput hit 1,420 tx/s against a forecasted upper bound of 1,200 tx/s during the midday clearing window.",
    acknowledged: false,
  },
  {
    id: "ALT-903",
    severity: "High",
    title: "RTGS Liquidity Buffer Approaching Critical Threshold",
    institution: "Central Clearing Authority",
    channel: "RTGS Settlement",
    deviation: "+15.2%",
    timestamp: "24 mins ago",
    detail:
      "Net settlement demand is outpacing the intraday model projection ahead of the 15:00 treasury cutoff.",
    acknowledged: false,
  },
  {
    id: "ALT-902",
    severity: "Medium",
    title: "ACH Batch Clearing Queue Trending Above Baseline",
    institution: "Meridian Retail Bank",
    channel: "ACH Batch",
    deviation: "+9.4%",
    timestamp: "47 mins ago",
    detail:
      "Afternoon payroll file submissions are arriving earlier than expected, elevating processing load within the warning band.",
    acknowledged: false,
  },
  {
    id: "ALT-901",
    severity: "Medium",
    title: "Card Acquiring Spike Detected in Retail Segment",
    institution: "Atlas Commercial Bank",
    channel: "Card Network",
    deviation: "+7.8%",
    timestamp: "1 hour ago",
    detail:
      "POS authorization volume is elevated relative to historical Thursday baselines; monitor for sustained surge.",
    acknowledged: false,
  },
  {
    id: "ALT-898",
    severity: "Low",
    title: "Daily Volume Forecast Model Retrained Successfully",
    institution: "Central Clearing Authority",
    channel: "Forecast Engine",
    deviation: "MAPE 1.6%",
    timestamp: "2 hours ago",
    detail:
      "Rolling 30-day seasonal weights updated with no anomalies detected during backtesting.",
    acknowledged: true,
  },
]

const CATEGORY_DEFAULTS = {
  Holiday: { impact: "High", expectedLift: "+20%" },
  Commercial: { impact: "High", expectedLift: "+20%" },
  Sports: { impact: "Medium", expectedLift: "+14%" },
}

function applyHighImpactForecastBump(data, multiplier = 1.2) {
  return data.map((point) => {
    // Only adjust future forecast points (keep historical actuals & handoff anchor unchanged)
    if (point.forecast == null || point.historical != null) {
      return point
    }

    return {
      ...point,
      forecast: Math.round(point.forecast * multiplier),
      lower_bound:
        point.lower_bound != null
          ? Math.round(point.lower_bound * multiplier)
          : null,
      upper_bound:
        point.upper_bound != null
          ? Math.round(point.upper_bound * multiplier)
          : null,
    }
  })
}

export const useFintechStore = create((set, get) => ({
  events: INITIAL_EVENTS,
  alerts: INITIAL_ALERTS,
  forecastData: MOCK_FORECAST_DATA,
  lastRecalculatedEvent: null,

  /**
   * Simulates a forecast recalculation:
   * Adds +20% to forecast numbers (forecast, lower_bound, upper_bound) when impact is 'High'.
   */
  recalculateForecast: (event) => {
    if (!event || event.impact !== "High") {
      return false
    }

    set((state) => ({
      forecastData: applyHighImpactForecastBump(state.forecastData, 1.2),
      lastRecalculatedEvent: event.title,
    }))

    return true
  },

  /**
   * Declares a new event in global state, recalculates forecast if impact is 'High',
   * and automatically pushes an alert: 'Expected Volume Peak due to [Event Name]'.
   */
  declareEvent: ({ title, category, startDate, endDate, impact, institution }) => {
    const state = get()
    const defaults = CATEGORY_DEFAULTS[category] || CATEGORY_DEFAULTS.Holiday
    const resolvedImpact = impact || defaults.impact
    const resolvedLift =
      resolvedImpact === "High"
        ? "+20%"
        : resolvedImpact === "Medium"
          ? "+12%"
          : "+6%"

    const nextEventNumber = 104 + state.events.length + 1
    const newEvent = {
      id: `EVT-${nextEventNumber}`,
      title: title.trim(),
      category,
      startDate,
      endDate,
      status: "Scheduled",
      impact: resolvedImpact,
      expectedLift: resolvedLift,
    }

    const nextAlertNumber = 904 + state.alerts.length + 1
    const newAlert = {
      id: `ALT-${nextAlertNumber}`,
      severity: resolvedImpact === "High" ? "High" : "Medium",
      title: `Expected Volume Peak due to ${newEvent.title}`,
      institution: institution || "Atlas Commercial Bank",
      channel: `${category} Driver`,
      deviation: resolvedLift,
      timestamp: "Just now",
      detail:
        resolvedImpact === "High"
          ? `Forecast volume was recalculated (+20%) following the high-impact ${category.toLowerCase()} event scheduled for ${startDate}${endDate && endDate !== startDate ? ` to ${endDate}` : ""}.`
          : `New ${category.toLowerCase()} event scheduled for ${startDate}${endDate && endDate !== startDate ? ` to ${endDate}` : ""}. Monitor clearing rails for elevated volume.`,
      acknowledged: false,
    }

    set((prev) => ({
      events: [newEvent, ...prev.events],
      alerts: [newAlert, ...prev.alerts],
    }))

    const recalculated = get().recalculateForecast(newEvent)

    return {
      event: newEvent,
      alert: newAlert,
      recalculated,
    }
  },

  acknowledgeAlert: (alertId) =>
    set((state) => ({
      alerts: state.alerts.map((item) =>
        item.id === alertId ? { ...item, acknowledged: true } : item
      ),
    })),

  acknowledgeAllAlerts: () =>
    set((state) => ({
      alerts: state.alerts.map((item) => ({ ...item, acknowledged: true })),
    })),

  resetForecast: () =>
    set({
      forecastData: MOCK_FORECAST_DATA,
      lastRecalculatedEvent: null,
    }),
}))
