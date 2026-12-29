import { CONFIG, TravelMode, Weights } from "../config";
import { geocode } from "./geocode";
import { searchPlaces, Place } from "./places";
import { estimateTravel, Travel, travelTimes } from "./travel";
import { embed, cosine } from "./embeddings";
import { likedMap, matchNotes, Note } from "./notes";
import { likedScore, Parts, rankCandidates, ratingScore, travelScore, vibeScore } from "../rank";

export type RecommendInput = {
  query: string; vibe?: string; area?: string; city?: string; lat?: number; lng?: number;
  maxTravelMin?: number; mode?: TravelMode; openNow?: boolean; maxPriceLevel?: number;
};

export type Pick = Place & {
  travelMin: number; travelEstimated: boolean; score: number; parts: Parts; reasons: string[];
};

export type RecommendResult = {
  origin?: { lat: number; lng: number; label: string }; picks: Pick[]; tasteContext: Note[]; note?: string; error?: string;
};

// Every scored candidate, not only the picks. Telemetry and the weight tuner need the ones that lost too.
export type RankingTrace = {
  weights: Weights; maxTravelMin: number; mode: TravelMode;
  candidates: {
    id: string; name: string; type?: string; rating?: number; travelMin: number; travelEstimated: boolean;
    disliked: boolean; parts: Parts; picked: boolean;
  }[];
};

export async function recommendPlaces(input: RecommendInput, onTrace?: (t: RankingTrace) => void): Promise<RecommendResult> {
  const mode = input.mode ?? "drive";
  const maxMin = input.maxTravelMin ?? 30;

  // 1. Work out where "here" is. A named area wins over the device location.
  let origin: { lat: number; lng: number; label: string } | undefined;
  const hasCoords = typeof input.lat === "number" && typeof input.lng === "number";
  if (input.area || (input.city && !hasCoords)) {
    const g = await geocode([input.area, input.city].filter(Boolean).join(", "));
    if (g) origin = { lat: g.lat, lng: g.lng, label: g.formattedAddress };
  }
  if (!origin && !input.area && hasCoords) origin = { lat: input.lat!, lng: input.lng!, label: "your location" };
  if (!origin) {
    return { picks: [], tasteContext: [], error: input.area ? `Could not find the area "${input.area}".` : "I need a location: an area name or the user's coordinates." };
  }

  // Search near the origin. If every place found is beyond the travel limit, search once more strictly inside it.
  const near = await searchAndRank(input, origin, mode, maxMin, false);
  const best = near.tooFar ? await searchAndRank(input, origin, mode, maxMin, true) : near;
  if (best.trace) onTrace?.(best.trace);
  return best.result;
}

async function searchAndRank(
  input: RecommendInput, origin: { lat: number; lng: number; label: string }, mode: TravelMode, maxMin: number, strict: boolean
): Promise<{ result: RecommendResult; trace?: RankingTrace; tooFar?: boolean }> {
  // 2. Live search (facts come from Google, never from the model).
  // The strict area is half as wide: roads wind and traffic is slow, so its edge should really be reachable in time.
  const radiusM = Math.max(500, maxMin * CONFIG.speed[mode] * (strict ? 0.5 : 1));
  const textQuery = [input.query, input.vibe].filter(Boolean).join(" ");
  let candidates = await searchPlaces({ query: textQuery, lat: origin.lat, lng: origin.lng, radiusM, strict, openNow: input.openNow });
  if (typeof input.maxPriceLevel === "number") {
    candidates = candidates.filter((p) => p.priceLevel === undefined || p.priceLevel <= input.maxPriceLevel!);
  }
  if (candidates.length === 0) return { result: { origin, picks: [], tasteContext: [], note: "No places matched. Try a wider area or fewer constraints." } };

  // 3. In parallel: your past ratings, and embeddings + RAG over your notes.
  const vibeText = [input.query, input.vibe].filter(Boolean).join(". ");
  const [rated, taste] = await Promise.all([
    likedMap(candidates.map((p) => p.id)).catch(warn("likedMap", {} as Record<string, boolean>)),
    compareWithTaste(vibeText, candidates, input.city),
  ]);

  // 4. Score every candidate on four factors (lib/rank.ts).
  const score = (travel: Record<string, Travel>) => candidates.map((place, i) => ({
    id: place.id, place, travelMin: travel[place.id].minutes, travelEstimated: travel[place.id].estimated,
    disliked: rated[place.id] === false, similarTo: taste.similarTo[i],
    parts: {
      vibe: vibeScore(taste.vibe[i]),
      rating: ratingScore(place.rating, place.ratingCount),
      travel: travelScore(travel[place.id].minutes, maxMin),
      liked: likedScore(rated[place.id], taste.toLiked[i], taste.toDisliked[i]),
    },
  }));

  // 5. A first ranking on estimated travel decides which places get live, traffic-aware routes first.
  //    Then everything is scored again with the live times.
  const estimates = Object.fromEntries(candidates.map((p) => [p.id, estimateTravel(origin, p, mode)]));
  const first = rankCandidates(score(estimates), maxMin).map((c) => c.place);
  const order = [...first, ...candidates.filter((p) => !first.includes(p))];
  const scorable = score(await travelTimes(origin, order, mode));
  const top = rankCandidates(scorable, maxMin).slice(0, CONFIG.topN);

  const picks: Pick[] = top.map(({ place: p, travelMin, travelEstimated, score, parts, similarTo }) => {
    const reasons = [`${travelMin} min ${mode.replace("_", "-")}${travelEstimated ? " (estimated)" : ""}`];
    if (p.rating) reasons.push(`${p.rating.toFixed(1)} stars from ${p.ratingCount ?? 0} ratings`);
    if (parts.vibe > 0.5) reasons.push("strong match for the vibe you asked for");
    if (rated[p.id] === true) reasons.push("you liked it before");
    else if (parts.liked >= 0.3 && similarTo) reasons.push(`similar to ${similarTo}, which you liked`);
    return { ...p, travelMin, travelEstimated, score, parts, reasons };
  });

  const picked = new Set(picks.map((p) => p.id));
  const trace: RankingTrace = {
    weights: CONFIG.weights, maxTravelMin: maxMin, mode,
    candidates: scorable.map((c) => ({
      id: c.id, name: c.place.name, type: c.place.type, rating: c.place.rating, travelMin: c.travelMin,
      travelEstimated: c.travelEstimated, disliked: c.disliked, parts: c.parts, picked: picked.has(c.id),
    })),
  };
  return {
    trace, tooFar: scorable.every((c) => c.travelMin > maxMin),
    result: {
      origin, picks, tasteContext: taste.notes.slice(0, 3),
      note: picks.length === 0 ? "Places were found but none are within the travel-time limit." : undefined,
    },
  };
}

function warn<T>(what: string, fallback: T) {
  return (e: unknown) => { console.error(`${what} failed:`, (e as Error).message); return fallback; };
}

// Embeds the request and all candidates in one call, retrieves your nearest notes with pgvector, then
// measures how close each candidate is to the request (vibe) and to the notes you liked or disliked.
async function compareWithTaste(vibeText: string, candidates: Place[], city?: string) {
  const out = {
    notes: [] as Note[], vibe: candidates.map(() => (CONFIG.similarity.low + CONFIG.similarity.high) / 2), toLiked: candidates.map(() => 0), toDisliked: candidates.map(() => 0),
    similarTo: candidates.map((): string | undefined => undefined),
  };
  const vecs = await embed([vibeText, ...candidates.map((p) => `${p.name}. ${p.type ?? ""}. ${p.summary ?? ""}`)])
    .catch(warn("vibe embedding", null));
  if (!vecs) return out; // neutral scores: ranking still works on rating and travel time
  const [query, ...places] = vecs;
  out.vibe = places.map((v) => cosine(query, v));
  const notes = await matchNotes(query, city, CONFIG.tasteNotes).catch(warn("note retrieval", []));
  places.forEach((v, i) => {
    for (const n of notes) {
      const s = cosine(v, n.vector);
      if (n.liked === true && s > out.toLiked[i]) { out.toLiked[i] = s; out.similarTo[i] = n.name; }
      if (n.liked === false && s > out.toDisliked[i]) out.toDisliked[i] = s;
    }
  });
  out.notes = notes.map(({ vector: _vector, ...n }) => n);
  return out;
}
