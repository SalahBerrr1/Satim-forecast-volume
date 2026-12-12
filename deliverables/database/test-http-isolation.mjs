// HTTP-level isolation and approval test against the running web app (npm run build && npm run start, or npm run dev).
// Usage: node test-http-isolation.mjs [baseUrl]      (default http://localhost:3000; reads demo passwords from deliverables/.env)
// The test declares one event and approves it; it removes nothing, so run `npm run seed` afterwards for a clean demo.
import pg from "pg";
import { loadEnv, ownerConfig } from "./lib.mjs";

const BASE = process.argv[2] || "http://localhost:3000";
const env = loadEnv();
const owner = new pg.Client(ownerConfig(env));
await owner.connect();
const results = [];
const check = (name, ok, detail = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`); };

async function login(email, password) {
  const res = await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password }) });
  const cookie = (res.headers.get("set-cookie") || "").split(";")[0];
  return { status: res.status, cookie };
}
const api = async (cookie, path, init = {}) => {
  const res = await fetch(`${BASE}${path}`, { ...init, headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}), ...(init.headers || {}) } });
  let body = null; try { body = await res.json(); } catch { /* non-JSON */ }
  return { status: res.status, body };
};

try {
  const b2org = (await owner.query("SELECT declared_event_id FROM declared_events WHERE bank_id = 'BNK_02' AND visibility = 'organisation_uniquement' ORDER BY 1")).rows.map((r) => r.declared_event_id);
  const b2pending = (await owner.query("SELECT declared_event_id FROM declared_events WHERE bank_id = 'BNK_02' AND validation_status <> 'approuvé' ORDER BY 1")).rows.map((r) => r.declared_event_id);

  const anon = await api(null, "/api/events");
  check("no session → /api/events answers 401", anon.status === 401, `${anon.status}`);
  const bad = await login("switch.ops@bnk01.dz", "wrong-password");
  check("wrong password → 401", bad.status === 401, `${bad.status}`);

  const u1 = await login("switch.ops@bnk01.dz", process.env.DEMO_PASSWORD_BANK_USER);
  check("BNK_01 bank user signs in (httpOnly session cookie)", u1.status === 200 && u1.cookie.startsWith("satim_session="), `${u1.status}`);
  const ev = await api(u1.cookie, "/api/events");
  const banksSeen = [...new Set(ev.body.filter((e) => e.kind === "declared").map((e) => e.bank_id))].sort();
  const leaked = ev.body.filter((e) => e.kind === "declared" && e.bank_id !== "BNK_01" && (e.visibility === "organisation_uniquement" || e.status !== "approved"));
  check("BNK_01 user's /api/events contains no other bank's organisation_uniquement or unapproved event", leaked.length === 0, `banks seen ${banksSeen.join(",")}; leaked ${leaked.length}`);
  for (const id of [b2org[0], b2pending[0]]) {
    const direct = await api(u1.cookie, `/api/events/${id}`);
    check(`direct call /api/events/${id} (BNK_02 confidential) → 404 for BNK_01`, direct.status === 404, `${direct.status}`);
  }
  const banks = await api(u1.cookie, "/api/banks");
  check("BNK_01 user's /api/banks returns only BNK_01", banks.body.length === 1 && banks.body[0].bank_id === "BNK_01", banks.body.map((b) => b.bank_id).join(","));
  const users = await api(u1.cookie, "/api/users");
  check("BNK_01 user's /api/users returns only itself, without password hashes", users.body.length === 1 && !("password_hash" in users.body[0]), `${users.body.length}`);
  const forged = await api(u1.cookie, "/api/events", { method: "POST", body: JSON.stringify({ title: "forged", start_time: "2026-12-20T10:00:00+01:00", impact: "high", channels: ["MOBILE"], bank_id: "BNK_02" }) });
  check("a bank_id sent by the browser is ignored: the event is created for the user's own bank, pending", forged.status === 201 && forged.body.bank_id === "BNK_01" && forged.body.validation_status === "en_attente", `${forged.status} ${forged.body?.bank_id}`);

  const created = await api(u1.cookie, "/api/events", { method: "POST", body: JSON.stringify({
    title: "HTTP test — bank-only campaign", category: "campagne de souscription", start_time: "2026-12-21T09:00:00+01:00", end_time: "2026-12-22T18:00:00+01:00",
    impact: "high", channels: ["MOBILE", "ECOMMERCE"], visibility: "organisation_uniquement" }) });
  check("BNK_01 user declares a bank-only event (pending)", created.status === 201 && created.body.status === "pending", created.body?.id);
  const selfApprove = await api(u1.cookie, `/api/events/${created.body.id}/decision`, { method: "POST", body: JSON.stringify({ decision: "approve" }) });
  check("the bank user cannot approve it", selfApprove.status === 403, `${selfApprove.status}`);

  const c = await login("supervision.centrale@switch-dz.org", process.env.DEMO_PASSWORD_CENTRAL);
  const central = await api(c.cookie, `/api/events/${created.body.id}/decision`, { method: "POST", body: JSON.stringify({ decision: "approve" }) });
  check("the central admin cannot approve a bank-only event (RLS)", central.status === 404, `${central.status}`);
  const cBanks = await api(c.cookie, "/api/banks");
  check("the central admin sees all 5 banks", cBanks.body.length === 5, `${cBanks.body.length}`);

  const a2 = await login("paiements.admin@bnk02.dz", process.env.DEMO_PASSWORD_BANK_ADMIN);
  const other = await api(a2.cookie, `/api/events/${created.body.id}/decision`, { method: "POST", body: JSON.stringify({ decision: "approve" }) });
  check("the BNK_02 admin cannot approve (or even see) it", other.status === 404, `${other.status}`);

  const a1 = await login("monetique.admin@bnk01.dz", process.env.DEMO_PASSWORD_BANK_ADMIN);
  const ok = await api(a1.cookie, `/api/events/${created.body.id}/decision`, { method: "POST", body: JSON.stringify({ decision: "approve", comment: "approved in HTTP test" }) });
  check("the BNK_01 admin approves it", ok.status === 200 && ok.body.status === "approved", `${ok.status}`);
  const detail = await api(a1.cookie, `/api/events/${created.body.id}`);
  const actions = detail.body.audit.map((r) => `${r.action}:${r.actor_user_id}`);
  check("the audit trail shows CREATE by the user and APPROVE by the BNK_01 admin with the comment",
        actions[0] === "CREATE:USR_B01_U01" && actions.at(-1) === "APPROVE:USR_B01_ADM" && detail.body.audit.at(-1).comment === "approved in HTTP test", actions.join(" → "));

  const forecast = await api(u1.cookie, "/api/forecast?channel=MOBILE&bank_id=BNK_02");
  if (forecast.status === 200) {
    check("/api/forecast serves the user's OWN bank from the saved models (a bank_id for another bank is ignored)",
          forecast.body.bank_id === "BNK_01" && forecast.body.forecast.length === 168, `${forecast.body.bank_id} · ${forecast.body.forecast.length} h`);
  } else {
    check("/api/forecast answers an explicit 'forecast unavailable' when the backend is down (no invented numbers)", forecast.status === 503, `${forecast.status}`);
  }
  const alerts = await api(u1.cookie, "/api/alerts");
  const foreign = alerts.body.filter((a) => a.bank_id !== "BNK_01");
  check("BNK_01 user's /api/alerts contains only BNK_01 alerts", alerts.status === 200 && foreign.length === 0, `${alerts.body.length} alerts, ${foreign.length} foreign`);
  const whatif = await api(u1.cookie, "/api/whatif", { method: "POST", body: JSON.stringify({ channels: ["MOBILE"], start_datetime: "2026-11-03T08:00:00+01:00",
    end_datetime: "2026-11-04T22:00:00+01:00", event_type: "campagne de souscription", impact: "high", bank_id: "BNK_02" }) });
  if (whatif.status === 200) {
    const ch = whatif.body.channels[0];
    check("/api/whatif runs for the user's own bank and an approved high-impact event raises the forecast",
          whatif.body.bank_id === "BNK_01" && ch.p50_sum_with_event > ch.p50_sum_current, `${whatif.body.bank_id} ${ch.change_pct}%`);
  } else {
    check("/api/whatif answers 503 when the backend is down", whatif.status === 503, `${whatif.status}`);
  }
} finally {
  await owner.end();
}
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
