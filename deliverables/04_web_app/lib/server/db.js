import "server-only"
import pg from "pg"

// One pool per server process. DATABASE_URL points at the restricted role "satim_app"
// (no superuser, no BYPASSRLS, owns no table), so PostgreSQL Row Level Security always applies.
const globalForPg = globalThis
const pool =
  globalForPg.__satimPool ||
  new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 10, idleTimeoutMillis: 30_000 })
if (process.env.NODE_ENV !== "production") globalForPg.__satimPool = pool

/**
 * Run `fn(client)` in a transaction whose PostgreSQL session context identifies the signed-in user.
 * set_config(..., true) is SET LOCAL: the values disappear at COMMIT/ROLLBACK, so they can never leak
 * into another request that reuses the pooled connection. Every RLS policy reads these values.
 */
export async function withUser(session, fn, { comment = null } = {}) {
  if (!session?.userId) throw new Error("withUser requires a session")
  const client = await pool.connect()
  try {
    await client.query("BEGIN")
    await client.query(
      "SELECT set_config('app.user_id', $1, true), set_config('app.role', $2, true), set_config('app.bank_id', $3, true), set_config('app.comment', $4, true)",
      [session.userId, session.role, session.bankId ?? "", comment ?? ""]
    )
    const result = await fn(client)
    await client.query("COMMIT")
    return result
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {})
    throw error
  } finally {
    client.release()
  }
}

/** Queries that must run before a session exists (login) go through SECURITY DEFINER functions only. */
export async function publicQuery(text, params) {
  return pool.query(text, params)
}
