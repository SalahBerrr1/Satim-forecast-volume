import { NextResponse } from 'next/server';
import OpenAI from 'openai';

export async function POST(request) {
    try {
        const { action, peakVolume, averageVolume, eventName } = await request.json();

        const client = new OpenAI({
            apiKey: process.env.AIGRID_API_KEY,
            baseURL: 'https://app.ai-grid.io/v1',
        });

        const facts = `
      Action needed: ${action}
      Predicted Peak Volume: ${peakVolume} tx/hour
      Historical Average: ${averageVolume} tx/hour
      Main Driver Event: ${eventName || 'Normal Seasonality'}
    `;

        const response = await client.chat.completions.create({
            model: 'Qwen/Qwen3.8-27B', // Or whichever model you deployed
            messages: [
                {
                    role: "system",
                    content: "You are a FinTech Infrastructure AI. Write a 2-sentence explanation for why the operator needs to take this action. Cite the exact facts provided. Be concise, professional, and reassuring."
                },
                { role: "user", content: facts }
            ],
            max_tokens: 80,
        });

        return NextResponse.json({ explanation: response.choices[0].message.content });

    } catch (error) {
        console.error("AI Grid Error:", error);
        // Fallback explanation if AI Grid fails
        return NextResponse.json({
            explanation: `Peak volume is expected to reach ${peakVolume} tx, which is significantly higher than the average of ${averageVolume} tx. This is primarily driven by ${eventName || 'normal seasonality'}.`
        });
    }
}