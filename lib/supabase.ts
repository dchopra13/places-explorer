import { createClient, SupabaseClient } from "@supabase/supabase-js";
import { need } from "./env";

let client: SupabaseClient | null = null;
// Server-side only. Uses the service-role key, which must never reach the browser.
export function db(): SupabaseClient {
  if (!client) {
    const key = need("SUPABASE_SERVICE_ROLE_KEY");
    client = createClient(need("SUPABASE_URL"), key, key.startsWith("sb_") ? { global: { fetch: apikeyOnly } } : undefined);
  }
  return client;
}

// Supabase's newer sb_secret_ keys are not JWTs, so they go in the apikey header and not in Authorization.
const apikeyOnly: typeof fetch = (url, init) => {
  const headers = new Headers(init?.headers);
  headers.delete("authorization");
  return fetch(url, { ...init, headers });
};

export async function logEvent(type: string, payload: Record<string, unknown>, sessionId?: string, latencyMs?: number) {
  try {
    const { error } = await db().from("events").insert({ type, payload, session_id: sessionId ?? null, latency_ms: latencyMs ?? null });
    if (error) console.error("logEvent:", error.message);
  } catch (e) {
    // logging must never break a request
    console.error("logEvent:", (e as Error).message);
  }
}
