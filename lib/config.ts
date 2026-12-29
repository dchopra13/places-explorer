export type TravelMode = "drive" | "two_wheeler" | "transit" | "bicycle" | "walk";
export type Weights = { vibe: number; rating: number; travel: number; liked: number };

export const CONFIG = {
  // Free tier. See https://ai.google.dev/gemini-api/docs/models if this one is rejected.
  model: process.env.GEMINI_MODEL || "gemini-3.5-flash-lite",
  embeddingModel: "gemini-embedding-001",
  embeddingDims: 1536, // must match vector(1536) in supabase/schema.sql
  // Cosine similarity that counts as "unrelated" (score 0) and "very close" (score 1) for this
  // embedding model. `npm run check` measures both and tells you if these need changing.
  similarity: { low: 0.72, high: 0.87 },
  // Ranking weights, sum to 1. `npm run tune` suggests values from your labelled eval set.
  weights: { vibe: 0.3, rating: 0.3, travel: 0.25, liked: 0.15 } as Weights,
  maxCandidates: 10,
  maxCandidatesWide: 20, // for long lists and minimum distances; still one Places call
  topN: 3, // default number of picks
  maxPicks: 10, // most picks a user can ask for
  liveRoutes: 4, // live routes per request when the key has no route matrix access (demo key: about 100 a day)
  areaRadiusM: 4000, // how far around a named area to look when travel is measured from the user
  sameTripKm: 80, // beyond this, a named area is another city, so travel is measured from the area itself
  tasteNotes: 8, // how many of your notes are retrieved per request
  // metres per minute, used to size the search radius and as a fallback estimate
  speed: { drive: 500, two_wheeler: 500, transit: 400, bicycle: 250, walk: 80 } as Record<TravelMode, number>,
};
