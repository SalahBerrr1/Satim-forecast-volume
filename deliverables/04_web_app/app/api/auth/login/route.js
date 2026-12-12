import { NextResponse } from "next/server"
import bcrypt from "bcryptjs"
import { publicQuery } from "@/lib/server/db"
import { SESSION_COOKIE, createSessionToken, sessionCookieOptions } from "@/lib/server/session"

// POST { email, password } → sets the signed httpOnly session cookie. Same answer for unknown email and wrong password.
export async function POST(request) {
  const body = await request.json().catch(() => ({}))
  const email = String(body.email || "").trim().toLowerCase()
  const password = String(body.password || "")
  if (!email || !password) return NextResponse.json({ error: "Email and password are required" }, { status: 400 })
  let user
  try {
    const { rows } = await publicQuery("SELECT * FROM auth_lookup($1)", [email])
    user = rows[0]
  } catch (error) {
    console.error("login lookup failed:", error.message)
    return NextResponse.json({ error: "Database unavailable" }, { status: 503 })
  }
  const ok = user?.password_hash ? await bcrypt.compare(password, user.password_hash) : false
  if (!ok) return NextResponse.json({ error: "Invalid email or password" }, { status: 401 })
  const response = NextResponse.json({ user: { id: user.user_id, role: user.role, bankId: user.bank_id, fullName: user.full_name, email: user.email } })
  response.cookies.set(SESSION_COOKIE, await createSessionToken(user.user_id), sessionCookieOptions())
  return response
}
