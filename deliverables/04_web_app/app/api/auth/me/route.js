import { NextResponse } from "next/server"
import { withSession } from "@/lib/server/api"

// The signed-in user's profile (role and bank come from the database, not from the cookie).
export const GET = withSession(async (session) => NextResponse.json({ user: session }))
