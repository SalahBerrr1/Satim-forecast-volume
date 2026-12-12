// Apply the SQL migrations in order (re-runnable). Usage: npm run migrate
// 1. creates / updates the application role "satim_app" (LOGIN, NOSUPERUSER, NOBYPASSRLS, NOCREATEDB, NOCREATEROLE)
//    with the password from APP_DB_PASSWORD — the password never appears in a committed file;
// 2. applies every migrations/*.sql not yet recorded in schema_migrations, each in its own transaction;
//    all migrations are idempotent, so `npm run migrate -- --all` safely re-applies them.
import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { HERE, loadEnv, ownerConfig } from "./lib.mjs";

const env = loadEnv();
const client = new pg.Client(ownerConfig(env));
const reapply = process.argv.includes("--all");
const quote = (s) => "'" + String(s).replace(/'/g, "''") + "'";

await client.connect();
try {
  await client.query(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'satim_app') THEN
        CREATE ROLE satim_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;
      END IF;
    END $$;`);
  await client.query(`ALTER ROLE satim_app WITH LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD ${quote(env.appPassword)}`);
  await client.query("CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");

  const dir = path.join(HERE, "migrations");
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const done = new Set((await client.query("SELECT version FROM schema_migrations")).rows.map((r) => r.version));
  for (const f of files) {
    if (done.has(f) && !reapply) { console.log(`= ${f} (already applied)`); continue; }
    await client.query("BEGIN");
    try {
      await client.query(fs.readFileSync(path.join(dir, f), "utf8"));
      await client.query("INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT (version) DO UPDATE SET applied_at = now()", [f]);
      await client.query("COMMIT");
      console.log(`+ ${f}`);
    } catch (e) {
      await client.query("ROLLBACK");
      throw new Error(`${f}: ${e.message}`);
    }
  }
  const r = await client.query("SELECT rolsuper, rolbypassrls, rolcreatedb, rolcreaterole FROM pg_roles WHERE rolname = 'satim_app'");
  const owners = await client.query("SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public' AND tableowner = 'satim_app'");
  console.log("satim_app:", r.rows[0], "· tables owned by satim_app:", owners.rows[0].n);
} finally {
  await client.end();
}
