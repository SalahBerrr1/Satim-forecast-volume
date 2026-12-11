import { createServerClient } from "@supabase/ssr"
import { NextResponse } from "next/server"

function redirectWithCookies(targetPath, request, supabaseResponse) {
  const url = request.nextUrl.clone()
  url.pathname = targetPath
  url.search = ""

  const redirectResponse = NextResponse.redirect(url)
  supabaseResponse.cookies.getAll().forEach((cookie) => {
    redirectResponse.cookies.set(cookie)
  })
  return redirectResponse
}

export async function proxy(request) {
  let supabaseResponse = NextResponse.next({
    request,
  })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => {
            request.cookies.set(name, value)
          })
          supabaseResponse = NextResponse.next({
            request,
          })
          cookiesToSet.forEach(({ name, value, options }) => {
            supabaseResponse.cookies.set(name, value, options)
          })
        },
      },
    }
  )

  // Refresh the auth token and validate the active user session with Supabase
  const {
    data: { user },
  } = await supabase.auth.getUser()

  const { pathname } = request.nextUrl
  const isLoginRoute = pathname === "/login" || pathname.startsWith("/login/")
  const isAuthCallbackRoute =
    pathname === "/auth/callback" || pathname.startsWith("/auth/callback/")
  const isPublicRoute = isLoginRoute || isAuthCallbackRoute

  if (!user && !isPublicRoute) {
    return redirectWithCookies("/login", request, supabaseResponse)
  }

  if (user && isLoginRoute) {
    return redirectWithCookies("/dashboard", request, supabaseResponse)
  }

  return supabaseResponse
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
}
