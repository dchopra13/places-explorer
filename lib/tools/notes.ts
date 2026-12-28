import { db } from "../supabase";
import { embed } from "./embeddings";

export type Note = { id?: string; name: string; note: string; liked?: boolean | null; similarity?: number };
type NoteRow = Note & { embedding: string };

// One spelling per city, so notes saved under "Bangalore" are found when you ask about "Bengaluru".
const CITY_ALIASES: Record<string, string> = {
  bangalore: "Bengaluru", bombay: "Mumbai", madras: "Chennai", calcutta: "Kolkata", gurgaon: "Gurugram", "new delhi": "Delhi",
};
export function normaliseCity(city?: string): string | undefined {
  const c = city?.trim();
  return c ? CITY_ALIASES[c.toLowerCase()] ?? c : undefined;
}

// RAG retrieval: find your closest notes in Postgres (pgvector) for an already embedded question.
export async function matchNotes(queryEmbedding: number[], city?: string, count = 4): Promise<(Note & { vector: number[] })[]> {
  const { data, error } = await db().rpc("match_notes", {
    query_embedding: queryEmbedding, match_count: count, filter_city: normaliseCity(city) ?? null,
  });
  if (error) throw new Error(`match_notes: ${error.message}`);
  return ((data ?? []) as NoteRow[]).map(({ embedding, ...n }) => ({ ...n, vector: JSON.parse(embedding) as number[] }));
}

export async function searchMyNotes(query: string, city?: string, count = 4): Promise<Note[]> {
  const [q] = await embed([query]);
  return (await matchNotes(q, city, count)).map(({ vector: _vector, ...n }) => n);
}

const DEFAULT_NOTES = ["Liked.", "Did not like."];

// One row per Google place: rating it again updates the row, and a new note is added to the old one.
export async function saveNote(args: {
  placeId?: string; name: string; note?: string; liked?: boolean; city?: string; area?: string; category?: string; vibeTags?: string[];
}) {
  type Row = { id: string; note: string; liked: boolean | null; city: string | null; area: string | null; category: string | null; vibe_tags: string[] | null };
  let old: Row | undefined;
  if (args.placeId) {
    const { data, error } = await db().from("place_notes").select("id, note, liked, city, area, category, vibe_tags")
      .eq("place_id", args.placeId).order("created_at", { ascending: false }).limit(1);
    if (error) throw new Error(`saveNote: ${error.message}`);
    old = data?.[0] as Row | undefined;
  }
  const oldNote = old && !DEFAULT_NOTES.includes(old.note) ? old.note : "";
  const written = args.note && args.note !== oldNote ? [oldNote, args.note].filter(Boolean).join("\n") : oldNote;
  const liked = args.liked ?? old?.liked ?? null;
  const row = {
    place_id: args.placeId ?? null, name: args.name,
    city: normaliseCity(args.city) ?? old?.city ?? null, area: args.area ?? old?.area ?? null,
    category: args.category ?? old?.category ?? null, vibe_tags: args.vibeTags ?? old?.vibe_tags ?? [],
    liked, note: written || (liked === false ? DEFAULT_NOTES[1] : DEFAULT_NOTES[0]),
  };
  const text = [row.name, row.category, row.area, row.vibe_tags.join(", "), written].filter(Boolean).join(". ");
  const [embedding] = await embed([text]);
  const { error } = old
    ? await db().from("place_notes").update({ ...row, embedding }).eq("id", old.id)
    : await db().from("place_notes").insert({ ...row, embedding });
  if (error) throw new Error(`saveNote: ${error.message}`);
  return { saved: true };
}

// Which of these Google place ids have I rated before?
export async function likedMap(placeIds: string[]): Promise<Record<string, boolean>> {
  if (placeIds.length === 0) return {};
  const { data, error } = await db().from("place_notes").select("place_id, liked, created_at").in("place_id", placeIds).order("created_at", { ascending: true });
  if (error) throw new Error(`likedMap: ${error.message}`);
  const m: Record<string, boolean> = {};
  for (const r of data ?? []) if (r.place_id && r.liked !== null) m[r.place_id] = r.liked; // latest wins
  return m;
}
