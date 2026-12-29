import { need } from "../env";

export type Bounds = { low: { latitude: number; longitude: number }; high: { latitude: number; longitude: number } };

export type GeoResult = { lat: number; lng: number; formattedAddress: string; bounds?: Bounds };

// Areas repeat a lot ("Indiranagar"), so a short in-memory cache saves free-tier calls.
const cache = new Map<string, GeoResult>();

// Uses Places text search instead of the separate Geocoding API, so the app needs only two Google APIs.
export async function geocode(text: string): Promise<GeoResult | null> {
  const key = text.trim().toLowerCase();
  const hit = cache.get(key);
  if (hit) return hit;
  const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": need("GOOGLE_MAPS_API_KEY"),
      "X-Goog-FieldMask": "places.formattedAddress,places.location,places.viewport",
    },
    body: JSON.stringify({ textQuery: text, pageSize: 1 }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Places API ${res.status}: ${await res.text()}`);
  const data = (await res.json()) as { places?: { formattedAddress?: string; location?: { latitude: number; longitude: number }; viewport?: Bounds }[] };
  const p = data.places?.[0];
  if (!p?.location) return null;
  const out = { lat: p.location.latitude, lng: p.location.longitude, formattedAddress: p.formattedAddress ?? text, bounds: p.viewport };
  if (cache.size < 500) cache.set(key, out);
  return out;
}
