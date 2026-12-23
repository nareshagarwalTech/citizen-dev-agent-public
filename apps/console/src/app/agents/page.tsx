import { Bot } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { requireUser } from "@/lib/auth";
import { AGENTS, SUBAGENTS, type AgentInfo } from "@/lib/agents";
import { readAppFile } from "@/server/app-repo";
import { sql } from "drizzle-orm";
import { HowItWorks } from "@/components/how-it-works";
import { money, when } from "@/components/status";
import { getDb } from "@/db/client";
import { llmCalls, runs } from "@/db/schema";
import { GUIDES } from "@/lib/screen-guides";

export const metadata: Metadata = { title: "Agents" };

const FLOW = [
  ["Feedback triage agent", "grouped customer feedback"],
  ["Ask agent", "answers and proposed requests"],
  ["Story agent", "a drafted story"],
  ["Mockup agent", "a preview for the requester"],
  ["Reviewer agent", "a verdict for the product owner"],
  ["Plan agent", "a plan for the tech lead (medium/high risk)"],
  ["Orchestrator → Build agent + subagents", "a tested PR, re-checked"],
] as const;

export default function AgentsPage() {
  return (
    <div className="space-y-6">
      <PageHeader icon={Bot} section="Under the hood" title="Agents">
          A multi-agent system with people at the gates: small, single-purpose agents with structured outputs, a
          deterministic orchestrator that checks their work, and a build agent that delegates to subagents. Each card
          names the file to open.
        </PageHeader>
      <HowItWorks guide={GUIDES.agents} />
      <ol className="flex flex-wrap items-center gap-2 text-sm" aria-label="Hand-offs">
        {FLOW.map(([who, what], i) => (
          <li key={who} className="flex items-center gap-2">
            <span className="rounded-md border border-brand/40 bg-brand/5 px-2 py-1">
              <strong>{who}</strong>
              <span className="block text-xs text-muted">→ {what}</span>
            </span>
            {i < FLOW.length - 1 ? <span aria-hidden="true">→</span> : null}
          </li>
        ))}
      </ol>
      <Suspense fallback={<p className="text-muted">Loading usage…</p>}>
        <Usage />
      </Suspense>
      <div className="grid gap-4 lg:grid-cols-2">
        {AGENTS.map((a) => (
          <Card key={a.id} a={a} />
        ))}
      </div>
      <Suspense fallback={<p className="text-muted">Loading subagents…</p>}>
        <Subagents />
      </Suspense>
    </div>
  );
}

function Card({ a }: { a: AgentInfo }) {
  const tone = a.kind === "deterministic" ? "border-ok/40" : a.kind === "agent-sdk" ? "border-brand/50" : "border-line";
  return (
    <article className={`card space-y-2 text-sm ${tone}`} aria-labelledby={`agent-${a.id}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={`agent-${a.id}`} className="font-medium">
          {a.name}
        </h2>
        <span className="pill">{a.kind === "deterministic" ? "deterministic code" : a.kind === "agent-sdk" ? "Claude Agent SDK" : "single LLM call"}</span>
      </div>
      <p>{a.job}</p>
      <dl className="grid gap-x-3 gap-y-1 text-xs sm:grid-cols-[90px_1fr]">
        <dt className="text-muted">Model</dt>
        <dd>{a.model}</dd>
        <dt className="text-muted">In</dt>
        <dd>{a.inputs}</dd>
        <dt className="text-muted">Out</dt>
        <dd>{a.outputs}</dd>
        <dt className="text-muted">Tools</dt>
        <dd>{a.tools}</dd>
        <dt className="text-muted">Guardrails</dt>
        <dd>{a.guardrails.join(" · ")}</dd>
        <dt className="text-muted">Code</dt>
        <dd className="font-mono">{a.code}</dd>
      </dl>
    </article>
  );
}

async function Subagents() {
  await connection();
  await requireUser();
  const docs = await Promise.all(
    SUBAGENTS.map(async (id) => {
      const text = await readAppFile(`.claude/agents/${id}.md`).catch(() => "");
      const description = text.match(/^description:\s*(.+)$/m)?.[1]?.replace(/^["']|["']$/g, "") ?? "";
      const tools = text.match(/^tools:\s*(.+)$/m)?.[1] ?? "";
      return { id, description, tools };
    }),
  );
  return (
    <section className="space-y-2" aria-labelledby="subagents">
      <h2 id="subagents" className="font-medium">
        Build agent subagents <span className="text-sm font-normal text-muted">(client repo: .claude/agents/)</span>
      </h2>
      <ul className="grid gap-2 md:grid-cols-2">
        {docs.map((d) => (
          <li key={d.id} className="card space-y-1 p-3 text-sm">
            <p className="font-mono font-medium">{d.id}</p>
            <p className="text-muted">{d.description || "-"}</p>
            {d.tools ? <p className="text-xs">Tools: {d.tools}</p> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Which agent name each llm_calls row is logged under (server/llm.ts recordCall). */
const LOGGED_AS: Record<string, string> = { ask: "ask", feedback: "feedback-triage", story: "story", critic: "critic", mockup: "mockup", plan: "plan" };

/** Real usage from the database: every console agent's calls, and the build agent's runs. */
async function Usage() {
  await connection();
  await requireUser();
  const db = await getDb();
  const [calls, [build]] = await Promise.all([
    db
      .select({
        agent: llmCalls.agent,
        model: sql<string>`min(${llmCalls.model})`,
        n: sql<number>`count(*)::int`,
        ms: sql<number>`avg(${llmCalls.ms})::int`,
        cost: sql<number>`sum(${llmCalls.costUsd})::float`,
        out: sql<number>`avg(${llmCalls.outputTokens})::int`,
        last: sql<Date>`max(${llmCalls.at})`,
      })
      .from(llmCalls)
      .groupBy(llmCalls.agent),
    db
      .select({
        n: sql<number>`count(*)::int`,
        ok: sql<number>`count(*) filter (where ${runs.status} = 'pr_opened')::int`,
        cost: sql<number>`coalesce(sum(${runs.costUsd}), 0)::float`,
        turns: sql<number>`coalesce(avg(${runs.turns}), 0)::int`,
        last: sql<Date | null>`max(${runs.startedAt})`,
      })
      .from(runs),
  ]);
  const rows = AGENTS.filter((a) => LOGGED_AS[a.id]).map((a) => ({ a, c: calls.find((c) => c.agent === LOGGED_AS[a.id]) }));
  return (
    <section className="space-y-2" aria-labelledby="usage">
      <h2 id="usage" className="font-medium">
        How each agent has actually been used
      </h2>
      <div className="overflow-x-auto rounded-lg border border-line bg-surface">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Calls, speed and cost per agent</caption>
          <thead className="border-b border-line text-muted">
            <tr>
              {["Agent", "Model", "Calls / runs", "Avg time", "Avg output", "Avg cost", "Total", "Last used"].map((h) => (
                <th key={h} scope="col" className="px-3 py-2 font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ a, c }) => (
              <tr key={a.id} className="border-b border-line last:border-0">
                <td className="px-3 py-2 font-medium">{a.name}</td>
                <td className="px-3 py-2 font-mono text-xs">{c?.model ?? "-"}</td>
                <td className="px-3 py-2 tabular-nums">{c?.n ?? 0}</td>
                <td className="px-3 py-2 tabular-nums">{c ? `${(c.ms / 1000).toFixed(1)} s` : "-"}</td>
                <td className="px-3 py-2 tabular-nums">{c ? `${c.out.toLocaleString()} tokens` : "-"}</td>
                <td className="px-3 py-2 tabular-nums">{c ? money(c.cost / c.n) : "-"}</td>
                <td className="px-3 py-2 tabular-nums">{c ? money(c.cost) : "-"}</td>
                <td className="px-3 py-2 text-muted">{c ? when(new Date(c.last)) : "not yet"}</td>
              </tr>
            ))}
            <tr className="border-b border-line last:border-0">
              <td className="px-3 py-2 font-medium">Build agent (Agent SDK)</td>
              <td className="px-3 py-2 font-mono text-xs">claude-sonnet-5-5</td>
              <td className="px-3 py-2 tabular-nums">
                {build.n} runs · {build.ok} PRs
              </td>
              <td className="px-3 py-2 text-muted">-</td>
              <td className="px-3 py-2 tabular-nums">{build.n ? `${build.turns} turns` : "-"}</td>
              <td className="px-3 py-2 tabular-nums">{build.n ? money(build.cost / build.n) : "-"}</td>
              <td className="px-3 py-2 tabular-nums">{money(build.cost)}</td>
              <td className="px-3 py-2 text-muted">{build.last ? when(new Date(build.last)) : "not yet"}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted">
        From the llm_calls and runs tables. The orchestrator and the knowledge MCP server make no model calls.
      </p>
    </section>
  );
}
