import { NextResponse } from 'next/server';
import OpenAI from 'openai';

export async function POST(request) {
    try {
        const { text } = await request.json();

        if (!text) {
            return NextResponse.json({ error: "Text is required" }, { status: 400 });
        }

        // Get today's date dynamically
        const today = new Date().toISOString().split('T')[0];

        const client = new OpenAI({
            apiKey: process.env.AIGRID_API_KEY,
            baseURL: 'https://app.ai-grid.io/v1', // Or your exact base URL
        });

        const response = await client.chat.completions.create({
            model: 'Qwen/Qwen3.8-27B',
            messages: [
                {
                    role: "system",
                    content: `You are a strict JSON extractor for a FinTech platform. 
          Today's date is EXACTLY ${today}. You MUST use this date as the baseline to calculate relative dates like "next Sunday", "tomorrow", or "next month". Never output a year in the past.
          The user may speak in English, Arabic, or Algerian Darija. You must understand the intent regardless of the language and translate the event title to English.
          Return ONLY a valid JSON object with keys: title (string), start_date (ISO 8601 string), end_date (ISO 8601 string), category (Commercial, Sports, Holiday, Maintenance), impact (low, medium, high). Do not include markdown formatting like \`\`\`json.`
                },
                { role: "user", content: text }
            ],
            response_format: { type: "json_object" }
        });

        const eventData = JSON.parse(response.choices[0].message.content);
        return NextResponse.json(eventData);

    } catch (error) {
        console.error("AI Error:", error);
        return NextResponse.json({ error: "Failed to process text" }, { status: 500 });
    }
}