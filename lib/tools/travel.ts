import { CONFIG, TravelMode } from "../config";
import { need } from "../env";

export type Travel = { minutes: number; meters: number; estimated: boolean };
type LatLng = { lat: number; lng: number };
type Point = LatLng & { id: string };

const MODE: Record<TravelMode, string> = {
  drive: "DRIVE", two_wheeler: "TWO_WHEELER", transit: "TRANSIT", bicycle: "BICYCLE", walk: "WALK",
};

export function haversineM(a: LatLng, b: LatLng) {
  const R = 6371000, rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Straight-line distance x 1.4 detour factor at a typical speed. Used when no live route is available.
export function estimateTravel(o: LatLng, d: LatLng, mode: TravelMode): Travel {
  const meters = haversineM(o, d) * 1.4;
  return { minutes: Math.round(meters / CONFIG.speed[mode]), meters: Math.round(meters), estimated: true };
}

class RoutesError extends Error {
  constructor(public status: number, body: string) { super(`Routes API ${status}: ${body}`); }
}

async function routes<T>(path: string, fieldMask: string, mode: TravelMode, body: object): Promise<T> {
  const res = await fetch(`https://routes.googleapis.com/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Goog-Api-Key": need("GOOGLE_MAPS_API_KEY"), "X-Goog-FieldMask": fieldMask },
    body: JSON.stringify({
      ...body, travelMode: MODE[mode],
      ...(mode === "drive" || mode === "two_wheeler" ? { routingPreference: "TRAFFIC_AWARE" } : {}),
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new RoutesError(res.status, await res.text());
  return (await res.json()) as T;
}

const location = (p: LatLng) => ({ location: { latLng: { latitude: p.lat, longitude: p.lng } } });
const live = (duration: string, meters?: number): Travel => ({ minutes: Math.round(parseInt(duration, 10) / 60), meters: meters ?? 0, estimated: false });

// One request for every destination.
async function byMatrix(origin: LatLng, dests: Point[], mode: TravelMode, out: Record<string, Travel>) {
  const rows = await routes<{ destinationIndex?: number; duration?: string; distanceMeters?: number; condition?: string }[]>(
    "distanceMatrix/v2:computeRouteMatrix", "originIndex,destinationIndex,duration,distanceMeters,status,condition", mode,
    { origins: [{ waypoint: location(origin) }], destinations: dests.map((d) => ({ waypoint: location(d) })) });
  for (const r of rows) {
    if (r.condition === "ROUTE_EXISTS" && r.duration) out[dests[r.destinationIndex ?? 0].id] = live(r.duration, r.distanceMeters);
  }
}

// One request per destination, so only for the first few.
async function byRoute(origin: LatLng, dests: Point[], mode: TravelMode, out: Record<string, Travel>) {
  const results = await Promise.allSettled(dests.map(async (d) => {
    const data = await routes<{ routes?: { duration?: string; distanceMeters?: number }[] }>(
      "directions/v2:computeRoutes", "routes.duration,routes.distanceMeters", mode,
      { origin: location(origin), destination: location(d) });
    const r = data.routes?.[0];
    if (r?.duration) out[d.id] = live(r.duration, r.distanceMeters);
  }));
  const failed = results.find((r) => r.status === "rejected");
  if (failed) console.error("computeRoutes:", (failed.reason as Error).message);
}

let matrixBlocked = false; // remembered after the first refusal, so later requests skip the attempt

// Live, traffic-aware travel times. Pass destinations most promising first: a key without access to the
// route matrix (Google's free demo key) gets live routes for the first few only, and the rest are estimated.
export async function travelTimes(origin: LatLng, dests: Point[], mode: TravelMode = "drive"): Promise<Record<string, Travel>> {
  const out: Record<string, Travel> = {};
  if (dests.length === 0) return out;
  let matrixOk = false;
  if (!matrixBlocked) {
    try {
      await byMatrix(origin, dests, mode, out);
      matrixOk = true;
    } catch (e) {
      if (e instanceof RoutesError && e.status === 403) matrixBlocked = true;
      console.error("route matrix unavailable, using single routes:", (e as Error).message);
    }
  }
  if (!matrixOk) await byRoute(origin, dests.slice(0, CONFIG.liveRoutes), mode, out);

  // Scale the remaining estimates by how far off the estimate was for the live ones. Otherwise an
  // optimistic estimate would beat a place whose real traffic is known.
  const ratios = dests.filter((d) => out[d.id]).map((d) => out[d.id].minutes / Math.max(1, estimateTravel(origin, d, mode).minutes)).sort((a, b) => a - b);
  const scale = ratios.length ? ratios[Math.floor(ratios.length / 2)] : 1;
  for (const d of dests) {
    if (out[d.id]) continue;
    const e = estimateTravel(origin, d, mode);
    out[d.id] = { ...e, minutes: Math.round(e.minutes * scale) };
  }
  return out;
}
