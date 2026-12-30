# Places Explorer

An AI agent that recommends places to go (food, cafes, outdoors, nightlife) based on the vibe you want, how far you will travel, and what you liked before. Works for any city. Runs entirely on free tiers.

**Live demo:** https://places-explorer-vf.vercel.app

## What it does
- You type or dictate a request: "quiet cafe near Indiranagar for 2 hours, open now".
- The agent finds live places (Google Places), gets traffic-aware travel times (Google Routes), ranks them with a deterministic four-factor score, and returns 3 picks with reasons, or up to 10 if you ask.
- It understands limits: open now, budget, travel mode, a maximum or minimum travel time, and "in" an area as opposed to "near" it.
- It knows your taste: your own venue notes are embedded, stored in Supabase pgvector and retrieved for each request (RAG). They shape the ranking and the explanation.
- Every reply is checked: place names, minutes, ratings and "open now" claims are compared with the tool results.
- The same 4 tools are exposed through a stdio MCP server, so Claude Desktop, Claude Code or any MCP client can use them.

## Architecture
```
Browser (Next.js UI, voice via Web Speech API)
   -> /api/chat  (tool-calling loop with Gemini)
        -> recommend_places -> Google Places + Google Routes + pgvector notes -> lib/rank.ts
        -> search_my_notes  -> Supabase pgvector (RAG over your notes)
        -> save_feedback    -> Supabase
        -> geocode_place    -> Google Places
        -> grounding check  -> lib/grounding.ts
   -> /api/voice-summary (structured preference extraction)
MCP server (mcp/server.ts, stdio) -> the same 4 tools in lib/tools
Supabase events table <- one row per chat, tool call, feedback and voice summary
```
Design choices:
1. Facts (hours, ratings, travel time) only ever come from tool results. The model explains; it does not invent.
2. Ranking is plain code, not the model: vibe similarity, shrunk rating, travel time and personal taste, with weights in `lib/config.ts`.
3. Tools are defined once and used by both the web chat and the MCP server.

## Setup
You need Node 20.12 or newer. All three services have a free tier.

1. `npm install`, then copy `.env.example` to `.env.local`.
2. **Gemini** (chat and embeddings): create a key at https://aistudio.google.com/apikey and set `GEMINI_API_KEY`.
3. **Google Maps** (Places and Routes): get a Maps Demo Key at https://mapsplatform.google.com/maps-demo-key/ and set `GOOGLE_MAPS_API_KEY`. It needs a personal Google account but no card, and allows about 100 calls a day per API. A normal key with Places API (New) and Routes API enabled also works, but needs a billing account.
4. **Supabase**: create a project at https://supabase.com, run `supabase/schema.sql` in the SQL editor, then set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` from the project's API settings.
5. `npm run check` tests every key and says what to fix.
6. Copy `data/my_notes.example.json` to `data/my_notes.json`, write your own notes in it (10 or more works best), then `npm run seed`. That file is git-ignored, so your notes stay private.
7. `npm run dev` and open http://localhost:3000

## Deploy
Import the repository at https://vercel.com/new and add the variables from `.env.example`. With a Maps Demo Key set `DAILY_QUERY_CAP=25`: each question uses up to 4 of its roughly 100 daily route calls.

## Scripts
| Command | What it does |
|---|---|
| `npm run check` | Tests each API key and the database |
| `npm run seed` | Embeds your notes and links them to Google place ids |
| `npm run eval` | Runs the 20 queries against the running app, writes `evals/report.md` |
| `npm run tune` | Suggests ranking weights from the places you graded |
| `npm run mcp` | Starts the MCP server by hand |
| `npm test` | Unit tests plus an MCP stdio test, no keys needed |
| `npm run typecheck` | TypeScript check |

## MCP server
- **Claude Code**: open this folder. `.mcp.json` is picked up automatically.
- **Claude Desktop**: add this to `claude_desktop_config.json`, with your own absolute path:
```json
{
  "mcpServers": {
    "places-explorer": {
      "command": "npx",
      "args": ["--prefix", "/path/to/places-explorer", "tsx", "--env-file=/path/to/places-explorer/.env.local", "/path/to/places-explorer/mcp/server.ts"]
    }
  }
}
```

## Evaluation
1. With the app running, `npm run eval` sends 20 queries (about 5 minutes, paced for the free tier). Add `-- --limit 5` and later `-- --continue` to split it across days. Each reply is scored on its constraints (area, travel limit, open now, price, mode, kind of place) and on grounding.
2. Open `evals/labels.csv` and grade the `relevance` column: 0 bad, 1 ok, 2 great.
3. `npm run tune` tries 969 weight combinations and compares them by NDCG@3, including on queries it did not see.

Results (details in `evals/report-first-run.md`, `evals/report.md` and `evals/tuning.md`):

| | First run, 28 and 29 Dec 2026 | After fixes, 30 Dec 2026 |
|---|---|---|
| Queries passing every check | 18 of 20 | 20 of 20 |
| Factual claims matching tool results | 161 of 161 | 192 of 192 |
| Median latency | 7.0 s | 14.5 s |

- The first run failed on two location bugs: an area name that matched another city, and searches that returned famous places far beyond the travel limit. Both were fixed before the second run. The queries and checks were the same.
- The fixes were made with these 20 queries in view, so 20 of 20 shows the known problems are solved. It does not predict the pass rate on new questions.
- The second run was slower while search time stayed at about 3 s. The extra time was in the Gemini calls, whose speed varies on the free tier.
- Weight tuning (first run): current weights scored 0.757 NDCG@3 and the best tuned weights 0.755 on held-out queries, so the original weights were kept. The 106 places were graded by an AI model, not by a person.

## Limits
- "Open now" only; no booking.
- With a demo key, live routes cover the 4 most promising places per request; the rest are estimated and marked as such.
- The grounding check reads names, numbers and opening status. It does not judge opinions such as "cosy".
- Voice uses the browser's speech service. Where that is missing or blocked, the app records up to a minute and Gemini transcribes it; the audio is not stored.
- On Gemini's free tier, Google may use what you send to improve its products.
- Google place content is not stored in the database, only place ids, your own notes (with the names you saved) and our scores. The eval files on your machine do contain it and are git-ignored.

## Security
Keys live in environment variables only. The Supabase service-role key is server-side only. Row level security is on. An optional access code and a daily query cap protect the public link.
