import { desc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { llmCalls, requests, runs } from "@/db/schema";
import { AGENTS } from "@/lib/agents";

/** Which agent name each llm_calls row is logged under; stage advice logs one name per stage ("advice:qa"). */
const LOGGED_AS: Record<string, string> = { ask: "ask", feedback: "feedback-triage", story: "story", critic: "critic", mockup: "mockup", plan: "plan" };

export type AgentActivity = {
  key: string;
  name: string;
  job: string;
  model: string;
  calls: number;
  costUsd: number;
  /** Share of prompt tokens read from the cache, 0-1, or null with no calls. */
  cacheShare: number | null;
  latest: { callId: number; requestId: string | null } | null;
};

/** Every agent that calls a model from the console, with what it has done so far and its latest call. */
export async function agentActivity(db: Db): Promise<AgentActivity[]> {
  const agent = sql<string>`split_part(${llmCalls.agent}, ':', 1)`;
  const rows = await db
    .select({
      agent,
      calls: sql<number>`count(*)::int`,
      costUsd: sql<number>`sum(${llmCalls.costUsd})::float8`,
      read: sql<number>`sum(${llmCalls.cacheReadTokens})::float8`,
      prompt: sql<number>`sum(${llmCalls.inputTokens} + ${llmCalls.cacheReadTokens} + ${llmCalls.cacheWriteTokens})::float8`,
      latest: sql<number>`max(${llmCalls.id})::int`,
    })
    .from(llmCalls)
    .groupBy(agent);
  const latest = rows.length ? await db.select({ id: llmCalls.id, model: llmCalls.model, requestId: llmCalls.requestId }).from(llmCalls).where(inArray(llmCalls.id, rows.map((r) => Number(r.latest)))) : [];
  const known = [
    ...AGENTS.filter((a) => LOGGED_AS[a.id]).map((a) => ({ key: LOGGED_AS[a.id], name: a.name, job: a.job, model: a.model })),
    { key: "advice", name: "Stage advice agent", job: "Reads the evidence for a stage and advises its owner. A person decides.", model: "Claude Haiku 5.5" },
  ];
  return known.map((k) => {
    const r = rows.find((x) => x.agent === k.key);
    const l = r && latest.find((x) => x.id === Number(r.latest));
    return {
      ...k,
      model: l?.model ?? k.model,
      calls: Number(r?.calls ?? 0),
      costUsd: Number(r?.costUsd ?? 0),
      cacheShare: r && Number(r.prompt) ? Number(r.read) / Number(r.prompt) : null,
      latest: l ? { callId: l.id, requestId: l.requestId } : null,
    };
  });
}

export type RequestActivity = { id: string; title: string; key: string | null; status: string; updatedAt: Date; calls: number; builds: number; costUsd: number };

/** The most recently changed requests, with how much there is to look at in each. */
export async function recentRequests(db: Db, limit = 20): Promise<RequestActivity[]> {
  const rows = await db
    .select({ id: requests.id, story: requests.story, text: requests.text, key: requests.storyKey, status: requests.status, updatedAt: requests.updatedAt })
    .from(requests)
    .orderBy(desc(requests.updatedAt))
    .limit(limit);
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const [calls, builds] = await Promise.all([
    db.select({ id: llmCalls.requestId, n: sql<number>`count(*)::int`, cost: sql<number>`sum(${llmCalls.costUsd})::float8` }).from(llmCalls).where(inArray(llmCalls.requestId, ids)).groupBy(llmCalls.requestId),
    db.select({ id: runs.requestId, n: sql<number>`count(*)::int`, cost: sql<number>`sum(${runs.costUsd})::float8` }).from(runs).where(inArray(runs.requestId, ids)).groupBy(runs.requestId),
  ]);
  return rows.map((r) => {
    const c = calls.find((x) => x.id === r.id);
    const b = builds.find((x) => x.id === r.id);
    return {
      id: r.id,
      title: r.story?.title ?? r.text.slice(0, 90),
      key: r.key,
      status: r.status,
      updatedAt: r.updatedAt,
      calls: Number(c?.n ?? 0),
      builds: Number(b?.n ?? 0),
      costUsd: Number(c?.cost ?? 0) + Number(b?.cost ?? 0),
    };
  });
}

export async function getCall(db: Db, id: number) {
  const [row] = await db.select().from(llmCalls).where(eq(llmCalls.id, id)).limit(1);
  return row ?? null;
}
