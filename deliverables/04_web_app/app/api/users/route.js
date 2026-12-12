import { NextResponse } from "next/server"
import { withSession } from "@/lib/server/api"
import { withUser } from "@/lib/server/db"

// GET: users visible to the caller (everyone for the central admin, own bank for a bank admin, self for a bank user).
// password_hash is not even selectable by the database role.
export const GET = withSession(async (session) => {
  const rows = await withUser(session, async (db) =>
    (await db.query(
      `SELECT u.user_id, u.role, u.bank_id, u.full_name, u.email, u.created_at, b.bank_name
         FROM users u LEFT JOIN banks b USING (bank_id) ORDER BY u.user_id`)).rows)
  return NextResponse.json(rows)
})
