import { Receipt } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { desc, sql } from "drizzle-orm";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { money, when } from "@/components/status";
import { getDb } from "@/db/client";
import { llmCalls, requests, runs } from "@/db/schema";
import { HowItWorks } from "@/components/how-it-works";
import { GUIDES } from "@/lib/screen-guides";
import { PRICES } from "@/server/llm";
import Link from "next/link";
import { requireActor } from "@/lib/auth";

export const metadata: Metadata = { title: "LLM calls" };

export default function LlmCallsPage() {
  return (
    <div className="space-y-6">
      <PageHeader icon={Receipt} section="Under the hood" title="LLM calls">
          Every model call the console makes, by agent: model routing (Sonnet for stories and plans, Haiku for chat and
          review), tokens, prompt-cache hits, latency and cost. Build runs use the Claude Agent SDK and report their cost
          per run.
        </PageHeader>
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <Calls />
      </Suspense>
    </div>
  );
}

const th = "px-3 py-2 font-medium";
const td = "px-3 py-2 tabular-nums";

async function Calls() {
  await connection();
  const { persona } = await requireActor();
  const db = await getDb();
  const [byAgent, recent, [build]] = await Promise.all([
    db
      .select({
        agent: llmCalls.agent,
        model: llmCalls.model,
        calls: sql<number>`count(*)::int`,
        input: sql<number>`sum(${llmCalls.inputTokens})::int`,
        output: sql<number>`sum(${llmCalls.outputTokens})::int`,
        cacheRead: sql<number>`sum(${llmCalls.cacheReadTokens})::int`,
        cacheWrite: sql<number>`sum(${llmCalls.cacheWriteTokens})::int`,
        ms: sql<number>`avg(${llmCalls.ms})::int`,
        cost: sql<number>`sum(${llmCalls.costUsd})::float`,
      })
      .from(llmCalls)
      .groupBy(llmCalls.agent, llmCalls.model)
      .orderBy(sql`9 desc`),
    db.select().from(llmCalls).orderBy(desc(llmCalls.at)).limit(40),
    db.select({ n: sql<number>`count(*)::int`, cost: sql<number>`coalesce(sum(${runs.costUsd}), 0)::float`, turns: sql<number>`coalesce(sum(${runs.turns}), 0)::int` }).from(runs),
  ]);
  const cacheShare = (r: { input: number; cacheRead: number; cacheWrite: number }) => {
    const total = r.input + r.cacheRead + r.cacheWrite;
    return total ? `${Math.round((r.cacheRead / total) * 100)}%` : "-";
  };
  const totalCost = byAgent.reduce((s, r) => s + r.cost, 0) + build.cost;
  // What prompt caching saved: cached tokens would otherwise be billed at the full input price.
  const cacheSaved = byAgent.reduce((s, r) => {
    const p = PRICES[r.model] ?? PRICES["claude-sonnet-5-5"];
    return s + (r.cacheRead * (p.input - p.cacheRead)) / 1_000_000;
  }, 0);
  const runCost = db
    .select({ requestId: runs.requestId, cost: sql<number>`sum(${runs.costUsd})`.as("cost") })
    .from(runs)
    .groupBy(runs.requestId)
    .as("run_cost");
  const perRequest = await db
    .select({
      id: requests.id,
      title: sql<string>`coalesce(${requests.story}->>'title', left(${requests.text}, 80))`,
      status: requests.status,
      ai: sql<number>`(${requests.storyCostUsd} + ${requests.planCostUsd})::float`,
      build: sql<number>`coalesce(${runCost.cost}, 0)::float`,
    })
    .from(requests)
    .leftJoin(runCost, sql`${runCost.requestId} = ${requests.id}`)
    .orderBy(sql`(${requests.storyCostUsd} + ${requests.planCostUsd} + coalesce(${runCost.cost}, 0)) desc`)
    .limit(10);

  return (
    <>
      <HowItWorks
        guide={GUIDES.llm}
        live={[
          { label: "Model calls recorded", value: byAgent.reduce((s, r) => s + r.calls, 0) },
          { label: "Agents", value: new Set(byAgent.map((r) => r.agent)).size },
          { label: "Total spend", value: money(totalCost) },
          { label: "Saved by prompt caching", value: money(cacheSaved) },
        ]}
      />
      <section className="grid gap-4 sm:grid-cols-3">
        <Stat label="Console agent calls" value={String(byAgent.reduce((s, r) => s + r.calls, 0))} note={money(byAgent.reduce((s, r) => s + r.cost, 0))} />
        <Stat label="Build runs (Agent SDK)" value={String(build.n)} note={`${build.turns} turns · ${money(build.cost)}`} />
        <Stat label="Total model spend recorded" value={money(totalCost)} note="List prices" />
      </section>

      <section className="space-y-2" aria-labelledby="by-agent">
        <h2 id="by-agent" className="font-medium">
          By agent
        </h2>
        <div className="overflow-x-auto rounded-lg border border-line bg-surface">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Model calls by agent</caption>
            <thead className="border-b border-line text-muted">
              <tr>
                {["Agent", "Model", "Calls", "Input", "Output", "Cache hits", "Avg latency", "Cost"].map((h) => (
                  <th key={h} scope="col" className={th}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {byAgent.map((r) => (
                <tr key={`${r.agent}-${r.model}`} className="border-b border-line last:border-0">
                  <td className="px-3 py-2 font-medium">{r.agent}</td>
                  <td className="px-3 py-2 font-mono text-xs">{r.model}</td>
                  <td className={td}>{r.calls}</td>
                  <td className={td}>{r.input.toLocaleString()}</td>
                  <td className={td}>{r.output.toLocaleString()}</td>
                  <td className={td}>{cacheShare(r)}</td>
                  <td className={td}>{(r.ms / 1000).toFixed(1)} s</td>
                  <td className={td}>{money(r.cost)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted">
          Cache hits = prompt tokens served from Anthropic&apos;s prompt cache (system prompts and skills are cached), billed at a
          tenth of the input price.
        </p>
      </section>

      <section className="space-y-2" aria-labelledby="per-request">
        <h2 id="per-request" className="font-medium">
          Most expensive requests
        </h2>
        <div className="overflow-x-auto rounded-lg border border-line bg-surface">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">AI cost per request</caption>
            <thead className="border-b border-line text-muted">
              <tr>
                {["Request", "Stage", "Story, review, preview, plan", "Build and fixes", "Total"].map((h) => (
                  <th key={h} scope="col" className={th}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {perRequest.map((r) => (
                <tr key={r.id} className="border-b border-line last:border-0">
                  <td className="px-3 py-2">
                    <Link href={`/requests/${r.id}`} className="text-brand hover:underline">
                      {r.title}
                    </Link>
                  </td>
                  <td className="px-3 py-2 text-muted">{r.status.replace(/_/g, " ")}</td>
                  <td className={td}>{money(r.ai)}</td>
                  <td className={td}>{r.build ? money(r.build) : "-"}</td>
                  <td className={`${td} font-medium`}>{money(r.ai + r.build)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-2" aria-labelledby="recent">
        <h2 id="recent" className="font-medium">
          Recent calls
        </h2>
        <div className="overflow-x-auto rounded-lg border border-line bg-surface">
          <table className="w-full text-left text-xs">
            <caption className="sr-only">Most recent model calls</caption>
            <thead className="border-b border-line text-muted">
              <tr>
                {["When", "Agent", "Model", "In", "Out", "Cache read", "Latency", "Cost", "Outcome"].map((h) => (
                  <th key={h} scope="col" className={th}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {recent.map((c) => (
                <tr key={c.id} className="border-b border-line last:border-0">
                  <td className="px-3 py-1.5 text-muted">{when(c.at)}</td>
                  <td className="px-3 py-1.5">
                    {persona.role === "admin" ? (
                      <Link href={`/under-the-hood/calls/${c.id}`} className="text-brand hover:underline">
                        {c.agent}
                      </Link>
                    ) : (
                      c.agent
                    )}
                  </td>
                  <td className="px-3 py-1.5 font-mono">{c.model}</td>
                  <td className="px-3 py-1.5 tabular-nums">{c.inputTokens}</td>
                  <td className="px-3 py-1.5 tabular-nums">{c.outputTokens}</td>
                  <td className="px-3 py-1.5 tabular-nums">{c.cacheReadTokens}</td>
                  <td className="px-3 py-1.5 tabular-nums">{(c.ms / 1000).toFixed(1)} s</td>
                  <td className="px-3 py-1.5 tabular-nums">{money(c.costUsd)}</td>
                  <td className="px-3 py-1.5">{c.outcome}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="card">
      <p className="text-sm text-muted">{label}</p>
      <p className="text-2xl font-semibold tabular-nums">{value}</p>
      {note ? <p className="text-xs text-muted">{note}</p> : null}
    </div>
  );
}
