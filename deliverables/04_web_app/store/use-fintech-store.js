"use client"

import { create } from "zustand"

export const useFintechStore = create((set) => ({
  alerts: [],
  eventsRefreshKey: 0,
  isForecastMode: false,
  // In-memory session events (resets automatically on page refresh)
  sessionEvents: [],

  addSessionEvent: (event) =>
    set((state) => ({
      sessionEvents: event ? [event, ...state.sessionEvents] : state.sessionEvents,
    })),

  removeSessionEvent: (eventId) =>
    set((state) => ({
      sessionEvents: state.sessionEvents.filter((e) => e.id !== eventId),
    })),

  clearSessionEvents: () =>
    set({
      sessionEvents: [],
    }),

  setForecastMode: (isForecastMode) =>
    set({
      isForecastMode: Boolean(isForecastMode),
    }),

  toggleForecastMode: () =>
    set((state) => ({
      isForecastMode: !state.isForecastMode,
    })),

  setAlerts: (alerts) =>
    set({
      alerts: Array.isArray(alerts) ? alerts : [],
    }),

  acknowledgeAlert: (alertId) =>
    set((state) => ({
      alerts: state.alerts.map((item) =>
        item.id === alertId
          ? { ...item, acknowledged: true, is_acknowledged: true }
          : item
      ),
    })),

  acknowledgeAllAlerts: () =>
    set((state) => ({
      alerts: state.alerts.map((item) => ({
        ...item,
        acknowledged: true,
        is_acknowledged: true,
      })),
    })),

  triggerEventsRefresh: () =>
    set((state) => ({
      eventsRefreshKey: state.eventsRefreshKey + 1,
    })),
}))
