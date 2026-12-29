import { CONFIG } from "../config";
import { need } from "../env";
import type { Bounds } from "./geocode";

export type Place = {
  id: string; name: string; address: string; lat: number; lng: number;
  rating?: number; ratingCount?: number; priceLevel?: number; openNow?: boolean;
  weekdayHours?: string[]; mapsUrl: string; summary?: string; type?: string;
};

const PRICE: Record<string, number> = {
  PRICE_LEVEL_FREE: 0, PRICE_LEVEL_INEXPENSIVE: 1, PRICE_LEVEL_MODERATE: 2,
  PRICE_LEVEL_EXPENSIVE: 3, PRICE_LEVEL_VERY_EXPENSIVE: 4,
};

const FIELD_MASK = [
  "places.id", "places.displayName", "places.formattedAddress", "places.location",
  "places.rating", "places.userRatingCount", "places.priceLevel",
  "places.regularOpeningHours", "places.currentOpeningHours", "places.googleMapsUri", "places.editorialSummary",
  "places.primaryTypeDisplayName",
].join(",");

type RawPlace = {
  id: string; displayName?: { text: string }; formattedAddress?: string;
  location?: { latitude: number; longitude: number }; rating?: number; userRatingCount?: number;
  priceLevel?: string; regularOpeningHours?: { openNow?: boolean; weekdayDescriptions?: string[] };
  currentOpeningHours?: { openNow?: boolean };
  googleMapsUri?: string; editorialSummary?: { text: string }; primaryTypeDisplayName?: { text: string };
};

// A bias prefers nearby places but can still return famous ones far away. "strict" returns nothing outside the area.
function area(a: { lat?: number; lng?: number; radiusM?: number; strict?: boolean; bounds?: Bounds }) {
  if (a.bounds) return { locationRestriction: { rectangle: a.bounds } };
  if (a.lat === undefined || a.lng === undefined) return {};
  const radius = Math.min(a.radiusM ?? 5000, 50000);
  return a.strict
    ? { locationRestriction: { rectangle: box(a.lat, a.lng, radius) } }
    : { locationBias: { circle: { center: { latitude: a.lat, longitude: a.lng }, radius } } };
}

function box(lat: number, lng: number, radiusM: number) {
  const dLat = radiusM / 111_320, dLng = dLat / Math.max(0.1, Math.cos((lat * Math.PI) / 180));
  return { low: { latitude: lat - dLat, longitude: lng - dLng }, high: { latitude: lat + dLat, longitude: lng + dLng } };
}

export async function searchPlaces(args: {
  query: string; lat?: number; lng?: number; radiusM?: number; strict?: boolean; bounds?: Bounds; openNow?: boolean; maxResults?: number;
}): Promise<Place[]> {
  const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": need("GOOGLE_MAPS_API_KEY"),
      "X-Goog-FieldMask": FIELD_MASK,
    },
    body: JSON.stringify({
      textQuery: args.query,
      pageSize: args.maxResults ?? CONFIG.maxCandidates,
      openNow: args.openNow || undefined,
      ...area(args),
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Places API ${res.status}: ${await res.text()}`);
  const data = (await res.json()) as { places?: RawPlace[] };
  return (data.places ?? [])
    .filter((p) => p.location)
    .map((p) => ({
      id: p.id,
      name: p.displayName?.text ?? "Unknown",
      address: p.formattedAddress ?? "",
      lat: p.location!.latitude,
      lng: p.location!.longitude,
      rating: p.rating,
      ratingCount: p.userRatingCount,
      priceLevel: p.priceLevel ? PRICE[p.priceLevel] : undefined,
      openNow: p.currentOpeningHours?.openNow ?? p.regularOpeningHours?.openNow,
      weekdayHours: p.regularOpeningHours?.weekdayDescriptions,
      mapsUrl: p.googleMapsUri ?? `https://www.google.com/maps/place/?q=place_id:${p.id}`,
      summary: p.editorialSummary?.text,
      type: p.primaryTypeDisplayName?.text,
    }));
}
