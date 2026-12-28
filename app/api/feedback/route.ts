import { NextRequest, NextResponse } from "next/server";
import { hasAccess } from "../../../lib/guard";
import { logEvent } from "../../../lib/supabase";
import { saveNote } from "../../../lib/tools/notes";

export async function POST(req: NextRequest) {
  if (!hasAccess(req)) return NextResponse.json({ error: "Access code required" }, { status: 401 });
  try {
    const b = (await req.json()) as { placeId?: string; name: string; liked?: boolean; note?: string; city?: string; category?: string; sessionId?: string; kind?: "feedback" | "preferences" };
    if (!b.name) return NextResponse.json({ error: "name required" }, { status: 400 });
    await saveNote({ placeId: b.placeId, name: b.name, liked: b.liked, note: b.note, city: b.city, category: b.category });
    await logEvent("feedback", { placeId: b.placeId, name: b.name, liked: b.liked, kind: b.kind ?? "feedback" }, b.sessionId);
    return NextResponse.json({ saved: true });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
