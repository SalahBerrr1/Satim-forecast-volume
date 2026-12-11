import { NextResponse } from 'next/server';

export async function GET() {
    try {
        // Fetch from the Python FastAPI server running locally
        const res = await fetch('http://127.0.0.1:8000/predict', {
            method: 'GET',
            headers: {
                'Content-Type': 'application/json',
            },
            // Crucial: Prevent Next.js from caching the dynamic ML predictions
            cache: 'no-store'
        });

        if (!res.ok) {
            throw new Error(`Python server responded with status: ${res.status}`);
        }

        const data = await res.json();
        return NextResponse.json(data);

    } catch (error) {
        console.error("Failed to fetch from ML engine:", error);

        // Fallback data: If the Python server crashes during the demo, 
        // the UI will still show this instead of breaking completely.
        return NextResponse.json({
            error: "ML Engine is offline",
            historical: [{ "time": "2026-10-10T08:00:00", "volume": 1000 }],
            forecast: [{ "time": "2026-10-10T11:00:00", "volume": 1000, "lower_bound": 900, "upper_bound": 1100 }]
        }, { status: 200 });
    }
}