// Finds ranking weights that best match your own judgement, using the last eval run.
// 1. npm run eval   2. fill the relevance column in evals/labels.csv (0 = bad, 1 = ok, 2 = great)
//    and optionally graded_by, which is shown in the report   3. npm run tune
// It tries 969 weight combinations. No API calls: the factor scores were saved by the eval.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { CONFIG } from "../lib/config";
import { ChatResponse, EvalQuery, LabelledQuery, parseCsv, tune, usable } from "../lib/eval";

const MIN_QUERIES = 5;

function main() {
  if (!existsSync("evals/results.json") || !existsSync("evals/labels.csv")) throw new Error("Run npm run eval first.");
  const labels: Record<string, Record<string, number>> = {};
  const graders: Record<string, number> = {};
  for (const r of parseCsv(readFileSync("evals/labels.csv", "utf8"))) {
    const v = r.relevance.trim();
    if (v === "") continue;
    if (!["0", "1", "2"].includes(v)) throw new Error(`Relevance must be 0, 1 or 2, got "${v}" for ${r.name}.`);
    const by = r.graded_by?.trim() || "a person (no name given)";
    graders[by] = (graders[by] ?? 0) + 1;
    (labels[r.query_id] ??= {})[r.place_id] = Number(v);
  }
  const results = JSON.parse(readFileSync("evals/results.json", "utf8")) as { query: EvalQuery; response?: ChatResponse }[];
  const all: LabelledQuery[] = results.filter((r) => r.response?.ranking).map((r) => ({
    id: r.query.id, maxTravelMin: r.response!.ranking!.maxTravelMin, minTravelMin: r.response!.ranking!.minTravelMin,
    candidates: r.response!.ranking!.candidates, relevance: labels[r.query.id] ?? {},
  }));
  const queries = all.filter(usable);
  if (queries.length < MIN_QUERIES) {
    throw new Error(`Only ${queries.length} usable queries, need at least ${MIN_QUERIES}. A query is usable when all its rows are graded and the grades are not all the same.`);
  }

  const r = tune(queries, CONFIG.weights);
  const better = r.heldOut > r.baseline + 1e-9;
  const show = (w: typeof r.weights) => `vibe: ${w.vibe}, rating: ${w.rating}, travel: ${w.travel}, liked: ${w.liked}`;
  const report = `# Weight tuning report

Run: ${new Date().toISOString()}, ${queries.length} usable queries of ${all.length} (${all.length - queries.length} skipped: not fully graded, or all grades equal)

Graded by: ${Object.entries(graders).map(([who, n]) => `${who} (${n} places)`).join(", ")}

| | Weights | NDCG@3 |
|---|---|---|
| Current | ${show(CONFIG.weights)} | ${r.baseline.toFixed(3)} |
| Best fit | ${show(r.weights)} | ${r.fitted.toFixed(3)} |
| Best fit, held out (leave one query out) | | ${r.heldOut.toFixed(3)} |

${better
    ? `The gain holds on queries the tuner did not see. To use it, set this in lib/config.ts:\n\n    weights: { ${show(r.weights)} } as Weights,`
    : "No gain on held-out queries, so keep the current weights. The best-fit number alone is overfitting."}
`;
  writeFileSync("evals/tuning.md", report);
  console.log(report);
}
try { main(); } catch (e) { console.error((e as Error).message); process.exit(1); }
