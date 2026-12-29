// Pure, deterministic ranking: same inputs always give the same order. No model, no network.
// Used by the live app (lib/tools/recommend.ts) and by the weight tuner (scripts/tune.ts).
import { CONFIG, Weights } from "./config";

export type Parts = { vibe: number; rating: number; travel: number; liked: number };
export type Scorable = { id: string; travelMin: number; disliked: boolean; parts: Parts };

const clamp = (x: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));

// Shrinks ratings with few reviews toward 4.0, then maps 3.0 -> 0 and 5.0 -> 1.
export function ratingScore(rating?: number, count?: number): number {
  if (!rating) return 0.4;
  const c = count ?? 0;
  const adj = (rating * c + 4.0 * 50) / (c + 50);
  return clamp((adj - 3) / 2);
}

// 1 at the near end of the allowed range, 0 at the far end. The near end is 0 unless the user set a minimum.
export function travelScore(minutes: number, maxMinutes: number, minMinutes = 0): number {
  return maxMinutes > minMinutes ? clamp(1 - (minutes - minMinutes) / (maxMinutes - minMinutes)) : 0;
}

export function vibeScore(cosineSim: number): number {
  const { low, high } = CONFIG.similarity;
  return clamp((cosineSim - low) / (high - low));
}

// The personal-taste factor. A place you liked scores 1. An unrated place scores up to 0.6
// when it resembles notes you liked, reduced when it resembles notes you disliked.
export function likedScore(exact: boolean | undefined, simToLiked: number, simToDisliked: number): number {
  if (exact === true) return 1;
  return 0.6 * clamp(vibeScore(simToLiked) - vibeScore(simToDisliked));
}

export function totalScore(parts: Parts, w: Weights = CONFIG.weights): number {
  return w.vibe * parts.vibe + w.rating * parts.rating + w.travel * parts.travel + w.liked * parts.liked;
}

// Hard rules first (disliked, too far, too close), then score, then place id so ties never reorder.
export function eligible(c: Scorable, maxMinutes: number, minMinutes = 0): boolean {
  return !c.disliked && c.travelMin <= maxMinutes && c.travelMin >= minMinutes;
}

export function rankCandidates<T extends Scorable>(
  cands: T[], maxMinutes: number, w: Weights = CONFIG.weights, minMinutes = 0
): (T & { score: number })[] {
  return cands
    .filter((c) => eligible(c, maxMinutes, minMinutes))
    .map((c) => ({ ...c, score: totalScore(c.parts, w) }))
    .sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
}
