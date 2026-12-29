import { z } from "zod";
import { logEvent } from "../supabase";
import { recommendPlaces, RankingTrace } from "./recommend";
import { searchMyNotes, saveNote } from "./notes";
import { geocode } from "./geocode";

// The four tools, defined once. The chat route gives them to Gemini as JSON schema (TOOL_DEFS below) and the
// MCP server (mcp/server.ts) registers the same definitions.
export const TOOLS = {
  recommend_places: {
    description:
      "Find and rank places to go (restaurants, cafes, parks, activities) using live Google Places data, traffic-aware travel time and the user's own notes. Returns ranked picks with reasons: 3 unless count says otherwise. Use this for any 'where should I go' request. Never invent places, ratings, hours or travel times.",
    input: z.object({
      query: z.string().describe("What the user wants, e.g. 'quiet cafe to work from' or 'live music bar'."),
      vibe: z.string().optional().describe("Mood or atmosphere words, e.g. 'cosy, not crowded, good for conversation'."),
      area: z.string().optional().describe("Neighbourhood or landmark to search near, e.g. 'Indiranagar'. Places are looked for here; travel time is still measured from lat/lng when given."),
      insideAreaOnly: z.boolean().optional().describe("True when the user wants places IN the named area, e.g. 'in Koregaon Park' or 'only Koregaon Park'. Leave out for 'near' or 'around'."),
      count: z.number().int().min(1).max(10).optional().describe("How many places the user asked for, e.g. 10 for '5-10 places'. Default 3."),
      city: z.string().optional().describe("City name, e.g. 'Bengaluru'."),
      lat: z.number().optional().describe("User's latitude if known."),
      lng: z.number().optional().describe("User's longitude if known."),
      maxTravelMin: z.number().min(1).optional().describe("Maximum travel time in minutes. Default 30."),
      minTravelMin: z.number().min(0).optional().describe("Minimum travel time in minutes, when the user wants to get away, e.g. 30 for 'more than 30 minutes away'. "),
      mode: z.enum(["drive", "two_wheeler", "transit", "bicycle", "walk"]).optional().describe("Travel mode. Default drive."),
      openNow: z.boolean().optional().describe("Only places open right now."),
      maxPriceLevel: z.number().optional().describe("1 (cheap) to 4 (very expensive)."),
    }),
  },
  search_my_notes: {
    description: "Search the user's own saved notes about places they have visited, to understand their taste.",
    input: z.object({ query: z.string(), city: z.string().optional() }),
  },
  save_feedback: {
    description: "Save that the user liked or disliked a place, with an optional note, so future picks improve.",
    input: z.object({
      name: z.string(), liked: z.boolean(), placeId: z.string().optional(), note: z.string().optional(), city: z.string().optional(),
    }),
  },
  geocode_place: {
    description: "Turn an area or landmark name into coordinates.",
    input: z.object({ text: z.string() }),
  },
} as const;

export type ToolName = keyof typeof TOOLS;

export const TOOL_DEFS = Object.entries(TOOLS).map(([name, t]) => {
  const { $schema: _schema, ...parametersJsonSchema } = z.toJSONSchema(t.input);
  return { name, description: t.description, parametersJsonSchema };
});

export type ToolContext = { source: "web" | "mcp"; sessionId?: string; onTrace?: (t: RankingTrace) => void };

async function execute(name: string, input: unknown, onTrace: (t: RankingTrace) => void): Promise<object> {
  switch (name) {
    case "recommend_places": return recommendPlaces(TOOLS.recommend_places.input.parse(input), onTrace);
    case "search_my_notes": { const i = TOOLS.search_my_notes.input.parse(input); return { notes: await searchMyNotes(i.query, i.city) }; }
    case "save_feedback": return saveNote(TOOLS.save_feedback.input.parse(input));
    case "geocode_place": return (await geocode(TOOLS.geocode_place.input.parse(input).text)) ?? { error: "Location not found" };
    default: return { error: `Unknown tool ${name}` };
  }
}

// Runs one tool and writes one telemetry row, whichever client called it. Never throws.
export async function runTool(name: string, input: unknown, ctx: ToolContext): Promise<Record<string, unknown>> {
  const started = Date.now();
  let trace: RankingTrace | undefined;
  let out: Record<string, unknown>;
  try {
    out = (await execute(name, input, (t) => { trace = t; })) as Record<string, unknown>;
  } catch (e) {
    out = { error: (e as Error).message };
  }
  const latencyMs = Date.now() - started;
  if (trace) ctx.onTrace?.(trace);
  await logEvent("tool_call", {
    tool: name, source: ctx.source, ok: !out.error, error: out.error ?? null,
    // Only place ids and our own scores are stored, not Google's names, ratings or addresses.
    ranking: trace && {
      weights: trace.weights, mode: trace.mode, maxTravelMin: trace.maxTravelMin,
      travelEstimated: trace.candidates.filter((c) => c.travelEstimated).length,
      candidates: trace.candidates.map((c) => ({ id: c.id, parts: c.parts, picked: c.picked })),
    },
  }, ctx.sessionId, latencyMs);
  return out;
}

