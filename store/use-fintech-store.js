"use client"

import { create } from "zustand"

export const useFintechStore = create((set) => ({
  alerts: [],

  setAlerts: (alerts) =>
    set({
      alerts: Array.isArray(alerts) ? alerts : [],
    }),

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
}))
