import { NextResponse } from "next/server"
import { withSession } from "@/lib/server/api"
import { withUser } from "@/lib/server/db"

// GET: banks visible to the user (all for the central admin, own bank otherwise) — RLS policy banks_read.
export const GET = withSession(async (session) => {
  const rows = await withUser(session, async (db) => (await db.query(
      `SELECT b.*, (SELECT u.email FROM users u WHERE u.bank_id = b.bank_id AND u.role = 'bank_admin' ORDER BY u.user_id LIMIT 1) AS admin_email
         FROM banks b ORDER BY b.bank_id`)).rows)
  return NextResponse.json(rows)
})
