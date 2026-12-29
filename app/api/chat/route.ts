import { Content } from "@google/genai";
import { NextRequest, NextResponse } from "next/server";
import { CONFIG } from "../../../lib/config";
import { hasAccess, underDailyCap } from "../../../lib/guard";
import { friendlyError, llm } from "../../../lib/llm";
import { logEvent } from "../../../lib/supabase";
import { checkGrounding, mentionedPicks } from "../../../lib/grounding";
import { TOOL_DEFS, runTool } from "../../../lib/tools";
import type { Note } from "../../../lib/tools/notes";
import type { Pick, RankingTrace } from "../../../lib/tools/recommend";

export const maxDuration = 60;

const SYSTEM = `You are Places Explorer, a friendly local guide that helps one person decide where to go.

Rules you must follow:
- For any "where should I go" request, call recommend_places. Do not answer from memory.
- Only state hours, ratings, prices, distances or travel times that appear in a tool result. Never invent places.
- If no location (area name or coordinates) is available, ask ONE short clarifying question, then wait.
- If the tool returns no picks or an error, say so plainly and suggest one way to adjust the request.
- Explain briefly why each pick matches (vibe, travel time, rating, the user's own notes). The app already shows cards with details, so keep your reply under 120 words and do not repeat every field. With more than 4 picks, give each one a single short line.
- Mention every returned pick that fits the request. Leave out one that clearly does not. If fewer fit than the user asked for, say how many you found.
- If a pick is closed now and the user may want to go soon, say so.
- Write place names in **bold**, and nothing else in bold. Give travel times and ratings exactly as the tool returned them. Travel time is measured from the place in travelFrom ("you" means the user), so never call it the distance from the user when it is not.
- When the user says they liked or disliked a place, call save_feedback.
- Prices are Google's 1 to 4 levels, not rupee amounts.`;

type ClientMsg = { role: "user" | "assistant"; content: string };

export async function POST(req: NextRequest) {
  if (!hasAccess(req)) return NextResponse.json({ error: "Access code required" }, { status: 401 });
  const started = Date.now();
  try {
    if (!(await underDailyCap())) {
      return NextResponse.json({ error: "Daily query limit reached. Try again tomorrow." }, { status: 429 });
    }
    const body = (await req.json()) as { messages: ClientMsg[]; sessionId?: string; location?: { lat: number; lng: number } };
    const history = (body.messages ?? []).slice(-12).map((m) => ({ role: m.role, content: String(m.content).slice(0, 2000) }));
    if (history.length === 0 || history[history.length - 1].role !== "user") {
      return NextResponse.json({ error: "Send at least one user message." }, { status: 400 });
    }

    const home = process.env.HOME_CITY?.trim();
    const base = home && !body.location
      ? `${SYSTEM}\n- The user is usually in ${home}. When they name an area without a city, pass "${home}" as the city. A city alone is not enough to search: still ask for an area if they gave no place at all.`
      : SYSTEM;
    const system = body.location
      ? `${SYSTEM}\n\nThe user's current coordinates are lat ${body.location.lat}, lng ${body.location.lng}. Always pass them to recommend_places, also when the user names an area: travel time is then measured from the user.`
      : base;

    const contents: Content[] = history.map((m) => ({ role: m.role === "user" ? "user" : "model", parts: [{ text: m.content }] }));
    const toolCalls: { name: string; input: unknown; ok: boolean }[] = [];
    const usage = { input: 0, output: 0 };
    let picks: Pick[] = [];
    let ranking: RankingTrace | null = null;
    const evidencePicks: Pick[] = [];
    const notes: Note[] = [];
    let reply = "";

    for (let i = 0; i < 6; i++) {
      const resp = await llm().models.generateContent({
        model: CONFIG.model, contents,
        config: { systemInstruction: system, tools: [{ functionDeclarations: TOOL_DEFS }], maxOutputTokens: 8000 },
      });
      usage.input += resp.usageMetadata?.promptTokenCount ?? 0;
      usage.output += (resp.usageMetadata?.candidatesTokenCount ?? 0) + (resp.usageMetadata?.thoughtsTokenCount ?? 0);
      const calls = resp.functionCalls ?? [];
      if (calls.length === 0) {
        reply = (resp.text ?? "").trim();
        break;
      }
      contents.push(resp.candidates![0].content!); // sent back unchanged: it carries the model's thought signatures
      const outs = await Promise.all(calls.map((c) =>
        runTool(c.name ?? "", c.args ?? {}, { source: "web", sessionId: body.sessionId, onTrace: (t) => { ranking = t; } })));
      const results = calls.map((c, j) => {
        const out = outs[j];
        toolCalls.push({ name: c.name ?? "", input: c.args ?? {}, ok: !out.error });
        if (Array.isArray(out.picks)) { picks = out.picks as Pick[]; evidencePicks.push(...picks); }
        notes.push(...((out.tasteContext ?? out.notes ?? []) as Note[]));
        return { functionResponse: { id: c.id, name: c.name, response: out } };
      });
      contents.push({ role: "user", parts: results });
    }

    // Cards follow the reply: latest version of each place it names, best score first. If it names none, show the last picks.
    const latest = [...new Map(evidencePicks.map((p) => [p.id, p])).values()].sort((a, b) => b.score - a.score);
    const shown = mentionedPicks(reply, latest);
    if (shown.length > 0) picks = shown;

    const latencyMs = Date.now() - started;
    // A follow-up answered without a tool call can only repeat earlier turns, so those count as evidence then.
    const said = history.filter((m) => m.role === "user" || toolCalls.length === 0).map((m) => m.content);
    const grounding = checkGrounding(reply, {
      picks: evidencePicks, noteNames: notes.map((n) => n.name), text: [...said, ...notes.map((n) => n.note)].join("\n"),
    });
    await logEvent("chat", {
      query: history[history.length - 1].content, tools: toolCalls.map((c) => c.name), picks: picks.map((p) => p.id),
      model: CONFIG.model, tokens: usage,
      grounding: { total: grounding.total, grounded: grounding.grounded, ungrounded: grounding.ungrounded.map((c) => c.kind) },
    }, body.sessionId, latencyMs);
    return NextResponse.json({
      reply: reply || "Sorry, I could not produce an answer. Please try again.",
      picks, toolCalls, ranking, grounding, latencyMs,
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: friendlyError(e) }, { status: 500 });
  }
}
