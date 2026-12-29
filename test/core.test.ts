import assert from "node:assert/strict";
import { test } from "node:test";
import { CONFIG } from "../lib/config";
import { ChatResponse, csvCell, LabelledQuery, ndcg, parseCsv, runChecks, tune, usable, weightGrid } from "../lib/eval";
import { checkGrounding, mentionedPicks } from "../lib/grounding";
import { likedScore, rankCandidates, ratingScore, Scorable, totalScore, travelScore } from "../lib/rank";
import type { Pick } from "../lib/tools/recommend";

const pick = (o: Partial<Pick>): Pick => ({
  id: "a", name: "Blue Cafe", address: "", lat: 0, lng: 0, mapsUrl: "", travelMin: 12, travelEstimated: false, travelFrom: "you", score: 1,
  parts: { vibe: 1, rating: 1, travel: 1, liked: 0 }, reasons: [], rating: 4.5, ratingCount: 1960, openNow: true, ...o,
});
const cand = (id: string, parts: Partial<Scorable["parts"]>, o: Partial<Scorable> = {}): Scorable => ({
  id, travelMin: 10, disliked: false, parts: { vibe: 0, rating: 0, travel: 0, liked: 0, ...parts }, ...o,
});

test("weights sum to 1 and a perfect place scores 1", () => {
  assert.ok(Math.abs(totalScore({ vibe: 1, rating: 1, travel: 1, liked: 1 }) - 1) < 1e-9);
});
test("a 4.9 from 3 reviews does not beat a 4.6 from 2,000", () => {
  assert.ok(ratingScore(4.6, 2000) > ratingScore(4.9, 3));
});
test("liked places beat similar places, and resembling a disliked place cancels the boost", () => {
  assert.equal(likedScore(true, 0, 0), 1);
  assert.ok(likedScore(undefined, 0.87, 0) > 0.5 && likedScore(undefined, 0.87, 0) < 1);
  assert.equal(likedScore(undefined, 0.8, 0.8), 0);
});
test("ranking drops disliked and too-far places and does not depend on input order", () => {
  const cs = [cand("b", { vibe: 1 }), cand("a", { vibe: 1 }), cand("bad", { vibe: 1 }, { disliked: true }), cand("far", { vibe: 1 }, { travelMin: 31 })];
  assert.deepEqual(rankCandidates(cs, 30).map((c) => c.id), ["a", "b"]);
  assert.deepEqual(rankCandidates([...cs].reverse(), 30).map((c) => c.id), ["a", "b"]);
});

test("a minimum travel time removes nearby places and stops rewarding closeness below it", () => {
  const cs = [cand("home", {}, { travelMin: 5 }), cand("ok", {}, { travelMin: 35 }), cand("far", {}, { travelMin: 70 })];
  assert.deepEqual(rankCandidates(cs, 60, CONFIG.weights, 30).map((c) => c.id), ["ok"]);
  assert.equal(travelScore(30, 60, 30), 1);
  assert.equal(travelScore(60, 60, 30), 0);
});

const ev = { picks: [pick({}), pick({ id: "b", name: "Red Bar", travelMin: 20, rating: 4.1, ratingCount: 300, openNow: false })], noteNames: ["Old Haunt"], text: "cafe under 25 minutes" };
test("grounding accepts facts that match the tools", () => {
  const g = checkGrounding("**Blue Cafe** is 12 min away, rated 4.5 from about 2k reviews. It is open now, well under 25 minutes.\n**Red Bar** is a 20-minute drive, like **Old Haunt**.", ev);
  assert.deepEqual(g.ungrounded, []);
  assert.equal(g.total, 9);
});
test("grounding catches invented places, swapped numbers, wrong hours and made-up prices", () => {
  const kinds = (s: string) => checkGrounding(s, ev).ungrounded.map((c) => c.kind);
  assert.deepEqual(kinds("Try **Green Room**."), ["place"]);
  assert.deepEqual(kinds("**Blue Cafe** is 20 min away."), ["minutes"]);
  assert.deepEqual(kinds("**Red Bar** has 4.5 stars."), ["rating"]);
  assert.deepEqual(kinds("**Red Bar** is open now."), ["open_now"]);
  assert.deepEqual(kinds("Red Bar is not open now."), []);
  assert.deepEqual(kinds("Expect to pay ₹800."), ["price"]);
  assert.equal(checkGrounding("Which area are you in?", ev).score, null);
});

test("cards follow the places a reply names", () => {
  assert.deepEqual(mentionedPicks("Go to **Red Bar** tonight.", ev.picks).map((p) => p.id), ["b"]);
  assert.deepEqual(mentionedPicks("Nothing fits.", ev.picks), []);
});

test("eval checks look at both the tool arguments and the picks", () => {
  const r: ChatResponse = {
    reply: "**Blue Cafe**", picks: [pick({})], ranking: null, latencyMs: 1, grounding: { total: 0, grounded: 0, score: null, ungrounded: [] },
    toolCalls: [{ name: "recommend_places", input: { area: "Indiranagar", openNow: true, mode: "walk" }, ok: true }],
  };
  assert.deepEqual(runChecks({ minPicks: 1, openNow: true, area: "indiranagar", mode: "walk", maxTravelMin: 12, any: ["cafe"] }, r), []);
  assert.equal(runChecks({ mode: "drive", maxTravelMin: 5, any: ["park"], area: "goa" }, r).length, 4);
  assert.equal(runChecks({ clarify: true }, r).length, 1);
  assert.deepEqual(runChecks({ clarify: true }, { ...r, picks: [], reply: "Which area?" }), []);
});

test("the tuner recovers weights when labels follow one factor, and never sees unusable queries", () => {
  assert.equal(weightGrid().length, 969);
  assert.ok(weightGrid().every((w) => Math.abs(w.vibe + w.rating + w.travel + w.liked - 1) < 1e-9));
  const qs: LabelledQuery[] = Array.from({ length: 8 }, (_, i) => ({
    id: `q${i}`, maxTravelMin: 30, relevance: { a: 2, b: 0, c: 1 },
    candidates: [cand("a", { travel: 0.9, rating: 0.1 }), cand("b", { travel: 0.1, rating: 1 }), cand("c", { travel: 0.5, rating: 0.5 })],
  }));
  assert.ok(qs.every(usable));
  const r = tune(qs, CONFIG.weights);
  assert.ok(r.baseline < 1 && r.fitted === 1 && r.heldOut === 1 && r.weights.travel > r.weights.rating);
  assert.equal(ndcg(qs[0], r.weights), 1);
  assert.equal(usable({ ...qs[0], relevance: { a: 1, b: 1, c: 1 } }), false);
  assert.equal(usable({ ...qs[0], relevance: { a: 1, b: 0 } }), false);
});
test("CSV survives commas, quotes and Excel line endings", () => {
  const text = ["name,relevance", [csvCell('A "B", C'), csvCell(2)].join(",")].join("\r\n");
  assert.deepEqual(parseCsv(text), [{ name: 'A "B", C', relevance: "2" }]);
});
