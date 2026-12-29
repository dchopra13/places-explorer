// Runs the 20 queries in evals/queries.json against your running app and scores them automatically.
// Start the app first (npm run dev), then in another terminal: npm run eval
// To split a run across days: npm run eval -- --limit 5, then later npm run eval -- --continue
// (keeps finished queries, runs the missing ones and any whose tool call failed).
// Writes evals/report.md (summary), results.csv (one row per query), results.json (full traces)
// and labels.csv (every place Google returned, for you to grade 0/1/2 before `npm run tune`).
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { ChatResponse, csvCell, EvalQuery, parseCsv, percentile, runChecks } from "../lib/eval";
import { eligible } from "../lib/rank";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
// Free Gemini limits requests per minute and each query needs about 2, so queries start 15 s apart (about 5 minutes in all).
// Waiting here, instead of being throttled inside a request, also keeps the latency numbers honest.
const DELAY_MS = Number(process.env.EVAL_DELAY_MS ?? 15_000);
const LABELS = "evals/labels.csv";

type Result = { query: EvalQuery; response?: ChatResponse; fails: string[]; ranAt: string };

const RESULTS = "evals/results.json";
const args = process.argv.slice(2);
const LIMIT = args.includes("--limit") ? Number(args[args.indexOf("--limit") + 1]) : Infinity;
if (Number.isNaN(LIMIT)) throw new Error("--limit needs a number");
const finished = (r?: Result) => Boolean(r?.response && r.response.toolCalls.every((t) => t.ok));

async function ask(query: EvalQuery): Promise<Result> {
  const ranAt = new Date().toISOString();
  try {
    const res = await fetch(`${BASE}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-access-code": process.env.APP_ACCESS_CODE ?? "" },
      body: JSON.stringify({ messages: [{ role: "user", content: query.q }], sessionId: "eval" }),
    });
    const data = (await res.json()) as ChatResponse;
    if (!res.ok) return { query, ranAt, fails: [`HTTP ${res.status}: ${data.error}`] };
    return { query, ranAt, response: data, fails: runChecks(query.checks, data) };
  } catch (e) {
    return { query, ranAt, fails: [`request failed: ${(e as Error).message}`] };
  }
}

async function main() {
  const queries = JSON.parse(readFileSync("evals/queries.json", "utf8")) as EvalQuery[];
  const earlier: Result[] = args.includes("--continue") && existsSync(RESULTS) ? JSON.parse(readFileSync(RESULTS, "utf8")) : [];
  const done = new Map(earlier.map((r) => [r.query.id, r]));
  const todo = queries.filter((q) => !finished(done.get(q.id))).slice(0, LIMIT);
  for (const [i, query] of todo.entries()) {
    const wait = new Promise((r) => setTimeout(r, i < todo.length - 1 ? DELAY_MS : 0));
    const r = await ask(query);
    done.set(query.id, r);
    console.log(`${r.fails.length ? "FAIL" : "pass"} ${query.id} ${query.q}${r.fails.map((f) => `\n       ${f}`).join("")}`);
    if (i === 0 && !r.response) throw new Error("The first request failed. Is the app running, and does npm run check pass?");
    await wait;
  }
  const results = queries.flatMap((q) => done.get(q.id) ?? []);
  const days = [...new Set(results.map((r) => r.ranAt.slice(0, 10)))].sort();

  const ok = results.filter((r) => r.response);

  writeFileSync(RESULTS, JSON.stringify(results, null, 2));
  writeFileSync("evals/results.csv", [
    "id,query,expectation,auto_pass,failed_checks,grounded,claims,ungrounded,tools,picks,latency_ms,reply,pass_manual",
    ...results.map(({ query, response: r, fails }) => [
      query.id, query.q, query.expect, fails.length ? 0 : 1, fails.join("; "), r?.grounding.grounded, r?.grounding.total,
      r?.grounding.ungrounded.map((c) => `${c.kind}: ${c.text}`).join("; "), r?.toolCalls.map((t) => t.name).join("+"),
      r?.picks.map((p) => `${p.name} (${p.travelMin}m)`).join("; "), r?.latencyMs, r?.reply, "",
    ].map(csvCell).join(",")),
  ].join("\n"));

  // Labels you already filled in are kept. Order is by place id, so the current ranking does not bias you.
  const old = existsSync(LABELS) ? parseCsv(readFileSync(LABELS, "utf8")).filter((r) => r.relevance.trim() !== "") : [];
  const seen = new Set(old.map((r) => `${r.query_id}|${r.place_id}`));
  const fresh = ok.flatMap(({ query, response }) => {
    const t = response!.ranking;
    return (t?.candidates ?? []).filter((c) => eligible(c, t!.maxTravelMin, t!.minTravelMin) && !seen.has(`${query.id}|${c.id}`))
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .map((c) => ({ query_id: query.id, query: query.q, place_id: c.id, name: c.name, type: c.type, rating: c.rating, travel_min: c.travelMin, relevance: "" }));
  });
  const cols = ["query_id", "query", "place_id", "name", "type", "rating", "travel_min", "relevance", "graded_by"] as const;
  writeFileSync(LABELS, [cols.join(","), ...[...old, ...fresh].map((r) => cols.map((c) => csvCell((r as Record<string, unknown>)[c])).join(","))].join("\n"));

  const passed = results.filter((r) => r.fails.length === 0).length;
  const claims = ok.reduce((s, r) => s + r.response!.grounding.total, 0);
  const grounded = ok.reduce((s, r) => s + r.response!.grounding.grounded, 0);
  const clean = ok.filter((r) => r.response!.grounding.ungrounded.length === 0).length;
  const lat = ok.map((r) => r.response!.latencyMs);
  const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}%` : "n/a");
  const report = `# Eval report

Run on ${days.join(" and ")} against ${BASE}${results.length < queries.length ? `\n\n**Partial: ${results.length} of ${queries.length} queries so far.**` : ""}

| Metric | Result |
|---|---|
| Queries passing every check | ${passed}/${results.length} (${pct(passed, results.length)}) |
| Factual claims that match tool results | ${grounded}/${claims} (${pct(grounded, claims)}) |
| Replies with no ungrounded claim | ${clean}/${ok.length} (${pct(clean, ok.length)}) |
| Request errors | ${results.length - ok.length} |
| Median latency | ${(percentile(lat, 0.5) / 1000).toFixed(1)} s |
| p90 latency | ${(percentile(lat, 0.9) / 1000).toFixed(1)} s |

## Failures
${results.filter((r) => r.fails.length).map((r) => `- ${r.query.id} "${r.query.q}": ${r.fails.join("; ")}`).join("\n") || "None."}

## Ungrounded claims
${ok.flatMap((r) => r.response!.grounding.ungrounded.map((c) => `- ${r.query.id} (${c.kind}): ${c.text}`)).join("\n") || "None."}
`;
  writeFileSync("evals/report.md", report);
  console.log(`\n${report}\nNext: grade the relevance column in ${LABELS} (${fresh.length} new rows), then run npm run tune.`);
}
main().catch((e) => { console.error((e as Error).message); process.exit(1); });
