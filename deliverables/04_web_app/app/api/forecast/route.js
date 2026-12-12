import { NextResponse } from 'next/server';

export async function GET() {
    try {
        // ⚠️ We added the required query parameters here
        const url = 'http://127.0.0.1:8000/predict?bank_id=BNK_01&channel=MOBILE';

        const res = await fetch(url, {
            method: 'GET',
            headers: {
                'Content-Type': 'application/json',
            },
            cache: 'no-store'
        });

        if (!res.ok) {
            throw new Error(`Python server responded with status: ${res.status}`);
        }

        const data = await res.json();

        // Return the real ML data to the frontend
        return NextResponse.json(data);

    } catch (error) {
        console.error("ML Server is down, using fallback data:", error);

        // Fallback data in case the Python server crashes during the pitch
        const historical = [];
        const forecast = [];

        for (let i = 0; i < 24; i++) {
            historical.push({
                time: new Date(Date.now() - (24 - i) * 3600000).toISOString(),
                volume: 1000 + Math.floor(Math.random() * 500) + (i % 5 === 0 ? 800 : 0)
            });
        }

        for (let i = 0; i < 24; i++) {
            const vol = 1200 + Math.floor(Math.random() * 500) + (i % 5 === 0 ? 1000 : 0);
            forecast.push({
                time: new Date(Date.now() + i * 3600000).toISOString(),
                volume: vol,
                lower_bound: vol - 300,
                upper_bound: vol + 300
            });
        }

        return NextResponse.json({ historical, forecast }, { status: 200 });
    }
}