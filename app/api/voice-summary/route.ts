import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { CONFIG } from "../../../lib/config";
import { hasAccess, underDailyCap } from "../../../lib/guard";
import { friendlyError, llm } from "../../../lib/llm";
import { logEvent } from "../../../lib/supabase";

const Preferences = z.object({
  summary: z.string().describe("One clear sentence request, usable as a search query."),
  category: z.string().optional(),
  vibes: z.array(z.string()).optional(),
  area: z.string().optional(),
  budget: z.string().optional(),
  maxTravelMin: z.number().optional(),
  timeAvailableMin: z.number().optional(),
  avoid: z.array(z.string()).optional(),
});
const { $schema: _schema, ...responseJsonSchema } = z.toJSONSchema(Preferences);

// Turns a rambling dictated note into structured preferences.
export async function POST(req: NextRequest) {
  if (!hasAccess(req)) return NextResponse.json({ error: "Access code required" }, { status: 401 });
  const started = Date.now();
  try {
    if (!(await underDailyCap())) return NextResponse.json({ error: "Daily query limit reached. Try again tomorrow." }, { status: 429 });
    const { transcript, sessionId } = (await req.json()) as { transcript: string; sessionId?: string };
    if (!transcript || transcript.trim().length < 5) return NextResponse.json({ error: "Transcript too short" }, { status: 400 });
    const resp = await llm().models.generateContent({
      model: CONFIG.model, contents: transcript.slice(0, 4000),
      config: {
        maxOutputTokens: 4000, responseMimeType: "application/json", responseJsonSchema,
        systemInstruction: "Extract what the user wants from their spoken note. Do not add details they did not say. Leave out fields they did not mention.",
      },
    });
    let json: unknown;
    try { json = JSON.parse(resp.text ?? ""); } catch { /* handled below */ }
    const parsed = Preferences.safeParse(json);
    if (!parsed.success) throw new Error("Could not summarise that note. Please try again.");
    await logEvent("voice_summary", { chars: transcript.length }, sessionId, Date.now() - started);
    return NextResponse.json({ preferences: parsed.data });
  } catch (e) {
    return NextResponse.json({ error: friendlyError(e) }, { status: 500 });
  }
}
