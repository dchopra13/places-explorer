// Pure helpers behind `npm run eval` and `npm run tune`, kept separate from I/O so they can be tested.
import { Weights } from "./config";
import type { Grounding } from "./grounding";
import { eligible, rankCandidates, Scorable } from "./rank";
import type { Pick, RankingTrace } from "./tools/recommend";

export type Checks = {
  clarify?: boolean; allowClarify?: boolean; minPicks?: number; openNow?: boolean; area?: string;
  mode?: string; maxTravelMin?: number; maxPriceLevel?: number; any?: string[];
};
export type EvalQuery = { id: string; q: string; expect: string; checks: Checks };
export type ChatResponse = {
  reply: string; picks: Pick[]; toolCalls: { name: string; input: Record<string, unknown>; ok: boolean }[];
  ranking: RankingTrace | null; grounding: Grounding; latencyMs: number; error?: string;
};

// Returns the list of failed checks. Empty means the query passed.
export function runChecks(c: Checks, r: ChatResponse): string[] {
  const asked = r.picks.length === 0 && r.reply.includes("?") && !/\*\*/.test(r.reply);
  if (c.clarify) return asked ? [] : ["should ask one clarifying question and name no places"];
  if (c.allowClarify && asked) return [];

  const fails: string[] = [];
  const need = (ok: boolean, msg: string) => { if (!ok) fails.push(msg); };
  const call = r.toolCalls.filter((t) => t.name === "recommend_places" && t.ok).at(-1);
  if (!call) return ["recommend_places was not called successfully"];
  const arg = call.input;
  if (c.minPicks) need(r.picks.length >= c.minPicks, `expected at least ${c.minPicks} pick(s), got ${r.picks.length}`);
  if (c.area) need(String([arg.area, arg.city]).toLowerCase().includes(c.area), `searched "${arg.area ?? ""}" instead of ${c.area}`);
  if (c.mode) need(arg.mode === c.mode, `mode was ${arg.mode ?? "default (drive)"}, not ${c.mode}`);
  if (c.openNow) {
    need(arg.openNow === true, "did not ask for open-now places");
    need(r.picks.every((p) => p.openNow === true), "a pick is not confirmed open now");
  }
  if (c.maxTravelMin) need(r.picks.every((p) => p.travelMin <= c.maxTravelMin!), `a pick is over ${c.maxTravelMin} min away`);
  if (c.maxPriceLevel) need(r.picks.every((p) => (p.priceLevel ?? 0) <= c.maxPriceLevel!), `a pick is above price level ${c.maxPriceLevel}`);
  if (c.any && r.picks.length) {
    const hit = (p: Pick) => c.any!.some((k) => `${p.name} ${p.type ?? ""} ${p.summary ?? ""}`.toLowerCase().includes(k));
    need(r.picks.filter(hit).length * 2 >= r.picks.length, "most picks are the wrong kind of place");
  }
  return fails;
}

export function percentile(xs: number[], p: number): number {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)] : NaN;
}

// ---- Weight tuning ----

export type LabelledQuery = { id: string; maxTravelMin: number; minTravelMin?: number; candidates: Scorable[]; relevance: Record<string, number> };

// NDCG@3: 1.0 means the three best-labelled places are on top in the best order.
export function ndcg(q: LabelledQuery, w: Weights, k = 3): number {
  const dcg = (rels: number[]) => rels.slice(0, k).reduce((s, r, i) => s + (2 ** r - 1) / Math.log2(i + 2), 0);
  const ranked = rankCandidates(q.candidates, q.maxTravelMin, w, q.minTravelMin).map((c) => q.relevance[c.id]);
  const ideal = dcg([...ranked].sort((a, b) => b - a));
  return ideal ? dcg(ranked) / ideal : 0;
}

// A query can only teach us about weights if every candidate is labelled and the labels differ.
export function usable(q: LabelledQuery): boolean {
  const rels = q.candidates.filter((c) => eligible(c, q.maxTravelMin, q.minTravelMin)).map((c) => q.relevance[c.id]);
  return rels.length > 1 && rels.every((r) => r !== undefined) && new Set(rels).size > 1;
}

// Every split of 1.0 into four weights in steps of 0.05, each at least 0.05.
export function weightGrid(): Weights[] {
  const out: Weights[] = [];
  for (let a = 1; a <= 17; a++) for (let b = 1; a + b <= 18; b++) for (let c = 1; a + b + c <= 19; c++) {
    out.push({ vibe: a / 20, rating: b / 20, travel: c / 20, liked: (20 - a - b - c) / 20 });
  }
  return out;
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

export function tune(queries: LabelledQuery[], current: Weights) {
  const grid = weightGrid();
  const dist = (w: Weights) => (w.vibe - current.vibe) ** 2 + (w.rating - current.rating) ** 2 + (w.travel - current.travel) ** 2 + (w.liked - current.liked) ** 2;
  grid.sort((a, b) => dist(a) - dist(b)); // on a tie the weights closest to today's win
  const table = grid.map((w) => queries.map((q) => ndcg(q, w)));
  const bestWithout = (skip: number) => {
    let best = 0, bestScore = -1;
    table.forEach((row, i) => {
      const s = row.reduce((t, x, j) => (j === skip ? t : t + x), 0);
      if (s > bestScore + 1e-9) { best = i; bestScore = s; }
    });
    return best;
  };
  const best = bestWithout(-1);
  return {
    weights: grid[best],
    baseline: mean(queries.map((q) => ndcg(q, current))),
    fitted: mean(table[best]),
    // Leave-one-out: each query is scored with weights chosen without looking at it. This is the honest number.
    heldOut: mean(queries.map((_, j) => table[bestWithout(j)][j])),
  };
}

// ---- CSV ----

export const csvCell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""').replace(/\r?\n/g, " ")}"`;

export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [[]];
  let cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { rows.at(-1)!.push(cell); cell = ""; }
    else if (ch === "\n") { rows.at(-1)!.push(cell); cell = ""; rows.push([]); }
    else if (ch !== "\r" && ch !== "\uFEFF") cell += ch;
  }
  rows.at(-1)!.push(cell);
  const [head, ...body] = rows.filter((r) => r.length > 1);
  return (body ?? []).map((r) => Object.fromEntries((head ?? []).map((h, i) => [h, r[i] ?? ""])));
}
