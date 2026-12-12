// Load the synthetic dataset into the local database and create the demo logins (re-runnable: it resets the tables).
// Usage: npm run seed      (needs migrations applied; reads deliverables/.env)   ·   node seed.mjs --if-empty  (only when empty)
// Demo users = the 16 users of users.csv (1 central admin; per bank: 1 bank admin + 2 bank users).
// Passwords are hashed with bcrypt; their values come from DEMO_PASSWORD_CENTRAL / DEMO_PASSWORD_BANK_ADMIN /
// DEMO_PASSWORD_BANK_USER in deliverables/.env (documented in deliverables/README.md) — never from this file.
import bcrypt from "bcryptjs";
import pg from "pg";
import { loadEnv, ownerConfig, readCsv } from "./lib.mjs";

const env = loadEnv();
const pw = {
  central_admin: process.env.DEMO_PASSWORD_CENTRAL,
  bank_admin: process.env.DEMO_PASSWORD_BANK_ADMIN,
  bank_user: process.env.DEMO_PASSWORD_BANK_USER,
};
for (const [k, v] of Object.entries(pw)) if (!v) throw new Error(`demo password for ${k} missing in deliverables/.env`);

const ROLE = { administrateur_central: "central_admin", administrateur_banque: "bank_admin", utilisateur_banque: "bank_user" };
const client = new pg.Client(ownerConfig(env));
await client.connect();

async function insertRows(table, rows, cols) {
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200);
    const params = [];
    const values = chunk.map((r) => "(" + cols.map((c) => { params.push(r[c]); return `$${params.length}`; }).join(",") + ")");
    await client.query(`INSERT INTO ${table} (${cols.join(",")}) VALUES ${values.join(",")}`, params);
  }
}

// --if-empty (used by docker compose): keep an existing demo database instead of resetting it on every start
if (process.argv.includes("--if-empty")) {
  const { rows } = await client.query("SELECT count(*)::int AS n FROM users");
  if (rows[0].n > 0) { console.log(`seed skipped: database already has ${rows[0].n} users (run npm run seed to reset)`); await client.end(); process.exit(0); }
}

try {
  await client.query("BEGIN");
  await client.query("ALTER TABLE declared_events DISABLE TRIGGER trg_audit_declared");
  await client.query("ALTER TABLE calendar_events DISABLE TRIGGER trg_audit_calendar");
  await client.query("TRUNCATE alerts, settings, event_audit_log, declared_events, calendar_events, users, banks RESTART IDENTITY CASCADE");

  const banks = readCsv("banks").map((b) => ({
    bank_id: b.bank_id, bank_name: b.bank_name, bank_type: b.bank_type, card_network: b.card_network,
    estimated_active_cards: b.estimated_active_cards, gab_count: b.gab_count, tpe_count: b.tpe_count, branch_count: b.branch_count,
    capacity_tx_per_hour: b.capacity_tx_per_hour, primary_regions: b.primary_regions, launch_tpe: b.launch_TPE, launch_gab: b.launch_GAB,
    launch_ecommerce: b.launch_ECOMMERCE, launch_mobile: b.launch_MOBILE, launch_guichet: b.launch_GUICHET,
  }));
  await insertRows("banks", banks, Object.keys(banks[0]));

  const hashes = {};
  for (const [role, value] of Object.entries(pw)) hashes[role] = await bcrypt.hash(value, 10);
  const users = readCsv("users").map((u) => {
    const role = ROLE[u.role];
    if (!role) throw new Error(`unknown role ${u.role}`);
    return { user_id: u.user_id, role, bank_id: role === "central_admin" ? null : u.bank_id, full_name: u.full_name,
             email: u.email.toLowerCase(), password_hash: hashes[role], created_at: u.created_at };
  });
  await insertRows("users", users, Object.keys(users[0]));

  const cal = readCsv("calendar_events");
  await insertRows("calendar_events", cal, ["event_id", "title", "category", "start_datetime", "end_datetime", "scope", "channels_concerned",
    "expected_impact", "description", "source", "validation_status", "confidence_level", "responsible_user"]);
  const dec = readCsv("declared_events");
  await insertRows("declared_events", dec, ["declared_event_id", "bank_id", "created_by", "title", "event_type", "start_datetime", "end_datetime",
    "channels_concerned", "declared_impact", "description", "declared_at", "visibility", "validation_status", "validated_by", "validated_at"]);
  const audit = readCsv("event_audit_log");
  await insertRows("event_audit_log", audit, ["audit_id", "entity_type", "entity_id", "action", "actor_user_id", "action_timestamp",
    "field_changed", "old_value", "new_value", "comment"]);

  await client.query("SELECT setval('declared_event_seq', (SELECT max(substring(declared_event_id from 5)::int) FROM declared_events))");
  await client.query("SELECT setval('audit_seq', (SELECT max(substring(audit_id from 5)::int) FROM event_audit_log))");
  await client.query(`INSERT INTO settings (bank_id, key, value) VALUES
      (NULL, 'peak_alert', '{"wording": "expected volume peak", "source": "models_final/manifest.json peak_alert"}'::jsonb),
      (NULL, 'capacity_watch', '{"share_of_capacity": 0.8, "compares": "bank-wide P90 forecast vs capacity_tx_per_hour"}'::jsonb)`);
  await client.query("ALTER TABLE declared_events ENABLE TRIGGER trg_audit_declared");
  await client.query("ALTER TABLE calendar_events ENABLE TRIGGER trg_audit_calendar");
  await client.query("COMMIT");

  const counts = await client.query(`SELECT (SELECT count(*) FROM banks) banks, (SELECT count(*) FROM users) users,
      (SELECT count(*) FROM calendar_events) calendar_events, (SELECT count(*) FROM declared_events) declared_events,
      (SELECT count(*) FROM event_audit_log) audit_rows, (SELECT count(*) FROM users WHERE password_hash LIKE '$2%') bcrypt_hashed`);
  console.log("seeded:", counts.rows[0]);
} catch (e) {
  await client.query("ROLLBACK");
  throw e;
} finally {
  await client.end();
}
