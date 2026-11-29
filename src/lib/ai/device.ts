"use client";

/**
 * The on-device assistant: an open-source model that runs in the reader's browser through WebLLM and WebGPU.
 * Nothing is sent to an AI provider and it costs nothing to run, whatever the number of readers. The model is
 * downloaded once from Hugging Face (about 1 GB) and kept in the browser's cache.
 *
 * It does not search: the server ranks the funds from the database as always, and the model only explains
 * those results, using the figures it is given. Small models are unreliable at choosing tools, so they get facts.
 */
import type { MLCEngine, InitProgressReport } from "@mlc-ai/web-llm";
import type { AssistantReply } from "@/lib/assistant/agent";
import { plainText } from "./plain";

/** Qwen3 1.7B, Apache 2.0 licence. Good in English and French, needs about 2 GB of graphics memory. */
export const DEVICE_MODEL = "Qwen3-1.7B-q4f16_1-MLC";
export const DEVICE_MODEL_LABEL = "Qwen3 1.7B";
export const DEVICE_DOWNLOAD_GB = 1;
export const AI_MODE_KEY = "etf-ai-mode";
export type AiMode = "server" | "device";

export function deviceAiSupported(): boolean {
  return typeof navigator !== "undefined" && "gpu" in navigator;
}

export function savedAiMode(): AiMode {
  try { return localStorage.getItem(AI_MODE_KEY) === "device" ? "device" : "server"; } catch { return "server"; }
}

export function saveAiMode(mode: AiMode) {
  try { localStorage.setItem(AI_MODE_KEY, mode); } catch { /* private mode: the choice lasts for this visit */ }
}

let engine: Promise<MLCEngine> | null = null;

/** Loads the model once per page. Progress goes from 0 to 1; the first load downloads, later ones read the cache. */
export function loadDeviceModel(onProgress: (progress: number) => void): Promise<MLCEngine> {
  if (!engine) {
    engine = import("@mlc-ai/web-llm")
      .then(({ CreateMLCEngine }) => CreateMLCEngine(DEVICE_MODEL, { initProgressCallback: (r: InitProgressReport) => onProgress(r.progress) }))
      .catch((e) => { engine = null; throw e; });
  }
  return engine;
}

const SYSTEM = `You explain ETF search results on ETF Intelligence, a research site.
Rules:
- Use only the figures in the results below. Never add a fee, return, size or fact from memory.
- Say which funds stand out and why, in 3 to 5 short sentences. Mention trade-offs such as currency, income or replication when they differ.
- Never call a fund recommended, the best choice or what to buy. Describe how they differ; the reader decides. This is research support, not investment or tax advice.
- Plain text only: no tables, no bold, no headings.`;

function facts(reply: AssistantReply) {
  return reply.etfs.slice(0, 6).map(({ row, reasons, cautions }, i) => ({
    rank: i + 1, name: row.name, isin: row.isin, ticker: row.ticker, issuer: row.issuer_name, index: row.index_name,
    fee_pct: row.headline_fee_pct, size: row.fund_aum ?? row.class_aum, size_currency: row.fund_aum_currency ?? row.class_aum_currency,
    currency: row.currency, income: row.distribution_policy, replication: row.replication, domicile: row.domicile,
    return_1y_pct: row.nav_return_1y ?? row.return_1y, reasons, cautions,
  }));
}

/** Writes the explanation on the device, calling onText with the text so far as it streams. */
export async function explainOnDevice(model: MLCEngine, question: string, reply: AssistantReply, lang: "en" | "fr", onText: (text: string) => void): Promise<string> {
  const data = JSON.stringify({ question, filters_applied: reply.applied, not_checked: reply.notChecked.slice(0, 4), results: facts(reply) });
  const stream = await model.chat.completions.create({
    stream: true,
    temperature: 0.3,
    max_tokens: 350,
    messages: [
      { role: "system", content: `${SYSTEM}${lang === "fr" ? "\nAnswer in French." : "\nAnswer in English."}` },
      { role: "user", content: `Question and database results:\n${data}` },
    ],
    extra_body: { enable_thinking: false },
  });
  let text = "";
  for await (const chunk of stream) {
    text += chunk.choices[0]?.delta?.content ?? "";
    onText(plainText(text));
  }
  return plainText(text);
}
