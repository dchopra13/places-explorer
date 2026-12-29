import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { CONFIG } from "../../../lib/config";
import { hasAccess, underDailyCap } from "../../../lib/guard";
import { friendlyError, llm } from "../../../lib/llm";
import { logEvent } from "../../../lib/supabase";

export const maxDuration = 60;

const MAX_BYTES = 2_500_000; // about 75 seconds of 16 kHz mono WAV
const Transcript = z.object({ hasSpeech: z.boolean(), text: z.string() });
const { $schema: _schema, ...responseJsonSchema } = z.toJSONSchema(Transcript);

// Speech to text for browsers whose own speech service is missing or blocked. The audio is not stored.
export async function POST(req: NextRequest) {
  if (!hasAccess(req)) return NextResponse.json({ error: "Access code required" }, { status: 401 });
  const started = Date.now();
  try {
    if (!(await underDailyCap(["transcription"], 60))) return NextResponse.json({ error: "Daily voice limit reached. Please type instead." }, { status: 429 });
    const audio = Buffer.from(await req.arrayBuffer());
    if (audio.length > MAX_BYTES) return NextResponse.json({ error: "That recording is too long. Keep it under a minute." }, { status: 413 });
    if (audio.length < 1000 || audio.toString("latin1", 0, 4) !== "RIFF") return NextResponse.json({ error: "No audio received." }, { status: 400 });
    const resp = await llm().models.generateContent({
      model: CONFIG.model,
      contents: [{ role: "user", parts: [
        { inlineData: { mimeType: "audio/wav", data: audio.toString("base64") } },
        { text: "Transcribe this recording word for word, in English letters. Indian place names may come up. If there are no clearly spoken words, only silence or noise, set hasSpeech to false and text to an empty string. Never guess words that were not spoken." },
      ] }],
      config: { maxOutputTokens: 4000, responseMimeType: "application/json", responseJsonSchema },
    });
    let json: unknown;
    try { json = JSON.parse(resp.text ?? ""); } catch { /* handled below */ }
    const parsed = Transcript.safeParse(json);
    if (!parsed.success) throw new Error("Could not understand that recording. Please try again.");
    await logEvent("transcription", { bytes: audio.length, hasSpeech: parsed.data.hasSpeech }, undefined, Date.now() - started);
    return NextResponse.json({ text: parsed.data.hasSpeech ? parsed.data.text.trim() : "" });
  } catch (e) {
    return NextResponse.json({ error: friendlyError(e) }, { status: 500 });
  }
}
