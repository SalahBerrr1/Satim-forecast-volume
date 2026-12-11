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

    const newEvent = {
        ...body,
        impact: body.impact ? body.impact.toLowerCase() : 'medium',
        status: body.status ?? 'pending',
        bank_id: 'bank_id' in body ? body.bank_id : '11111111-1111-1111-1111-111111111111',
        created_by: 'b3a39161-e414-4089-97f5-00cb0a0ae01b'
    }

    // 1. Try to insert the event
    const { data, error } = await supabase
        .from('events')
        .insert([newEvent])
        .select()

    // 2. If the event failed, stop here and return the error
    if (error) {
        console.error("Database Error:", error);
        return NextResponse.json({ error: error.message }, { status: 500 })
    }

    // 3. If the event succeeded, check if we need to create an alert
    if (newEvent.impact === 'high') {
        await supabase.from('alerts').insert([{
            message: `Expected Volume Peak due to: ${newEvent.title}`,
            severity: 'high',
            bank_id: newEvent.bank_id
        }]);
    }

    // 4. Return the successful event data
    return NextResponse.json(data, { status: 201 })
}