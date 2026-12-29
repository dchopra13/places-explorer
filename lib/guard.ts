import { NextRequest } from "next/server";
import { db } from "./supabase";

// Optional access code so a public link cannot drain your API quota.
export function hasAccess(req: NextRequest): boolean {
  const code = process.env.APP_ACCESS_CODE;
  if (!code) return true;
  return req.headers.get("x-access-code") === code;
}

// Global cap across all users, counted from the events table (works across serverless instances).
export async function underDailyCap(
  types = ["chat", "voice_summary"], cap = parseInt(process.env.DAILY_QUERY_CAP || "150", 10)
): Promise<boolean> {
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const { count } = await db().from("events").select("id", { count: "exact", head: true })
    .in("type", types).gte("created_at", since);
  return (count ?? 0) < cap;
}
