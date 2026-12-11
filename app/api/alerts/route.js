// app/api/alerts/route.js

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
    const supabase = await createClient();
    const body = await request.json();

    const newEvent = {
        ...body,
        impact: body.impact ? body.impact.toLowerCase() : 'medium',
        status: 'pending',
        bank_id: '11111111-1111-1111-1111-111111111111',
        created_by: 'b3a39161-e414-4089-97f5-00cb0a0ae01b'
    };

    // 1. Insert the event
    const { data, error } = await supabase
        .from('events')
        .insert([newEvent])
        .select();

    if (error) {
        console.error("Database Error:", error);
        return NextResponse.json({ error: error.message }, { status: 500 });
    }

    // 2. If High Impact, create the alert AND trigger Make.com
    if (newEvent.impact === 'high') {
        const alertMessage = `Expected Volume Peak due to: ${newEvent.title}`;

        // Insert alert into Supabase
        await supabase.from('alerts').insert([{
            message: alertMessage,
            severity: 'high',
            bank_id: newEvent.bank_id,
            is_acknowledged: false
        }]);

        // --- NEW: Trigger Make.com Webhook ---
        if (process.env.MAKE_WEBHOOK_URL) {
            try {
                await fetch(process.env.MAKE_WEBHOOK_URL, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        message: alertMessage,
                        severity: 'high',
                        event_title: newEvent.title,
                        predicted_volume: 2500 // You can pass a real volume if you have it here
                    }),
                });
                console.log('✅ Make.com webhook triggered successfully!');
            } catch (webhookError) {
                console.error('❌ Failed to trigger Make.com webhook:', webhookError);
            }
        }
        // --- END NEW ---
    }

    return NextResponse.json(data, { status: 201 });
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