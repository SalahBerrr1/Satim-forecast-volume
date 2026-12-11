import { NextResponse } from 'next/server';
import OpenAI from 'openai';

export async function POST(request) {
    try {
        const { text } = await request.json();

        if (!text) {
            return NextResponse.json({ error: "Text is required" }, { status: 400 });
        }

        // Initialize the OpenAI client, pointing it to AI Grid
        const client = new OpenAI({
            apiKey: process.env.AIGRID_API_KEY,
            baseURL: 'https://app.ai-grid.io/v1', // Exact URL from docs
        });

        const response = await client.chat.completions.create({
            model: 'Qwen/Qwen3.8-27B', // Exact model from docs
            messages: [
                {
                    role: "system",
                    content: "You are a strict JSON extractor. Return ONLY a valid JSON object with keys: title (string), start_date (ISO 8601 string), end_date (ISO 8601 string), category (Commercial, Sports, Holiday, Maintenance), impact (low, medium, high). Do not include markdown formatting like ```json."
                },
                { role: "user", content: text }
            ],
            response_format: { type: "json_object" } // Forces strict JSON output
        });

        // Parse the JSON response
        const eventData = JSON.parse(response.choices[0].message.content);
        return NextResponse.json(eventData);

    } catch (error) {
        console.error("AI Grid Error:", error);
        return NextResponse.json({ error: "Failed to process text with AI Grid" }, { status: 500 });
    }
}