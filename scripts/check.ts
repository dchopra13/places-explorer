// Tests every key and service one by one and says what to fix. Run: npm run check
import { CONFIG } from "../lib/config";
import { friendlyError, llm } from "../lib/llm";
import { db } from "../lib/supabase";
import { cosine, embed } from "../lib/tools/embeddings";
import { matchNotes } from "../lib/tools/notes";
import { searchPlaces } from "../lib/tools/places";
import { travelTimes } from "../lib/tools/travel";

let failed = 0;
async function check(name: string, fix: string, run: () => Promise<string>) {
  try {
    console.log(`OK    ${name}: ${await run()}`);
  } catch (e) {
    failed++;
    console.log(`FAIL  ${name}: ${friendlyError(e).slice(0, 400)}\n      Fix: ${fix}`);
  }
}

async function main() {
  await check("Gemini chat", "check GEMINI_API_KEY, or set GEMINI_MODEL to a model your key can use", async () => {
    const r = await llm().models.generateContent({ model: CONFIG.model, contents: "Reply with the word ready." });
    return `${CONFIG.model} replied "${r.text?.trim()}"`;
  });
  await check("Gemini embeddings", "check GEMINI_API_KEY", async () => {
    const [q, near, far] = await embed([
      "quiet cafe to work from with good wifi", "Calm coffee shop, plenty of plugs, people on laptops", "Loud nightclub with a DJ and a packed dance floor",
    ]);
    const hi = cosine(q, near), lo = cosine(q, far), { low, high } = CONFIG.similarity;
    if (hi - lo < 0.05) throw new Error(`related and unrelated texts look alike (${hi.toFixed(2)} vs ${lo.toFixed(2)})`);
    const fits = Math.abs(hi - high) < 0.08 && Math.abs(lo - low) < 0.08;
    return `close match ${hi.toFixed(2)}, unrelated ${lo.toFixed(2)}${fits ? "" : `\n      Tip: set similarity: { low: ${lo.toFixed(2)}, high: ${hi.toFixed(2)} } in lib/config.ts (now ${low} and ${high})`}`;
  });
  const origin = { lat: 12.9784, lng: 77.6408 };
  let place: { id: string; lat: number; lng: number } | undefined;
  await check("Google Places", "use a Maps Demo Key, or enable Places API (New) for your key", async () => {
    const [p] = await searchPlaces({ query: "cafe in Indiranagar, Bengaluru", ...origin, radiusM: 2000, maxResults: 1 });
    if (!p) throw new Error("no results");
    place = p;
    return `found ${p.name}, rating ${p.rating ?? "MISSING"}, open now ${p.openNow ?? "unknown"}`;
  });
  await check("Google Routes", "use a Maps Demo Key, or enable Routes API for your key", async () => {
    const to = place ?? { id: "x", lat: 12.9719, lng: 77.6412 };
    const t = (await travelTimes({ lat: 12.9352, lng: 77.6245 }, [to]))[to.id];
    if (t.estimated) throw new Error("no live route came back, only an estimate");
    return `${t.minutes} min drive in current traffic (Koramangala to Indiranagar)`;
  });
  await check("Supabase", "check SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY, and run supabase/schema.sql in the SQL editor", async () => {
    const { count, error, status } = await db().from("place_notes").select("id", { count: "exact" }).limit(1);
    if (error) throw new Error(error.message || `HTTP ${status}`);
    const ev = await db().from("events").select("id").limit(1);
    if (ev.error) throw new Error(ev.error.message);
    await matchNotes(new Array(CONFIG.embeddingDims).fill(0.01), undefined, 1);
    return `tables and pgvector search work, ${count} notes saved${count ? "" : " (fill in data/my_notes.json, then npm run seed)"}`;
  });
  console.log(failed ? `\n${failed} check(s) failed.` : "\nEverything works. Start the app with npm run dev.");
  process.exit(failed ? 1 : 0);
}
main();
