// Embeds your notes from data/my_notes.json and stores them in Supabase. Safe to run again after adding notes.
// Run: npm run seed
import { readFileSync } from "node:fs";
import { db } from "../lib/supabase";
import { normaliseCity, saveNote } from "../lib/tools/notes";
import { searchPlaces } from "../lib/tools/places";

type Row = { name: string; city?: string; area?: string; category?: string; vibe_tags?: string[]; liked?: boolean; note: string; place_id?: string };

const words = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []);

// Links a note to its Google place id, so a place you rated is recognised when it shows up in live results.
async function findPlaceId(r: Row): Promise<string | undefined> {
  const [hit] = await searchPlaces({ query: [r.name, r.area, r.city].filter(Boolean).join(", "), maxResults: 1 });
  if (!hit) return undefined;
  const found = words(hit.name), wanted = [...words(r.name)];
  return wanted.length > 0 && wanted.filter((w) => found.has(w)).length * 2 >= wanted.length ? hit.id : undefined;
}

async function main() {
  const rows = JSON.parse(readFileSync("data/my_notes.json", "utf8")) as Row[];
  const real = rows.filter((r) => !Object.values(r).some((v) => String(v).startsWith("REPLACE")));
  console.log(`${rows.length} entries found, ${real.length} ready (entries still containing REPLACE are skipped).`);
  for (const [i, r] of real.entries()) {
    const { data, error } = await db().from("place_notes").select("id, note").eq("name", r.name);
    if (error) throw new Error(error.message);
    if (data.some((d) => (d.note as string).includes(r.note))) { console.log(`${i + 1}/${real.length} already saved: ${r.name}`); continue; }
    const placeId = r.place_id ?? (await findPlaceId(r));
    await saveNote({ placeId, name: r.name, note: r.note, liked: r.liked, city: normaliseCity(r.city), area: r.area, category: r.category, vibeTags: r.vibe_tags });
    console.log(`${i + 1}/${real.length} saved: ${r.name}${placeId ? "" : " (no matching Google place, used for taste only)"}`);
  }
}
main().catch((e) => { console.error((e as Error).message); process.exit(1); });
