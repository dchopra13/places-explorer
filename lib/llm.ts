import { ApiError, GoogleGenAI } from "@google/genai";
import { need } from "./env";

let client: GoogleGenAI | null = null;
// Server-side only. The free tier limits requests per minute, so short 429s are retried with a growing delay.
export function llm(): GoogleGenAI {
  if (!client) client = new GoogleGenAI({ apiKey: need("GEMINI_API_KEY"), httpOptions: { timeout: 30_000, retryOptions: { attempts: 4 } } });
  return client;
}

export function friendlyError(e: unknown): string {
  if (e instanceof ApiError && e.status === 429) return "The free Gemini limit is used up for now. Wait a minute, or until tomorrow if it keeps happening.";
  return (e as Error).message;
}
