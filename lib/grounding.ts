// Checks a reply against the tool results it was written from. No model involved: it pulls out the
// factual claims (place names, minutes, ratings, review counts, "open now", rupee amounts) and looks
// each one up. Runs on every live chat reply and in the eval.
import type { Pick } from "./tools/recommend";

export type Evidence = {
  picks: Pick[];
  noteNames: string[];
  text: string; // what the user said, plus their retrieved notes: numbers quoted from here are fine
};
export type Claim = { kind: "place" | "minutes" | "rating" | "reviews" | "open_now" | "price"; text: string; grounded: boolean };
export type Grounding = { total: number; grounded: number; score: number | null; ungrounded: Claim[] };

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const num = (s: string) => parseFloat(s.replace(/,/g, "")) * (/k$/i.test(s) ? 1000 : 1);

const MINUTES = /(\d+)(?:\s*(?:-|–|to)\s*(\d+))?[\s-]*min(?:ute)?s?\b/gi;
const RATING = /(\d(?:\.\d)?)\s*(?:★|⭐|-?stars?\b|\/\s*5\b)|\brat(?:ed|ing)(?:\s+(?:of|at|is))?\s+(\d(?:\.\d)?)\b/gi;
const REVIEWS = /(\d[\d,]*(?:\.\d+)?k?)\+?\s+(?:google\s+)?(?:reviews|ratings)\b/gi;
const PRICE = /(?:₹|\brs\.?|\binr)\s*(\d[\d,]*)|(\d[\d,]*)\s*rupees/gi;
const OPEN = /\b(?:open\s+(?:right\s+)?now|currently\s+open)\b/i;
const NEGATED = /\b(?:not|no|none|isn't|aren't|closed|confirm|if|whether)\b|n't\b/i;

const sameName = (a: string, b: string) => a === b || ` ${a} `.includes(` ${b} `) || ` ${b} `.includes(` ${a} `);

// The picks a reply actually talks about, so the cards under it always match the text.
export function mentionedPicks(reply: string, picks: Pick[]): Pick[] {
  const bold = [...reply.matchAll(/\*\*(.+?)\*\*/g)].map((m) => norm(m[1])).filter(Boolean);
  return picks.filter((p) => { const n = norm(p.name); return n && bold.some((b) => sameName(n, b)); });
}

export function checkGrounding(reply: string, ev: Evidence): Grounding {
  const claims: Claim[] = [];
  const context = norm(ev.text);
  const userMinutes = [...ev.text.matchAll(MINUTES)].flatMap((m) => [m[1], m[2]]).filter(Boolean).map(Number);
  const userPrices = [...ev.text.matchAll(PRICE)].map((m) => num(m[1] ?? m[2]));
  const add = (kind: Claim["kind"], text: string, grounded: boolean) => claims.push({ kind, text: text.trim(), grounded });

  // The system prompt puts place names, and only place names, in bold.
  const known = [...ev.picks.map((p) => p.name), ...ev.noteNames].map(norm);
  for (const m of reply.matchAll(/\*\*(.+?)\*\*/g)) {
    const n = norm(m[1]);
    if (n) add("place", m[1], known.some((k) => k === n || ` ${k} `.includes(` ${n} `)) || ` ${context} `.includes(` ${n} `));
  }

  for (const line of reply.split("\n")) {
    let subject: Pick[] = ev.picks; // carried through a line, so "It is 12 min away" is checked against the place just named
    for (const sentence of line.split(/(?<=[.!?;])\s+/)) {
      const s = ` ${norm(sentence)} `;
      const named = ev.picks.filter((p) => norm(p.name) && s.includes(` ${norm(p.name)} `));
      if (named.length > 0) subject = named;

      for (const m of sentence.matchAll(MINUTES)) {
        const lo = Number(m[1]), hi = Number(m[2] ?? m[1]);
        add("minutes", m[0], subject.some((p) => p.travelMin >= lo && p.travelMin <= hi) || (userMinutes.includes(lo) && userMinutes.includes(hi)));
      }
      for (const m of sentence.matchAll(RATING)) {
        const r = parseFloat(m[1] ?? m[2]);
        add("rating", m[0], subject.some((p) => p.rating !== undefined && Math.abs(p.rating - r) < 0.05));
      }
      for (const m of sentence.matchAll(REVIEWS)) {
        const n = num(m[1]); // allow rounding, e.g. "2k reviews" for 1,960
        add("reviews", m[0], subject.some((p) => p.ratingCount !== undefined && Math.abs(p.ratingCount - n) <= Math.max(1, p.ratingCount * 0.05)));
      }
      for (const m of sentence.matchAll(PRICE)) add("price", m[0], userPrices.includes(num(m[1] ?? m[2])));
      if (OPEN.test(sentence) && !NEGATED.test(sentence) && ev.picks.length > 0) {
        add("open_now", sentence, subject.every((p) => p.openNow === true));
      }
    }
  }
  const grounded = claims.filter((c) => c.grounded).length;
  return { total: claims.length, grounded, score: claims.length ? grounded / claims.length : null, ungrounded: claims.filter((c) => !c.grounded) };
}
