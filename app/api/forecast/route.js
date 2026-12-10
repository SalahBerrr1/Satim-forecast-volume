import { NextResponse } from 'next/server'

export async function GET() {
    // Dummy forecast data matching the structure the frontend expects
    const mockForecast = {
        historical: [
            { time: "2026-10-10T08:00:00", volume: 1200 },
            { time: "2026-10-10T09:00:00", volume: 1500 },
            { time: "2026-10-10T10:00:00", volume: 1800 }
        ],
        forecast: [
            { time: "2026-10-10T11:00:00", volume: 2100, lower_bound: 1900, upper_bound: 2300 },
            { time: "2026-10-10T12:00:00", volume: 2500, lower_bound: 2200, upper_bound: 2800 }
        ]
    }

    return NextResponse.json(mockForecast)
}