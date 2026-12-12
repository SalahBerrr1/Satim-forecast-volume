import assert from "node:assert/strict"
import { validateWhatIfScenario } from "../lib/server/whatif-chat-parser.js"

const windowOpts = {
  forecastStart: "2026-11-01T00:00:00+01:00",
  forecastEnd: "2026-11-07T23:00:00+01:00",
}

const centralSession = { userId: "USR_ADM_00", role: "central_admin", bankId: null }
const bnk1Session = { userId: "USR_B01_U01", role: "bank_user", bankId: "BNK_01" }

// 1. Valid mocked AI output -> valid scenario
const okRes = validateWhatIfScenario(
  {
    bank_id: "BNK_02",
    channels: ["ECOMMERCE", "MOBILE"],
    event_type: "promotion commerçant",
    start: "2026-11-03T08:00:00+01:00",
    end: "2026-11-05T20:00:00+01:00",
    impact_level: "high",
    title: "Merchant promotion",
  },
  { session: centralSession, ...windowOpts }
)
assert.equal(okRes.ok, true)
assert.equal(okRes.scenario.bank_id, "BNK_02")
assert.deepEqual(okRes.scenario.channels, ["ECOMMERCE", "MOBILE"])
console.log("PASS  valid mocked AI scenario -> accepted")

// 2. Malicious / odd AI outputs -> rejected (422)
const badBank = validateWhatIfScenario(
  {
    bank_id: "BNK_01; DROP TABLE alerts",
    channels: ["MOBILE"],
    event_type: "promotion commerçant",
    start: "2026-11-03T08:00:00+01:00",
    end: "2026-11-04T08:00:00+01:00",
    impact_level: "high",
    title: "SQL injection",
  },
  { session: centralSession, ...windowOpts }
)
assert.equal(badBank.ok, false)
assert.equal(badBank.status, 422)

const badEvent = validateWhatIfScenario(
  {
    bank_id: "BNK_01",
    channels: ["MOBILE"],
    event_type: "hack_system",
    start: "2026-11-03T08:00:00+01:00",
    end: "2026-11-04T08:00:00+01:00",
    impact_level: "high",
    title: "Bad event type",
  },
  { session: bnk1Session, ...windowOpts }
)
assert.equal(badEvent.ok, false)
assert.equal(badEvent.status, 422)

const badDates = validateWhatIfScenario(
  {
    bank_id: "BNK_01",
    channels: ["MOBILE"],
    event_type: "campagne de souscription",
    start: "2026-11-05T08:00:00+01:00",
    end: "2026-11-04T08:00:00+01:00",
    impact_level: "medium",
    title: "Reversed dates",
  },
  { session: bnk1Session, ...windowOpts }
)
assert.equal(badDates.ok, false)
assert.equal(badDates.status, 422)
console.log("PASS  malicious/invalid AI payloads -> rejected (422)")

// 3. Bank user asking for another bank -> denied (403)
const crossBank = validateWhatIfScenario(
  {
    bank_id: "BNK_02",
    channels: ["MOBILE"],
    event_type: "campagne de souscription",
    start: "2026-11-03T08:00:00+01:00",
    end: "2026-11-04T08:00:00+01:00",
    impact_level: "high",
    title: "Cross-bank attempt",
  },
  { session: bnk1Session, ...windowOpts }
)
assert.equal(crossBank.ok, false)
assert.equal(crossBank.status, 403)
console.log("PASS  BNK_01 user asking for BNK_02 -> denied (403)")
console.log("\n3/3 whatif-chat parser checks passed")
