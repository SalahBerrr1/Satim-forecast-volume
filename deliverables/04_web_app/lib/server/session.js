import "server-only"
import { cookies } from "next/headers"
import { SignJWT, jwtVerify } from "jose"
import { publicQuery } from "@/lib/server/db"

// Stateless session: a signed (HS256) httpOnly cookie that only carries the user id and expiry.
// Role and bank are re-read from the database on every request (auth_profile), never trusted from the browser.
export const SESSION_COOKIE = "satim_session"
const MAX_AGE_SECONDS = 8 * 60 * 60

function secretKey() {
  const secret = process.env.SESSION_SECRET
  if (!secret || secret.length < 32) throw new Error("SESSION_SECRET (≥ 32 characters) is missing in .env.local")
  return new TextEncoder().encode(secret)
}

export async function createSessionToken(userId) {
  return new SignJWT({ uid: userId })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${MAX_AGE_SECONDS}s`)
    .sign(secretKey())
}

export async function verifySessionToken(token) {
  if (!token) return null
  try {
    const { payload } = await jwtVerify(token, secretKey(), { algorithms: ["HS256"] })
    return typeof payload.uid === "string" ? payload.uid : null
  } catch {
    return null
  }
}

export function sessionCookieOptions() {
  return { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: MAX_AGE_SECONDS }
}

/** The signed-in user ({ userId, role, bankId, fullName, email, bankName }) or null. */
export async function getSession() {
  const store = await cookies()
  const userId = await verifySessionToken(store.get(SESSION_COOKIE)?.value)
  if (!userId) return null
  const { rows } = await publicQuery("SELECT * FROM auth_profile($1)", [userId])
  const u = rows[0]
  if (!u) return null
  return { userId: u.user_id, role: u.role, bankId: u.bank_id, fullName: u.full_name, email: u.email, bankName: u.bank_name }
}
