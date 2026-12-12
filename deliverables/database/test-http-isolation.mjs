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
  const anonGlobal = await api(null, "/api/explain/global");
  check("no session → /api/explain/global answers 401", anonGlobal.status === 401, `${anonGlobal.status}`);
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

  // Isolation checks for explain, capacity-countdown, and event impact replay
  const explainTs = forecast.status === 200 ? forecast.body.forecast[0]?.time : "2026-11-01T00:00:00+01:00";
  const explain = await api(u1.cookie, `/api/explain?bank_id=BNK_02&channel=MOBILE&ts=${encodeURIComponent(explainTs)}`);
  if (explain.status === 200) {
    check("/api/explain serves only the user's own bank (a bank_id for BNK_02 is ignored)",
          explain.body.bank_id === "BNK_01" && Array.isArray(explain.body.factors) && explain.body.factors.length >= 3,
          `${explain.body.bank_id} · ${explain.body.factors.length} factors`);
  } else {
    check("/api/explain answers 503 when the backend is down", explain.status === 503, `${explain.status}`);
  }

  const countdown = await api(u1.cookie, "/api/capacity-countdown?bank_id=BNK_02");
  if (countdown.status === 200) {
    check("/api/capacity-countdown returns only BNK_01 for BNK_01 user",
          Array.isArray(countdown.body.banks) && countdown.body.banks.length === 1 && countdown.body.banks[0].bank_id === "BNK_01",
          countdown.body.banks.map((b) => b.bank_id).join(","));
  } else {
    check("/api/capacity-countdown answers 503 when the backend is down", countdown.status === 503, `${countdown.status}`);
  }

  const b2Approved = (await owner.query("SELECT declared_event_id FROM declared_events WHERE bank_id = 'BNK_02' AND validation_status = 'approuvé' ORDER BY 1 LIMIT 1")).rows[0]?.declared_event_id;
  if (b2Approved) {
    const foreignReplay = await api(u1.cookie, `/api/events/${b2Approved}/replay`);
    check(`BNK_01 user cannot get event replay /api/events/${b2Approved}/replay (BNK_02) → 404`,
          foreignReplay.status === 404, `${foreignReplay.status}`);
  }

  // Isolation checks for Features A-E: trust, stress, anomaly alerts, brief, whatif-chat
  const trustRes = await api(u1.cookie, "/api/trust?bank_id=BNK_02");
  if (trustRes.status === 200) {
    check("/api/trust returns only BNK_01 for BNK_01 user (bank_id=BNK_02 ignored)",
          trustRes.body.banks?.length === 1 && trustRes.body.banks[0].bank_id === "BNK_01",
          trustRes.body.banks?.map((b) => b.bank_id).join(","));
  } else {
    check("/api/trust answers 503 when the backend is down", trustRes.status === 503, `${trustRes.status}`);
  }

  const stressRes = await api(u1.cookie, "/api/stress?bank_id=BNK_02");
  if (stressRes.status === 200) {
    check("/api/stress returns only BNK_01 for BNK_01 user (bank_id=BNK_02 ignored)",
          stressRes.body.banks?.length === 1 && stressRes.body.banks[0].bank_id === "BNK_01",
          stressRes.body.banks?.map((b) => b.bank_id).join(","));
  } else {
    check("/api/stress answers 503 when the backend is down", stressRes.status === 503, `${stressRes.status}`);
  }

  const injectedAnom = (await owner.query(
    `INSERT INTO alerts (bank_id, channel, alert_type, priority, horizon_h, peak_hour, forecast_p50, forecast_p90, normal_level, message, reason, suggested_action)
     VALUES ('BNK_02', 'MOBILE', 'unexpected drop', 'high', 0, '2026-10-31T20:00:00+01:00', 800, 950, 120, 'HTTP isolation test anomaly BNK_02', 'test', 'test')
     RETURNING alert_id`
  )).rows[0].alert_id;
  try {
    const u1Alerts = await api(u1.cookie, "/api/alerts");
    const sawB2Anom = (u1Alerts.body || []).some((a) => String(a.id) === String(injectedAnom) || a.bank_id !== "BNK_01");
    check("BNK_01 user cannot see BNK_02 anomaly alerts", u1Alerts.status === 200 && !sawB2Anom, `saw foreign=${sawB2Anom}`);
    const impactForeignIncident = await api(u1.cookie, `/api/outage-impact?incident_id=${injectedAnom}`);
    check("BNK_01 user cannot read /api/outage-impact for BNK_02 incident_id → 404", impactForeignIncident.status === 404, `${impactForeignIncident.status}`);
  } finally {
    await owner.query("DELETE FROM alerts WHERE alert_id = $1", [injectedAnom]);
  }

  const briefRes = await api(u1.cookie, "/api/brief");
  const briefForeign = [
    ...(briefRes.body?.trust_scores || []),
    ...(briefRes.body?.capacity_risks || []),
    ...(briefRes.body?.open_alerts || []),
  ].filter((x) => x.bank_id && x.bank_id !== "BNK_01");
  check("BNK_01 user's /api/brief contains only BNK_01 data and cannot send brief",
        briefRes.status === 200 && briefRes.body?.scope === "BNK_01" && briefRes.body?.can_send_brief === false && briefForeign.length === 0,
        `scope=${briefRes.body?.scope}, foreign=${briefForeign.length}`);
  const briefSendDenied = await api(u1.cookie, "/api/brief/send", { method: "POST", body: JSON.stringify({ summary: "forged" }) });
  check("BNK_01 user cannot POST /api/brief/send → 403", briefSendDenied.status === 403, `${briefSendDenied.status}`);

  const chatCross = await api(u1.cookie, "/api/whatif-chat", {
    method: "POST",
    body: JSON.stringify({ message: "Run a promotion for BNK_02 on MOBILE tomorrow", bank_id: "BNK_02" }),
  });
  check("BNK_01 user cannot run /api/whatif-chat for BNK_02 → 403", chatCross.status === 403, `${chatCross.status}`);

  const maintForeign = await api(u1.cookie, "/api/maintenance-advice?bank_id=BNK_02&channel=MOBILE");
  check("BNK_01 user cannot read /api/maintenance-advice for BNK_02 → 403", maintForeign.status === 403, `${maintForeign.status}`);

  const impactForeignBank = await api(
    u1.cookie,
    "/api/outage-impact?bank_id=BNK_02&start=2026-10-31T18:00:00%2B01:00&end=2026-10-31T20:00:00%2B01:00"
  );
  check("BNK_01 user cannot read /api/outage-impact for BNK_02 bank_id → 403", impactForeignBank.status === 403, `${impactForeignBank.status}`);

  const notifyDenied = await api(u1.cookie, "/api/capacity-countdown/notify", { method: "POST" });
  check("BNK_01 user cannot POST /api/capacity-countdown/notify → 403", notifyDenied.status === 403, `${notifyDenied.status}`);
} finally {
  await owner.end();
}
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
