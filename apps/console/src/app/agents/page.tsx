import { Bot, Check, HelpCircle, MessageCircleWarning, X, type LucideIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";
import { sql } from "drizzle-orm";
import { Fold } from "@/components/fold";
import { HowItWorks } from "@/components/how-it-works";
import { PageHeader } from "@/components/page-header";
import { money, when } from "@/components/status";
import { getDb } from "@/db/client";
import { llmCalls, runs } from "@/db/schema";
import { AGENTS, EVERY_AGENT, SUBAGENTS, agentModel, type AgentInfo } from "@/lib/agents";
import { requireUser } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { MODEL_CALLS } from "@/lib/model-calls";
import { GUIDES } from "@/lib/screen-guides";
import { appHooks, liveGuardrails, type LiveGuardrail } from "@/server/agent-catalog";
import { readAppFile } from "@/server/app-repo";
import { dailyBudget } from "@/server/daily-budget";
import { modelName } from "@/server/live";

export const metadata: Metadata = { title: "Agent catalog" };

type Level = LiveGuardrail["level"];

const LEVELS: Array<{ level: Level; label: string; meaning: string; icon: LucideIcon; tone: string }> = [
  { level: "enforced", label: "Enforced", meaning: "Code stops it, whatever the model says.", icon: Check, tone: "text-ok" },
  { level: "asked", label: "Only asked for", meaning: "The agent is told to do this. Nothing stops it if it doesn't.", icon: MessageCircleWarning, tone: "text-muted" },
  { level: "missing", label: "Not in place", meaning: "A known limit.", icon: X, tone: "text-warn" },
  { level: "unchecked", label: "Couldn't check", meaning: "This rule lives in the app's repository, which couldn't be read just now.", icon: HelpCircle, tone: "text-warn" },
];

export default function AgentsPage() {
  return (
    <div className="space-y-8">
      <PageHeader icon={Bot} section="Under the hood" title="Agent catalog">
        Every AI agent this product uses: what it does, what it can read and change, and the guardrails around it.
      </PageHeader>
      <HowItWorks guide={GUIDES.agents} />
      <Suspense fallback={<p className="text-muted">Loading the catalog…</p>}>
        <Catalog />
      </Suspense>
      <Suspense fallback={<p className="text-muted">Loading helpers…</p>}>
        <Subagents />
      </Suspense>
      <Suspense fallback={<p className="text-muted">Loading usage…</p>}>
        <Usage />
      </Suspense>
    </div>
  );
}

async function Catalog() {
  await connection();
  await requireUser();
  const [hooks, today] = await Promise.all([appHooks(), getDb().then(dailyBudget)]);
  const agents = AGENTS.filter((a) => a.kind !== "code");
  const code = AGENTS.filter((a) => a.kind === "code");
  return (
    <>
      <section aria-labelledby="every-agent" className="space-y-3">
        <h2 id="every-agent" className="text-lg font-semibold">
          True for every agent
        </h2>
        <div className="card">
          <p className="mb-4 text-sm" data-testid="daily-budget">
            <strong className="font-medium">
              ${today.spentUsd.toFixed(2)} of ${today.limitUsd} spent today.
            </strong>{" "}
            {today.spentUsd >= today.limitUsd ? <span className="text-warn">Claude is paused until midnight Central time.</span> : null}
            {today.reservedUsd ? <span className="text-muted">Up to ${today.reservedUsd} more is set aside for builds running now.</span> : null}
          </p>
          <Guardrails items={EVERY_AGENT} explain />
        </div>
      </section>
      <List id="agents" title={`${agents.length} agents`} note="In the order a request meets them. Open one to see its guardrails." agents={agents} hooks={hooks} />
      <List id="code" title="Code around the agents" note="These don't call a model. They start the agents, check their work or give them knowledge." agents={code} hooks={hooks} />
    </>
  );
}

function List({ id, title, note, agents, hooks }: { id: string; title: string; note: string; agents: AgentInfo[]; hooks: Awaited<ReturnType<typeof appHooks>> }) {
  return (
    <section aria-labelledby={`${id}-h`} className="space-y-3">
      <div>
        <h2 id={`${id}-h`} className="text-lg font-semibold">
          {title}
        </h2>
        <p className="text-sm text-muted">{note}</p>
      </div>
      <div className="space-y-2">
        {agents.map((a) => (
          <Agent key={a.id} a={a} guardrails={liveGuardrails(a.guardrails, hooks)} />
        ))}
      </div>
    </section>
  );
}

function Agent({ a, guardrails }: { a: AgentInfo; guardrails: LiveGuardrail[] }) {
  const env = getEnv();
  const call = a.call ? MODEL_CALLS[a.call] : null;
  const facts: Array<[string, ReactNode]> = [
    ["Runs when", a.runsWhen],
    ["Can read", a.reads],
    ["Can change", a.changes],
    ["Tools", a.tools.length ? <span className="font-mono text-xs break-words">{a.tools.join(", ")}</span> : "None"],
    ...(a.kind === "code"
      ? []
      : ([["Model", `${modelName(agentModel(a, env))}${call ? `, ${call.effort} effort, replies up to ${call.maxTokens.toLocaleString("en-US")} tokens` : " by default"}`]] as Array<[string, ReactNode]>)),
    ["Code", <span key="code" className="font-mono text-xs wrap-anywhere">{a.code}</span>],
  ];
  return (
    <Fold
      id={`agent-${a.id}`}
      testId={`agent-${a.id}`}
      title={a.name}
      hint={
        <>
          <span className="block">{a.job}</span>
          <Counts guardrails={guardrails} />
        </>
      }
    >
      <div className="grid gap-6 lg:grid-cols-2">
        <dl className="grid content-start gap-x-3 gap-y-1 sm:grid-cols-[6rem_1fr] sm:gap-y-2">
          {facts.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted max-sm:mt-2">{label}</dt>
              <dd className="min-w-0">{value}</dd>
            </div>
          ))}
        </dl>
        <Guardrails items={guardrails} />
      </div>
    </Fold>
  );
}

function Counts({ guardrails }: { guardrails: LiveGuardrail[] }) {
  const counts = LEVELS.map((l) => ({ ...l, n: guardrails.filter((g) => g.level === l.level).length })).filter((c) => c.n);
  return (
    <span className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
      {counts.map((c) => (
        <span key={c.level} className={`inline-flex items-center gap-1 ${c.tone}`}>
          <c.icon size={13} aria-hidden="true" />
          {c.n} {c.label.toLowerCase()}
        </span>
      ))}
    </span>
  );
}

/** Guardrails grouped by how strong they are. `explain` adds what each level means. */
function Guardrails({ items, explain = false }: { items: LiveGuardrail[]; explain?: boolean }) {
  return (
    <div className="space-y-4 text-sm">
      {LEVELS.map((l) => {
        const own = items.filter((g) => g.level === l.level);
        if (!own.length) return null;
        return (
          <div key={l.level} className="space-y-1.5">
            <h3 className={`flex items-center gap-1.5 font-medium ${l.tone}`}>
              <l.icon size={15} aria-hidden="true" />
              {l.label}
            </h3>
            {explain || l.level === "unchecked" ? <p className="text-xs text-muted">{l.meaning}</p> : null}
            <ul className="space-y-2">
              {own.map((g) => (
                <li key={g.rule} className="border-l-2 border-line pl-3">
                  {g.rule}
                  {g.code ? (
                    <span className="block font-mono text-[11px] wrap-anywhere text-muted">
                      {g.code}
                      {g.test ? " · tested" : ""}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

async function Subagents() {
  await connection();
  await requireUser();
  const docs = await Promise.all(
    SUBAGENTS.map(async (id) => {
      const text = await readAppFile(`.claude/agents/${id}.md`).catch(() => "");
      const field = (name: string) => text.match(new RegExp(`^${name}:\\s*(.+)$`, "m"))?.[1]?.replace(/^["']|["']$/g, "") ?? "";
      const tools = field("tools").split(",").map((t) => t.trim()).filter(Boolean);
      return { id, description: field("description"), model: field("model"), tools, edits: tools.some((t) => ["Edit", "Write", "MultiEdit"].includes(t)) };
    }),
  );
  return (
    <section className="space-y-3" aria-labelledby="subagents">
      <div>
        <h2 id="subagents" className="text-lg font-semibold">
          The build agent&apos;s helpers
        </h2>
        <p className="text-sm text-muted">
          The build agent can hand part of its work to these. Its budget and blocked files and commands apply to them too. They are
          defined in the app&apos;s repository, in <code>.claude/agents</code>.
        </p>
      </div>
      <ul className="grid gap-2 md:grid-cols-2">
        {docs.map((d) => (
          <li key={d.id} className="card space-y-1 p-4 text-sm">
            <h3 className="font-medium">{d.id}</h3>
            {d.description ? (
              <>
                <p className="text-muted">{d.description}</p>
                {d.tools.length ? <p>{d.edits ? "Can edit files." : "Has no editing tools."}</p> : <p>No tool list of its own, so it has the build agent&apos;s tools.</p>}
                <p className="text-xs text-muted">
                  {d.model ? modelName(d.model) : "The build agent's model"}
                  {d.tools.length ? ` · ${d.tools.join(", ")}` : ""}
                </p>
              </>
            ) : (
              <p className="text-muted">Its definition couldn&apos;t be read just now.</p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Real usage from the database: every console agent's calls, and the build agent's runs. */
async function Usage() {
  await connection();
  await requireUser();
  const db = await getDb();
  const env = getEnv();
  const agent = sql<string>`split_part(${llmCalls.agent}, ':', 1)`;
  const [calls, [build]] = await Promise.all([
    db
      .select({
        agent,
        n: sql<number>`count(*)::int`,
        ms: sql<number>`avg(${llmCalls.ms})::int`,
        cost: sql<number>`sum(${llmCalls.costUsd})::float`,
        last: sql<Date>`max(${llmCalls.at})`,
      })
      .from(llmCalls)
      .groupBy(agent),
    db
      .select({
        n: sql<number>`count(*)::int`,
        ok: sql<number>`count(*) filter (where ${runs.status} = 'pr_opened')::int`,
        cost: sql<number>`coalesce(sum(${runs.costUsd}), 0)::float`,
        last: sql<Date | null>`max(${runs.startedAt})`,
      })
      .from(runs),
  ]);
  const rows = AGENTS.filter((a) => a.kind !== "code").map((a) => {
    if (a.kind === "agent-sdk") return { a, used: `${build.n} build${build.n === 1 ? "" : "s"}, ${build.ok} pull request${build.ok === 1 ? "" : "s"}`, n: build.n, ms: null, cost: build.cost, last: build.last };
    const c = calls.find((x) => x.agent === a.loggedAs);
    return { a, used: `${c?.n ?? 0} call${c?.n === 1 ? "" : "s"}`, n: c?.n ?? 0, ms: c?.ms ?? null, cost: c?.cost ?? 0, last: c?.last ?? null };
  });
  return (
    <section className="space-y-3" aria-labelledby="usage">
      <h2 id="usage" className="text-lg font-semibold">
        How much each agent has been used
      </h2>
      <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Use, speed and cost per agent</caption>
          <thead className="border-b border-line text-muted">
            <tr>
              {["Agent", "Model", "Used", "Average time", "Average cost", "Total", "Last used"].map((h) => (
                <th key={h} scope="col" className="px-3 py-2 font-medium whitespace-nowrap">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ a, used, n, ms, cost, last }) => (
              <tr key={a.id} className="border-b border-line last:border-0">
                <th scope="row" className="px-3 py-2 font-medium whitespace-nowrap">
                  {a.name}
                </th>
                <td className="px-3 py-2 whitespace-nowrap">{modelName(agentModel(a, env))}</td>
                <td className="px-3 py-2 whitespace-nowrap tabular-nums">{used}</td>
                <td className="px-3 py-2 tabular-nums">{ms === null ? "-" : `${(ms / 1000).toFixed(1)} s`}</td>
                <td className="px-3 py-2 tabular-nums">{n ? money(cost / n) : "-"}</td>
                <td className="px-3 py-2 tabular-nums">{money(cost)}</td>
                <td className="px-3 py-2 whitespace-nowrap text-muted">{last ? when(new Date(last)) : "Not yet"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-sm text-muted">
        To see what an agent was sent and what it answered, the platform admin can{" "}
        <Link href="/under-the-hood" className="text-brand hover:underline">
          follow a request
        </Link>
        .
      </p>
    </section>
  );
}
