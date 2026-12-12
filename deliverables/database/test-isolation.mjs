// SQL-level isolation and audit test — runs AS the application role "satim_app", exactly like the web app.
// Usage: npm run test:isolation      Everything runs in one transaction that is rolled back at the end.
import pg from "pg";
import { appConfig, loadEnv, ownerConfig } from "./lib.mjs";

const env = loadEnv();
const app = new pg.Client(appConfig(env));
const owner = new pg.Client(ownerConfig(env));
await app.connect(); await owner.connect();
const results = [];
const check = (name, ok, detail = "") => { results.push({ ok, name, detail }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`); };
const as = async (user, role, bank) => {
  await app.query("SELECT set_config('app.user_id', $1, true), set_config('app.role', $2, true), set_config('app.bank_id', $3, true)", [user, role, bank ?? ""]);
};
const one = async (sql, params = []) => (await app.query(sql, params)).rows[0];
const fails = async (sql, params = []) => { await app.query("SAVEPOINT s"); try { await app.query(sql, params); await app.query("RELEASE SAVEPOINT s"); return null; } catch (e) { await app.query("ROLLBACK TO SAVEPOINT s"); return e.message; } };

try {
  const attrs = (await owner.query("SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'satim_app'")).rows[0];
  const owned = (await owner.query("SELECT count(*)::int n FROM pg_tables WHERE schemaname = 'public' AND tableowner = 'satim_app'")).rows[0].n;
  check("satim_app is not superuser, has no BYPASSRLS and owns no table", !attrs.rolsuper && !attrs.rolbypassrls && owned === 0, JSON.stringify({ ...attrs, owned }));
  const truth = (await owner.query(`SELECT count(*) FILTER (WHERE bank_id = 'BNK_02') AS b2_all,
      count(*) FILTER (WHERE bank_id = 'BNK_02' AND visibility = 'organisation_uniquement') AS b2_org,
      count(*) FILTER (WHERE bank_id = 'BNK_02' AND visibility <> 'organisation_uniquement' AND validation_status = 'approuvé') AS b2_public FROM declared_events`)).rows[0];

  await app.query("BEGIN");
  // 1. no session context → nothing
  const anon = await one("SELECT (SELECT count(*) FROM banks)::int b, (SELECT count(*) FROM declared_events)::int d, (SELECT count(*) FROM calendar_events)::int c, (SELECT count(*) FROM users)::int u");
  check("without a session the app role reads no rows", anon.b + anon.d + anon.c + anon.u === 0, JSON.stringify(anon));

  // 2. BNK_01 bank user
  await as("USR_B01_U01", "bank_user", "BNK_01");
  const banks = (await app.query("SELECT bank_id FROM banks")).rows.map((r) => r.bank_id);
  check("BNK_01 user sees only its own bank", banks.length === 1 && banks[0] === "BNK_01", banks.join(","));
  const b2 = await one(`SELECT count(*)::int total, count(*) FILTER (WHERE visibility = 'organisation_uniquement')::int org,
                         count(*) FILTER (WHERE validation_status <> 'approuvé')::int not_approved FROM declared_events WHERE bank_id = 'BNK_02'`);
  check("BNK_01 user cannot read BNK_02 organisation_uniquement events", b2.org === 0, `visible ${b2.org} of ${truth.b2_org}`);
  check("BNK_01 user cannot read BNK_02 pending/rejected declarations", b2.not_approved === 0, `visible ${b2.not_approved}`);
  check("BNK_01 user sees only BNK_02's approved public declarations", b2.total === Number(truth.b2_public), `${b2.total} visible of ${truth.b2_all}`);
  const users = await one("SELECT count(*)::int n FROM users");
  check("BNK_01 user sees only itself in users", users.n === 1, `${users.n}`);
  const audit2 = await one("SELECT count(*)::int n FROM event_audit_log WHERE entity_id = ANY($1)",
                           [(await owner.query("SELECT array_agg(declared_event_id) ids FROM declared_events WHERE bank_id = 'BNK_02' AND visibility = 'organisation_uniquement'")).rows[0].ids]);
  check("BNK_01 user cannot read the audit trail of BNK_02 organisation_uniquement events", audit2.n === 0, `${audit2.n}`);
  const hashErr = await fails("SELECT password_hash FROM users");
  check("password hashes are not readable by the app role", !!hashErr, hashErr?.slice(0, 60));
  const auditErr = await fails("INSERT INTO event_audit_log (entity_type, entity_id, action, actor_user_id) VALUES ('declared_event', 'X', 'CREATE', 'USR_B01_U01')");
  check("the app role cannot write the audit log directly", !!auditErr, auditErr?.slice(0, 60));
  const forgeErr = await fails(`INSERT INTO declared_events (bank_id, created_by, title, event_type, start_datetime, end_datetime, channels_concerned, declared_impact, visibility)
                                VALUES ('BNK_02', 'USR_B01_U01', 'forged', 'promotion commerçant', now(), now() + interval '1 hour', 'MOBILE', 'moyen', 'soumis_validation')`);
  check("BNK_01 user cannot declare an event for BNK_02", !!forgeErr, forgeErr?.slice(0, 60));

  // 3. approval flow with audit trail
  await app.query("SELECT set_config('app.comment', 'isolation test', true)");
  const created = await one(`INSERT INTO declared_events (bank_id, created_by, title, event_type, start_datetime, end_datetime, channels_concerned, declared_impact, visibility)
                             VALUES ('BNK_01', 'USR_B01_U01', 'Test org-only event', 'promotion commerçant', now() + interval '2 days', now() + interval '3 days', 'MOBILE', 'élevé', 'organisation_uniquement')
                             RETURNING declared_event_id, validation_status`);
  check("a bank user can declare an event for its own bank (created pending)", created.validation_status === "en_attente", created.declared_event_id);
  const selfApprove = await app.query("UPDATE declared_events SET validation_status = 'approuvé', validated_by = 'USR_B01_U01', validated_at = now() WHERE declared_event_id = $1", [created.declared_event_id]);
  check("a bank user cannot approve (0 rows updated)", selfApprove.rowCount === 0, `${selfApprove.rowCount}`);
  await as("USR_ADM_00", "central_admin", null);
  const central = await app.query("UPDATE declared_events SET validation_status = 'approuvé' WHERE declared_event_id = $1", [created.declared_event_id]);
  check("the central admin cannot approve an organisation_uniquement event (0 rows)", central.rowCount === 0, `${central.rowCount}`);
  await as("USR_B02_ADM", "bank_admin", "BNK_02");
  const other = await app.query("UPDATE declared_events SET validation_status = 'approuvé' WHERE declared_event_id = $1", [created.declared_event_id]);
  check("another bank's admin cannot approve it (0 rows)", other.rowCount === 0, `${other.rowCount}`);
  await as("USR_B01_ADM", "bank_admin", "BNK_01");
  await app.query("SELECT set_config('app.comment', 'approved in isolation test', true)");
  const ok = await app.query("UPDATE declared_events SET validation_status = 'approuvé', validated_by = 'USR_B01_ADM', validated_at = now() WHERE declared_event_id = $1", [created.declared_event_id]);
  check("the BNK_01 admin approves its own organisation_uniquement event", ok.rowCount === 1, `${ok.rowCount}`);
  const trail = (await app.query("SELECT action, actor_user_id, field_changed, old_value, new_value, comment FROM event_audit_log WHERE entity_id = $1 ORDER BY action_timestamp, audit_id", [created.declared_event_id])).rows;
  check("the trigger wrote CREATE then APPROVE with actor, old/new value and comment",
        trail.length === 2 && trail[0].action === "CREATE" && trail[0].actor_user_id === "USR_B01_U01" && trail[1].action === "APPROVE"
        && trail[1].actor_user_id === "USR_B01_ADM" && trail[1].old_value === "en_attente" && trail[1].new_value === "approuvé" && trail[1].comment === "approved in isolation test",
        JSON.stringify(trail));
  await as("USR_ADM_00", "central_admin", null);
  const all = await one("SELECT count(*)::int n FROM banks");
  check("the central admin sees every bank", all.n === 5, `${all.n}`);
  await app.query("ROLLBACK");
} finally {
  await app.end(); await owner.end();
}
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
