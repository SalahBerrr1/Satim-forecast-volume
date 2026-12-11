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
        console.error("ML Server is down, using fallback data:", error);

        // Generate a beautiful 24-hour fallback curve for testing
        const historical = [];
        const forecast = [];

        // Mock History (24 hours)
        for (let i = 0; i < 24; i++) {
            historical.push({
                time: new Date(Date.now() - (24 - i) * 3600000).toISOString(),
                volume: 1000 + Math.floor(Math.random() * 500) + (i % 5 === 0 ? 800 : 0)
            });
        }

        // Mock Forecast (24 hours)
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