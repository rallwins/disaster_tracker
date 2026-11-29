import "server-only";
import OpenAI from "openai";

/** Hugging Face Inference Providers router (OpenAI-compatible). */
export const HF_BASE_URL = "https://router.huggingface.co/v1";
export const AI_MODEL = process.env.HF_MODEL?.trim() || "meta-llama/Llama-3.3-70B-Instruct";
/** Bump when a prompt or schema changes so cached briefs are regenerated. */
export const BRIEF_PROMPT_VERSION = "brief-v2";
/** Cache key includes the model, so switching models regenerates briefs. */
export const BRIEF_CACHE_VERSION = `${AI_MODEL}/${BRIEF_PROMPT_VERSION}`;

export const isAiConfigured = () => !!process.env.HF_TOKEN?.trim();

let client: OpenAI | null = null;
/** The token is read from HF_TOKEN on the server only; it is never sent to the browser. */
export function getLlm(): OpenAI {
  if (!isAiConfigured()) throw new Error("HF_TOKEN is not configured");
  client ??= new OpenAI({ baseURL: HF_BASE_URL, apiKey: process.env.HF_TOKEN!.trim(), timeout: 60_000, maxRetries: 2 });
  return client;
}
