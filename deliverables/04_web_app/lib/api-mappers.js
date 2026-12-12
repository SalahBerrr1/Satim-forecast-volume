function capitalize(value, fallback = "") {
  if (!value || typeof value !== "string") return fallback
  const trimmed = value.trim()
  if (!trimmed) return fallback
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1).toLowerCase()
}

const dateTimeFmt = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
})

const shortDateFmt = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "2-digit",
})

function formatForecastLabel(rawTime) {
  if (!rawTime) return "—"
  const str = String(rawTime)
  const parsed = new Date(str)
  if (Number.isNaN(parsed.getTime())) {
    return str
  }
  const hasTimeComponent = str.includes("T") || str.includes(":")
  return hasTimeComponent ? dateTimeFmt.format(parsed) : shortDateFmt.format(parsed)
}

/**
 * Normalizes the `/api/forecast` response into the array shape expected by Recharts:
 * { date, rawTime, historical, forecast, lower_bound, upper_bound }
 */
export function normalizeForecastData(payload) {
  if (!payload) return []

  if (Array.isArray(payload)) {
    return payload.map((item) => ({
      date: item.date || formatForecastLabel(item.time),
      rawTime: item.time || item.date || "",
      historical: item.historical ?? null,
      forecast: item.forecast ?? null,
      lower_bound: item.lower_bound ?? null,
      upper_bound: item.upper_bound ?? null,
    }))
  }

  const historicalRaw = Array.isArray(payload.historical) ? payload.historical : []
  const forecastRaw = Array.isArray(payload.forecast) ? payload.forecast : []

  const historicalPoints = historicalRaw.map((item) => ({
    date: item.date || formatForecastLabel(item.time),
    rawTime: item.time || item.date || "",
    historical: item.volume ?? item.historical ?? null,
    forecast: null,
    lower_bound: null,
    upper_bound: null,
  }))

  const forecastPoints = forecastRaw.map((item) => ({
    date: item.date || formatForecastLabel(item.time),
    rawTime: item.time || item.date || "",
    historical: null,
    forecast: item.volume ?? item.forecast ?? null,
    lower_bound: item.lower_bound ?? null,
    upper_bound: item.upper_bound ?? null,
    normal: item.normal ?? null,
    expected_peak: Boolean(item.expected_peak),
    peak_probability: item.peak_probability ?? null,
    horizon_h: item.horizon_h ?? null,
  }))

  // Bridge the last historical point to the forecast line for visual continuity
  if (historicalPoints.length > 0 && forecastPoints.length > 0) {
    const lastHistorical = historicalPoints[historicalPoints.length - 1]
    if (lastHistorical.historical != null) {
      historicalPoints[historicalPoints.length - 1] = {
        ...lastHistorical,
        forecast: lastHistorical.historical,
        lower_bound: lastHistorical.historical,
        upper_bound: lastHistorical.historical,
      }
    }
  }

  return [...historicalPoints, ...forecastPoints]
}

function toIsoDateOnly(value) {
  if (!value) return ""
  const str = String(value).trim()
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
    return str.slice(0, 10)
  }
  const parsed = new Date(str)
  if (Number.isNaN(parsed.getTime())) return ""
  return parsed.toISOString().slice(0, 10)
}

function extractTimeHHmm(value) {
  if (!value) return ""
  const str = String(value).trim()
  const match = str.match(/[T ](\d{2}:\d{2})/)
  if (match) return match[1]
  return ""
}

/**
 * Normalizes a row from `/api/events` (Supabase snake_case or camelCase)
 */
export function normalizeEvent(row) {
  if (!row || typeof row !== "object") return null

  const rawStart = row.start_time ?? row.start_date ?? row.startDate ?? row.date
  const rawEnd = row.end_time ?? row.end_date ?? row.endDate

  const startDate = toIsoDateOnly(rawStart)
  const endDate = toIsoDateOnly(rawEnd) || startDate
  const startTime = extractTimeHHmm(rawStart)
  const endTime = extractTimeHHmm(rawEnd)
  const impact = capitalize(row.impact ?? row.expected_impact, "Medium")
  const category = capitalize(row.category ?? row.event_type ?? row.type, "Commercial")
  const status = capitalize(row.status, "Pending")

  return {
    id: String(row.id ?? ""),
    kind: row.kind ?? null,
    title: row.title || row.name || "Untitled Event",
    category,
    startDate,
    endDate,
    startTime,
    endTime,
    rawStartTime: rawStart ? String(rawStart) : null,
    rawEndTime: rawEnd ? String(rawEnd) : null,
    channels: row.channels ?? row.channels_concerned ?? "",
    status,
    impact,
    expectedLift: row.expected_lift ?? row.expectedLift ?? "",
    bankId: row.bank_id ?? row.bankId ?? null,
    institution: row.institution ?? row.bank_name ?? null,
  }
}

export function normalizeEventsList(payload) {
  if (!Array.isArray(payload)) return []
  return payload.map(normalizeEvent).filter(Boolean)
}

function formatAlertTimestamp(raw) {
  if (!raw) return null
  const str = String(raw)
  const parsed = new Date(str)
  if (Number.isNaN(parsed.getTime())) return str
  return dateTimeFmt.format(parsed)
}

/**
 * Normalizes a row from `/api/alerts` (Supabase snake_case or camelCase)
 */
export function normalizeAlert(row) {
  if (!row || typeof row !== "object") return null

  const severity = capitalize(row.severity, "Low")

  const detailText = row.message || row.detail || row.description || ""
  const titleText = row.title || (detailText.toUpperCase().startsWith("REMINDER:") ? "Escalation Reminder" : "Volume Alert")
  const isReminder = Boolean(
    row.is_reminder ||
      row.type === "reminder" ||
      detailText.toUpperCase().startsWith("REMINDER:") ||
      titleText.toUpperCase().startsWith("REMINDER:")
  )

  const acknowledged = Boolean(
    row.is_acknowledged ?? row.acknowledged ?? row.status === "acknowledged"
  )

  return {
    id: String(row.id ?? ""),
    alertType: row.alert_type || null,
    severity: ["High", "Medium", "Low"].includes(severity) ? severity : "Low",
    title: titleText,
    detail: detailText,
    reason: row.reason || null,
    isReminder,
    bankId: row.bank_id ?? row.bankId ?? null,
    institution: row.institution || row.bank_name || null,
    channel: row.channel || row.category || null,
    deviation: row.deviation || null,
    forecastP50: row.forecast_p50 ?? null,
    forecastP90: row.forecast_p90 ?? null,
    normalLevel: row.normal_level ?? null,
    peakHour: row.peak_hour || null,
    incidentScope: row.incident_scope || null,
    incidentEnd: row.incident_end || null,
    timestamp: formatAlertTimestamp(row.timestamp ?? row.created_at),
    acknowledged,
    is_acknowledged: acknowledged,
  }
}

export function normalizeAlertsList(payload) {
  if (!Array.isArray(payload)) return []
  return payload.map(normalizeAlert).filter(Boolean)
}
