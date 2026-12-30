# Know this project well enough to explain it

## The tool-calling loop (lib + app/api/chat)
1. The user's message goes to the model together with a list of tools.
2. If the model decides it needs a tool, it replies with "call recommend_places with these arguments".
3. Our server runs that function for real, then sends the result back to the model.
4. The model reads the result and writes the final answer. This repeats up to 6 times.
Why: the model is good at understanding the request and explaining; it is bad at knowing live facts. Tools give it facts.

## RAG in this app (lib/tools/notes.ts, lib/tools/recommend.ts)
- Your notes about places are turned into embeddings (lists of 1536 numbers that capture meaning) and stored in Postgres with pgvector.
- For a request, the query is embedded, and the 8 closest notes are fetched (`match_notes` in SQL, using cosine distance).
- They are used twice. The top 3 go to the model as `tasteContext`, so the answer can say "similar to a place you liked". All 8 are compared with each live Google result to give the liked score.
- Separately, each Google result is compared with the request itself to give the vibe score.

## Ranking (lib/rank.ts)
score = 0.30 vibe + 0.30 rating + 0.25 travel + 0.15 liked. Each factor is between 0 and 1.
- **Vibe**: how close the place description is to the request, from embeddings.
- **Rating**: shrunk toward 4.0 when there are few reviews, so a 4.9 from 3 reviews does not beat a 4.6 from 2,000.
- **Travel**: 1 at zero minutes (or at the minimum you set), 0 at your limit.
- **Liked**: 1 if you liked this exact place, up to 0.6 if it resembles places you liked, less if it resembles places you disliked.
Disliked places and places outside the travel limits are removed before scoring. Ties break on place id. The model plays no part in the order, so the same inputs always give the same ranking.

## Where it looks and where travel starts (lib/tools/recommend.ts)
- "Near Koregaon Park" starts the search there. "In Koregaon Park" uses the area's own boundary from Google as a hard limit.
- If you shared your location, travel time is measured from you, even when you name another area. If that area is over 80 km away, it is measured from the area instead.
- It works in any city. Your notes matter most where you wrote them, but a similar place in a new city still gets a boost.

## Travel time (lib/tools/travel.ts)
The app asks Google's route matrix for all places in one call. If the key is not allowed to use it (the free demo key may not be), it asks for single live routes for the 4 most promising places and estimates the rest from distance. Estimates are scaled by how wrong they were for the 4 live ones, and are labelled "estimated".

## MCP (mcp/server.ts)
MCP is a standard way for AI apps to discover and call tools. The server registers the same four tools with typed inputs: recommend_places, search_my_notes, save_feedback, geocode_place. Claude Desktop or Claude Code starts it as a child process and talks to it over stdio (standard input and output), lists the tools, and calls them. The definitions live once in lib/tools/index.ts, so the web chat and MCP clients can never drift apart.

## Telemetry (the `events` table)
- `chat`: query, tools used, picked place ids, model, tokens, grounding result, latency.
- `tool_call`: which tool, web or MCP, success or error, latency. For recommendations, also the four factor scores of every candidate.
- `feedback` and `voice_summary`.
Eval runs are logged too, but the summary views leave them out so usage numbers stay real.

## Grounding check (lib/grounding.ts)
After each reply, code pulls out the factual claims: bold place names, minutes, ratings, review counts, "open now", rupee amounts. Each is looked up in the tool results, for the place that sentence is about. So "A is 20 min away" fails if 20 min belongs to B. Score = supported claims / all claims.

## Evaluation and tuning (scripts/eval.ts, scripts/tune.ts)
- 20 fixed queries, each with machine checks, for example "mode must be walk" and "no pick over 10 minutes".
- For tuning, you grade each returned place 0, 1 or 2. The tuner tries every weight combination in steps of 0.05 and scores the order with NDCG@3 (1.0 = your best-graded places on top).
- With so few queries it is easy to overfit, so it also reports a leave-one-out score: weights chosen on the other queries, tested on the one left out. Only trust a gain that shows up there.

## Voice
The browser's Web Speech API turns speech into text. `continuous` mode keeps listening through pauses. Some browsers block that service, so then the app records the voice and Gemini writes it down (app/api/transcribe). The "summarise" step asks the model for JSON that must match a schema, so the result is a clean preferences object, not free text.

## Guardrails
- System prompt forbids stating facts that did not come from a tool.
- One clarifying question if no location.
- Daily query cap and optional access code protect your quota.
- Keys never reach the browser.

## Questions to be ready for
0. Did you tune the weights? (Yes. The tuner tried 969 combinations. The best one looked better, 0.826 against 0.757, but on queries it had not seen it scored 0.755, so that gain was overfitting and I kept the original weights. The places were graded by an AI model; grading them by hand is the next step.)
0b. What did the eval find? (The first run passed 18 of 20, and after fixes the same set passed 20 of 20. I fixed those bugs knowing the questions, so new questions would be the real test. "MG Road metro" matched a station in Gurugram, and a sunrise search returned hills over an hour away. I added a home city, and a second search strictly inside the travel limit when the first finds only far places.)
1. Why RAG for taste but live tools for facts? (Taste is private and slow-changing; hours and ratings change daily and must be fresh.)
2. Why MCP? (Reuse the same tools across clients without rewriting glue code.)
3. How do you stop hallucinated places? (Facts only from tools, a rule-based check on every reply, eval set. The check detects and logs a bad claim; it does not rewrite the reply.)
4. How did you measure quality? (20-query set with automatic constraint checks, grounding rate, latency, thumbs rate.)
5. What would you change next? (Open-at-time support, itinerary mode, better evaluation, caching with Google's terms in mind.)
6. What is the north-star metric? (Queries that end in a place the user actually visits, self-reported.)
7. What are the failure modes? (Sparse results in small areas, Routes API failures fall back to estimates, free-tier limits, speech recognition support.)
8. What does it cost per query? (Nothing on the free tiers. About 2 model calls, 1 embedding call, up to 2 Places calls, and 1 to 4 Routes calls.)

## Numbers for the resume (run in the Supabase SQL editor)
```sql
select * from queries_per_day;
select * from feedback_summary;
select * from latency_summary;
select * from distinct_users;
select * from tool_summary;
select * from grounding_summary;
```
Only quote numbers you actually see there.
