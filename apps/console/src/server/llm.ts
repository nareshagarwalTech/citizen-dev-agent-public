import { AsyncLocalStorage } from "node:async_hooks";
import type { Db } from "@/db/client";
import { eq, sql } from "drizzle-orm";
import { llmCalls } from "@/db/schema";

/** List prices, USD per million tokens (prompts under 200K). One table, so every agent costs calls the same way. */
export const PRICES: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
};

export type Usage = {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
};

export function costOf(model: string, u: Usage): number {
  const p = PRICES[model] ?? PRICES["claude-sonnet-5-5"];
  return (
    (u.input_tokens * p.input +
      u.output_tokens * p.output +
      (u.cache_read_input_tokens ?? 0) * p.cacheRead +
      (u.cache_creation_input_tokens ?? 0) * p.cacheWrite) /
    1_000_000
  );
}

const currentRequest = new AsyncLocalStorage<string>();

/**
 * Runs work for one request: every model call inside it is logged against that request, so the request can show what
 * each agent cost it. Nested calls (a split creating its parts) tag their own request.
 */
export function withRequest<T>(requestId: string, work: () => Promise<T>): Promise<T> {
  return currentRequest.run(requestId, work);
}

/** Logs one model call (for the LLM calls page) and returns its cost. Logging never breaks the caller. */
export async function recordCall(db: Db, agent: string, model: string, usage: Usage, startedAt: number, outcome = "ok"): Promise<number> {
  const costUsd = costOf(model, usage);
  await db
    .insert(llmCalls)
    .values({
      agent,
      requestId: currentRequest.getStore() ?? null,
      model,
      inputTokens: usage.input_tokens,
      outputTokens: usage.output_tokens,
      cacheReadTokens: usage.cache_read_input_tokens ?? 0,
      cacheWriteTokens: usage.cache_creation_input_tokens ?? 0,
      ms: Date.now() - startedAt,
      costUsd,
      outcome,
    })
    .catch(() => undefined);
  return costUsd;
}

/** What each agent cost one request: calls, dollars and time, from the calls logged against it. */
export async function requestCallCosts(db: Db, requestId: string): Promise<Array<{ agent: string; calls: number; costUsd: number; ms: number }>> {
  const rows = await db
    .select({ agent: llmCalls.agent, calls: sql<number>`count(*)::int`, costUsd: sql<number>`coalesce(sum(${llmCalls.costUsd}), 0)::float8`, ms: sql<number>`coalesce(sum(${llmCalls.ms}), 0)::int` })
    .from(llmCalls)
    .where(eq(llmCalls.requestId, requestId))
    .groupBy(llmCalls.agent);
  return rows.map((r) => ({ ...r, calls: Number(r.calls), costUsd: Number(r.costUsd), ms: Number(r.ms) }));
}
