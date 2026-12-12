import { NextResponse } from "next/server"
import OpenAI from "openai"
import { jsonError, withSession } from "@/lib/server/api"
import { callForecastApi, forecastBankFor } from "@/lib/server/forecast-api"
import {
  extractBankMention,
  VALID_BANKS,
  VALID_CHANNELS,
  VALID_EVENT_TYPES,
  validateWhatIfScenario,
} from "@/lib/server/whatif-chat-parser"

const RATE_LIMIT_MAX = 10
const RATE_LIMIT_WINDOW_MS = 60_000
const globalRate = globalThis
if (!globalRate.__whatifChatLimiter) {
  globalRate.__whatifChatLimiter = new Map()
}

function checkRateLimit(userId) {
  const now = Date.now()
  const store = globalRate.__whatifChatLimiter
  const entries = (store.get(userId) || []).filter((t) => now - t < RATE_LIMIT_WINDOW_MS)
  if (entries.length >= RATE_LIMIT_MAX) {
    return false
  }
  entries.push(now)
  store.set(userId, entries)
  return true
}

// POST /api/whatif-chat
// Parses a plain-language question into a validated scenario JSON via the configured AI provider.
// Never executes /whatif directly — the user inspects/edits and confirms first.
export const POST = withSession(async (session, request) => {
  if (!checkRateLimit(session.userId)) {
    return jsonError(429, "Rate limit exceeded (10 requests per minute). Please wait a moment.")
  }

  const body = await request.json().catch(() => ({}))
  const message = typeof body?.message === "string" ? body.message.trim() : ""
  if (!message || message.length < 4 || message.length > 600) {
    return jsonError(400, "Please enter a question between 4 and 600 characters.")
  }

  const mentionedBank = extractBankMention(message)
  const requestedBank = typeof body?.bank_id === "string" ? body.bank_id.trim().toUpperCase() : null
  if (session.role !== "central_admin") {
    if (
      (requestedBank && requestedBank !== session.bankId) ||
      (mentionedBank && mentionedBank !== session.bankId)
    ) {
      return jsonError(403, "Bank roles can only simulate scenarios for their own bank.")
    }
  }

  const defaultBank = forecastBankFor(session, requestedBank || mentionedBank)
  let forecastStart = null
  let forecastEnd = null
  try {
    const fc = await callForecastApi(`/forecast?bank_id=${encodeURIComponent(defaultBank)}&channel=MOBILE`)
    if (fc.ok && Array.isArray(fc.data?.forecast) && fc.data.forecast.length > 0) {
      forecastStart = fc.data.forecast[0].time
      forecastEnd = fc.data.forecast[fc.data.forecast.length - 1].time
    }
  } catch {
    return jsonError(503, "Forecast window unavailable: the forecasting backend is not reachable.")
  }

  if (!process.env.AIGRID_API_KEY) {
    return jsonError(503, "AI parser is not configured on this server. Use the manual simulator below.")
  }

  const allowedBanksText =
    session.role === "central_admin" ? VALID_BANKS.join(", ") : session.bankId

  try {
    const client = new OpenAI({
      apiKey: process.env.AIGRID_API_KEY,
      baseURL: "https://app.ai-grid.io/v1",
    })

    const completion = await client.chat.completions.create({
      model: "Qwen/Qwen3.8-27B",
      messages: [
        {
          role: "system",
          content: `You convert a user's plain-language banking traffic question into ONE valid JSON object for a what-if simulation.
Allowed banks: ${allowedBanksText} (default: ${defaultBank}).
Allowed channels (non-empty array): ${VALID_CHANNELS.join(", ")}.
Allowed event_type (exact French string): ${VALID_EVENT_TYPES.join(" | ")}.
Allowed impact_level: low | medium | high.
Forecast window (Africa/Algiers UTC+01:00): from ${forecastStart} to ${forecastEnd}. Both start and end MUST be ISO 8601 strings with +01:00 inside this window, and end MUST be strictly after start.
Return ONLY JSON matching:
{"bank_id":"...","channels":["..."],"event_type":"...","start":"...","end":"...","impact_level":"...","title":"..."}
Never include markdown fences or extra text.`,
        },
        { role: "user", content: message },
      ],
      response_format: { type: "json_object" },
    })

    const rawText = completion.choices?.[0]?.message?.content || ""
    const parsedJson = JSON.parse(rawText)
    const checked = validateWhatIfScenario(parsedJson, {
      session,
      forecastStart,
      forecastEnd,
    })

    if (!checked.ok) {
      return jsonError(checked.status, checked.error)
    }

    return NextResponse.json({
      scenario: checked.scenario,
      forecast_window: { start: forecastStart, end: forecastEnd },
    })
  } catch {
    return jsonError(
      422,
      "Could not turn that question into a valid scenario. Try phrasing with channel, dates inside the 7-day forecast, and event type, or use the manual simulator below."
    )
  }
})
