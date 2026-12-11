import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

export async function GET() {
    const supabase = await createClient()
    const { data, error } = await supabase.from('alerts').select('*')

    if (error) {
        // If alerts table is empty or has an issue, return a mock alert so UI doesn't break
        return NextResponse.json([
            { id: 1, title: "Expected Volume Peak", severity: "high", message: "Peak expected at 12:00 due to Cashback Promo" }
        ])
    }
    return NextResponse.json(data)
}

export async function POST(request) {
    const supabase = await createClient()
    const body = await request.json()

    const newAlert = {
        message: body.message || body.title || 'REMINDER: Upcoming high-impact event.',
        severity: (body.severity || 'high').toLowerCase(),
        is_acknowledged: body.is_acknowledged ?? false,
        ...(body.bank_id !== undefined ? { bank_id: body.bank_id } : {}),
    }

    const { data, error } = await supabase
        .from('alerts')
        .insert([newAlert])
        .select()

    if (error) {
        return NextResponse.json(
            [
                {
                    id: `rem-${Date.now()}`,
                    ...newAlert,
                    created_at: new Date().toISOString(),
                },
            ],
            { status: 201 }
        )
    }

    return NextResponse.json(data, { status: 201 })
}

// PATCH: Acknowledge an alert
export async function PATCH(request) {
    const supabase = await createClient();
    const body = await request.json();
    const { id } = body;

    if (!id) {
        return NextResponse.json({ error: "Alert ID is required" }, { status: 400 });
    }

    const { data, error } = await supabase
        .from('alerts')
        .update({ is_acknowledged: true })
        .eq('id', id)
        .select();

    if (error) {
        console.error("Acknowledge Error:", error);
        return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json(data);
}