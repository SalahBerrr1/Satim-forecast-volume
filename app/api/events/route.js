import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

// GET: Fetch all events
export async function GET() {
    const supabase = await createClient()
    const { data, error } = await supabase.from('events').select('*')

    if (error) {
        return NextResponse.json({ error: error.message }, { status: 500 })
    }
    return NextResponse.json(data)
}

// POST: Create a new event
export async function POST(request) {
    const supabase = await createClient()
    const body = await request.json()

    // Inject required database fields
    const newEvent = {
        ...body,
        status: 'pending', // Default status
        bank_id: '11111111-1111-1111-1111-111111111111', // Hardcoded for now until Auth is fully wired
        created_by: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' // Hardcoded for now
    }

    const { data, error } = await supabase
        .from('events')
        .insert([newEvent])
        .select()

    if (error) {
        return NextResponse.json({ error: error.message }, { status: 500 })
    }
    return NextResponse.json(data, { status: 201 })
}