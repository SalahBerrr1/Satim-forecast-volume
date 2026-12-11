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

export async function POST(request) {
    const supabase = await createClient();
    const body = await request.json();

    // 1. Get the REAL logged-in user
    const { data: { user }, error: authError } = await supabase.auth.getUser();

    if (authError || !user) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // 2. Get their REAL bank_id from their profile
    const { data: profile } = await supabase
        .from('profiles')
        .select('bank_id, role')
        .eq('id', user.id)
        .single();

    // If a Central Admin creates an event, bank_id should be null (Global Event)
    // If a Bank User creates an event, it uses their real bank_id
    const realBankId = profile?.role === 'central_admin' ? null : profile?.bank_id;

    const newEvent = {
        ...body,
        impact: body.impact ? body.impact.toLowerCase() : 'medium',
        status: profile?.role === 'central_admin' ? 'approved' : 'pending', // Admin events are auto-approved
        bank_id: realBankId,
        created_by: user.id // REAL User ID
    };

    // 3. Insert the event
    const { data, error } = await supabase
        .from('events')
        .insert([newEvent])
        .select();

    if (error) {
        console.error("Database Error:", error);
        return NextResponse.json({ error: error.message }, { status: 500 });
    }

    // 4. If High Impact, create the alert AND trigger Make.com
    if (newEvent.impact === 'high') {
        const alertMessage = `Expected Volume Peak due to: ${newEvent.title}`;

        await supabase.from('alerts').insert([{
            message: alertMessage,
            severity: 'high',
            bank_id: realBankId, // Real Bank ID
            is_acknowledged: false
        }]);

        // Trigger Make.com Webhook
        if (process.env.MAKE_WEBHOOK_URL) {
            try {
                await fetch(process.env.MAKE_WEBHOOK_URL, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        message: alertMessage,
                        severity: 'high',
                        event_title: newEvent.title,
                        predicted_volume: 2500
                    }),
                });
                console.log('✅ Make.com webhook triggered successfully!');
            } catch (webhookError) {
                console.error('❌ Failed to trigger Make.com webhook:', webhookError);
            }
        }
    }

    return NextResponse.json(data, { status: 201 });
}