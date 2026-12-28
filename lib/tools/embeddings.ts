import { CONFIG } from "../config";
import { llm } from "../llm";

export async function embed(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];
  const res = await llm().models.embedContent({
    model: CONFIG.embeddingModel, contents: texts,
    config: { outputDimensionality: CONFIG.embeddingDims, taskType: "SEMANTIC_SIMILARITY" },
  });
  const vecs = (res.embeddings ?? []).map((e) => e.values ?? []);
  if (vecs.length !== texts.length || vecs.some((v) => v.length !== CONFIG.embeddingDims)) {
    throw new Error(`Embeddings: expected ${texts.length} vectors of ${CONFIG.embeddingDims}, got ${vecs.map((v) => v.length).join(",") || "none"}`);
  }
  return vecs;
}

export function cosine(a: number[], b: number[]): number {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return na && nb ? dot / (Math.sqrt(na) * Math.sqrt(nb)) : 0;
}
