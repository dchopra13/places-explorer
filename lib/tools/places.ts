import { CONFIG } from "../config";
import { need } from "../env";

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

export async function searchPlaces(args: {
  query: string; lat?: number; lng?: number; radiusM?: number; openNow?: boolean; maxResults?: number;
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
      locationBias: args.lat !== undefined && args.lng !== undefined
        ? { circle: { center: { latitude: args.lat, longitude: args.lng }, radius: Math.min(args.radiusM ?? 5000, 50000) } }
        : undefined,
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
