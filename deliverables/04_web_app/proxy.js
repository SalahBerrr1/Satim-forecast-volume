import { NextResponse } from "next/server"
import { jwtVerify } from "jose"

// Optimistic check only (see Next.js docs: Proxy is not a full authorization layer):
// pages require a validly signed session cookie, otherwise redirect to /login.
// Real authorization happens in every route handler (getSession) and in PostgreSQL Row Level Security.
const SESSION_COOKIE = "satim_session"

async function hasValidSession(request) {
  const token = request.cookies.get(SESSION_COOKIE)?.value
  const secret = process.env.SESSION_SECRET
  if (!token || !secret) return false
  try {
    await jwtVerify(token, new TextEncoder().encode(secret), { algorithms: ["HS256"] })
    return true
  } catch {
    return false
  }
}

export async function proxy(request) {
  const { pathname } = request.nextUrl
  const isLogin = pathname === "/login" || pathname.startsWith("/login/")
  const signedIn = await hasValidSession(request)

  if (!signedIn && !isLogin) {
    const url = request.nextUrl.clone()
    url.pathname = "/login"
    url.search = ""
    return NextResponse.redirect(url)
  }
  if (signedIn && isLogin) {
    const url = request.nextUrl.clone()
    url.pathname = "/dashboard"
    url.search = ""
    return NextResponse.redirect(url)
  }
  return NextResponse.next()
}

export const config = {
  // API routes answer 401 JSON themselves; static assets are never gated.
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
}
