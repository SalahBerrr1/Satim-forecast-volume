import "server-only"

// Server-side client of the live forecasting API (deliverables/03_backend/live_api). The browser never calls it directly.
const BASE = () => (process.env.FORECAST_API_URL || "http://localhost:8010").replace(/\/$/, "")

export async function callForecastApi(path, { method = "GET", body, timeoutMs = 20000 } = {}) {
  const headers = { "Content-Type": "application/json" }
  if (process.env.SERVICE_TOKEN) headers["X-Service-Token"] = process.env.SERVICE_TOKEN
  const res = await fetch(`${BASE()}${path}`, {
    method, headers, body: body ? JSON.stringify(body) : undefined, cache: "no-store", signal: AbortSignal.timeout(timeoutMs),
  })
  const data = await res.json().catch(() => ({}))
  return { ok: res.ok, status: res.status, data }
}

/** Bank a user may forecast: bank staff only their own bank; the central admin any bank (default BNK_01). */
export function forecastBankFor(session, requested) {
  if (session.role === "central_admin") return /^BNK_\d{2}$/.test(requested || "") ? requested : "BNK_01"
  return session.bankId
}

/** Recompute the alerts after an approval / rejection (best effort: the decision itself is already committed). */
export async function refreshAlerts() {
  try {
    await callForecastApi("/alerts/refresh", { method: "POST", timeoutMs: 30000 })
  } catch (error) {
    console.error("alert refresh failed:", error.message)
  }
}
