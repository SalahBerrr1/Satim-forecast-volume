import { z } from "zod"

export const VALID_BANKS = ["BNK_01", "BNK_02", "BNK_03", "BNK_04", "BNK_05"]
export const VALID_CHANNELS = ["GAB", "MOBILE", "ECOMMERCE", "TPE", "GUICHET"]
export const VALID_EVENT_TYPES = [
  "promotion commerçant",
  "campagne de souscription",
  "campagne de factures",
  "tranche AADL",
  "mise en service d'un service numérique",
  "maintenance ou incident planifié",
  "billetterie en ligne",
]

const IMPACT_ALIASES = {
  low: "low",
  faible: "low",
  medium: "medium",
  moyen: "medium",
  high: "high",
  "élevé": "high",
  eleve: "high",
}

const scenarioSchema = z.object({
  bank_id: z.string().trim(),
  channels: z.array(z.string().trim().toUpperCase()).min(1),
  event_type: z.string().trim(),
  start: z.string().trim().min(10),
  end: z.string().trim().min(10),
  impact_level: z.string().trim(),
  title: z.string().trim().min(2).max(160),
})

/**
 * Strictly validates an AI-parsed what-if scenario against known dataset entities,
 * the active 168 h forecast window, and session bank ownership. Never executes anything.
 */
export function validateWhatIfScenario(
  rawObj,
  { session, forecastStart, forecastEnd }
) {
  if (!session?.role) {
    return { ok: false, status: 401, error: "Not signed in" }
  }

  const parsed = scenarioSchema.safeParse(rawObj)
  if (!parsed.success) {
    return {
      ok: false,
      status: 422,
      error: "AI response did not match the required scenario schema.",
    }
  }

  const data = parsed.data
  const bankId = data.bank_id.toUpperCase()
  if (!VALID_BANKS.includes(bankId)) {
    return { ok: false, status: 422, error: `Unknown bank_id: ${data.bank_id}` }
  }

  if (session.role !== "central_admin" && bankId !== session.bankId) {
    return {
      ok: false,
      status: 403,
      error: "Bank roles can only simulate scenarios for their own bank.",
    }
  }

  const channels = [...new Set(data.channels)].filter((c) =>
    VALID_CHANNELS.includes(c)
  )
  if (channels.length === 0) {
    return { ok: false, status: 422, error: "No valid channel specified." }
  }

  if (!VALID_EVENT_TYPES.includes(data.event_type)) {
    return {
      ok: false,
      status: 422,
      error: `Unsupported event_type: ${data.event_type}`,
    }
  }

  const impact = IMPACT_ALIASES[data.impact_level.toLowerCase()]
  if (!impact) {
    return {
      ok: false,
      status: 422,
      error: `Invalid impact_level: ${data.impact_level}`,
    }
  }

  const startMs = Date.parse(data.start)
  const endMs = Date.parse(data.end)
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
    return {
      ok: false,
      status: 422,
      error: "Scenario end time must be strictly after start time.",
    }
  }

  if (forecastStart && forecastEnd) {
    const winStartMs = Date.parse(forecastStart)
    const winEndMs = Date.parse(forecastEnd)
    if (
      !Number.isNaN(winStartMs) &&
      !Number.isNaN(winEndMs) &&
      (startMs < winStartMs || endMs > winEndMs + 3_600_000)
    ) {
      return {
        ok: false,
        status: 422,
        error: "Scenario dates must fall within the 7-day forecast window.",
      }
    }
  }

  return {
    ok: true,
    scenario: {
      bank_id: bankId,
      channels,
      event_type: data.event_type,
      start: data.start,
      end: data.end,
      impact_level: impact,
      title: data.title,
    },
  }
}

export function extractBankMention(text) {
  const m = String(text || "").match(/\b(BNK_0[1-5])\b/i)
  return m ? m[1].toUpperCase() : null
}
