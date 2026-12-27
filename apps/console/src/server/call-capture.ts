import type Anthropic from "@anthropic-ai/sdk";
import { inArray, lt } from "drizzle-orm";
import type { Db } from "@/db/client";
import { llmCallTexts, type LlmCallTextRow } from "@/db/schema";
import { getEnv } from "@/lib/env";
import { maskSensitive } from "./input-scanner";
import type { RetrievalTrace } from "./kb-index";

/** The request object an agent sent, the reply it got, and the knowledge search behind it when there was one. */
export type CallExchange = {
  params: Pick<Anthropic.MessageStreamParams, "max_tokens" | "output_config" | "system" | "messages">;
  response: Pick<Anthropic.Message, "content">;
  retrieval?: RetrievalTrace;
};

/** Longest text kept per part. The page says when a part was cut. */
export const MAX_PART_CHARS = 60_000;
/** Saved text is deleted after this many days; the token and cost record stays. */
export const KEEP_DAYS = 30;

const blockText = (b: { type: string }): string =>
  "text" in b && typeof b.text === "string" ? b.text : b.type === "thinking" || b.type === "redacted_thinking" ? "" : `[${b.type}]`;

function systemParts(system: CallExchange["params"]["system"]) {
  return typeof system === "string" ? [{ text: system, cached: false }] : (system ?? []).map((b) => ({ text: b.text, cached: !!b.cache_control }));
}

/** What is saved for one call: masked first, then cut, so a cut can't leave half a secret behind. */
export function exchangeRow(callId: number, x: CallExchange): typeof llmCallTexts.$inferInsert {
  const system = systemParts(x.params.system);
  const parts = {
    system: system.map((p) => p.text).join("\n\n"),
    input: x.params.messages.map((m) => (typeof m.content === "string" ? m.content : m.content.map(blockText).join("\n"))).join("\n\n"),
    output: x.response.content.map(blockText).filter(Boolean).join("\n"),
  };
  let hidden = 0;
  const mask = (text: string) => {
    const m = maskSensitive(text);
    hidden += m.hidden;
    return m.text;
  };
  const masked = { system: mask(parts.system), input: mask(parts.input), output: mask(parts.output) };
  const retrieval = x.retrieval ? { ...x.retrieval, query: mask(x.retrieval.query) } : null;
  return {
    callId,
    system: masked.system.slice(0, MAX_PART_CHARS),
    input: masked.input.slice(0, MAX_PART_CHARS),
    output: masked.output.slice(0, MAX_PART_CHARS),
    chars: { system: masked.system.length, input: masked.input.length, output: masked.output.length },
    settings: {
      maxTokens: x.params.max_tokens,
      effort: x.params.output_config?.effort ?? null,
      structured: !!x.params.output_config?.format,
      systemCached: system.some((p) => p.cached),
    },
    retrieval,
    hidden,
  };
}

/** Saves one call's text and drops what is past its keep date. Off unless the environment allows it. */
export async function saveExchange(db: Db, callId: number, x: CallExchange): Promise<void> {
  if (!getEnv().savePrompts) return;
  await db.insert(llmCallTexts).values(exchangeRow(callId, x));
  await db.delete(llmCallTexts).where(lt(llmCallTexts.at, new Date(Date.now() - KEEP_DAYS * 86_400_000)));
}

/** The saved text of these calls, by call id. */
export async function exchangesFor(db: Db, callIds: number[]): Promise<Map<number, LlmCallTextRow>> {
  if (!callIds.length) return new Map();
  const rows = await db.select().from(llmCallTexts).where(inArray(llmCallTexts.callId, callIds));
  return new Map(rows.map((r) => [r.callId, r]));
}
