import assert from "node:assert/strict";
import { test } from "node:test";
import { recommendPlaces } from "../lib/tools/recommend";

test("searches again inside the limit only when everything found is too far", async () => {
  Object.assign(process.env, { GOOGLE_MAPS_API_KEY: "x", GEMINI_API_KEY: "x", SUPABASE_URL: "http://db.test", SUPABASE_SERVICE_ROLE_KEY: "x" });
  const place = (id: string, lat: number) => ({ id, displayName: { text: id }, location: { latitude: lat, longitude: 77.6 } });
  let strictSearches = 0, nearby = false;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url instanceof Request ? url.url : url);
    // Everything except Places is down: the app must still rank on rating and estimated travel time.
    if (!u.includes("places.googleapis.com")) return new Response("{}", { status: 400 });
    const strict = Boolean(JSON.parse(String(init?.body)).locationRestriction);
    if (strict) strictSearches++;
    return Response.json({ places: [strict || nearby ? place("near", 12.91) : place("far", 14)] });
  }) as typeof fetch;
  try {
    const input = { query: "view", lat: 12.9, lng: 77.6, maxTravelMin: 20 };
    assert.deepEqual((await recommendPlaces(input)).picks.map((p) => p.id), ["near"]);
    assert.equal(strictSearches, 1);
    // An area named while standing about 9 km away: look there, but measure travel from the user.
    nearby = true;
    const there = await recommendPlaces({ query: "view", area: "Somewhere", lat: 12.83, lng: 77.6 });
    assert.equal(there.picks[0].travelFrom, "you");
    assert.ok(there.picks[0].travelMin >= 20, `measured ${there.picks[0].travelMin} min`);
    assert.deepEqual((await recommendPlaces(input)).picks.map((p) => p.id), ["near"]);
    assert.equal(strictSearches, 1);
  } finally {
    globalThis.fetch = realFetch;
  }
});
