import { asc, eq, inArray } from "drizzle-orm";
import { ChevronLeft, Workflow } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { SwitchToButton } from "@/components/acting-as-select";
import { PageHeader } from "@/components/page-header";
import { money, when } from "@/components/status";
import { getDb } from "@/db/client";
import { llmCalls, runEvents, runs } from "@/db/schema";
import { requireActor } from "@/lib/auth";
import { buildTrace, traceTotals, type BuildFacts, type CallFacts, type Lane, type TraceStep } from "@/lib/trace";
import type { Hood } from "@/lib/trace-hood";
import { listRequestEvents } from "@/server/request-events";
import { getRequest } from "@/server/requests";

export const metadata: Metadata = { title: "Technical trace" };

/** Admin-only: every call and decision for one request, in order, with what happens under the hood at each step. */
export default function TracePage({ params }: PageProps<"/requests/[id]/trace">) {
  return (
    <Suspense fallback={<p className="text-muted">Loading the trace…</p>}>
      <Trace params={params} />
    </Suspense>
  );
}

async function Trace({ params }: Pick<PageProps<"/requests/[id]/trace">, "params">) {
  await connection();
  const { persona } = await requireActor();
  const { id } = await params;
  if (persona.role !== "admin") {
    return (
      <div className="space-y-4">
        <PageHeader icon={Workflow} section="Admin" title="Technical trace" />
        <div className="card space-y-2 text-sm" role="status">
          <p>The technical trace is for the platform admin.</p>
          <SwitchToButton personaId="morgan" label="Switch to Morgan (Platform admin)" />
        </div>
      </div>
    );
  }
  const db = await getDb();
  const r = await getRequest(db, id);
  if (!r) notFound();

  const [events, calls, runRows] = await Promise.all([
    listRequestEvents(db, r.id),
    db.select().from(llmCalls).where(eq(llmCalls.requestId, r.id)).orderBy(asc(llmCalls.at)),
    db.select().from(runs).where(eq(runs.requestId, r.id)).orderBy(asc(runs.startedAt)),
  ]);
  const runEventRows = runRows.length
    ? await db.select().from(runEvents).where(inArray(runEvents.runId, runRows.map((x) => x.id))).orderBy(asc(runEvents.id))
    : [];
  const steps = buildTrace({
    events,
    calls,
    runs: runRows.map((x) => ({ ...x, events: runEventRows.filter((e) => e.runId === x.id) })),
  });
  const totals = traceTotals(steps);
  const key = r.storyKey ?? runRows[0]?.workItem.key ?? null;

  return (
    <div className="space-y-6">
      <Link href={`/requests/${r.id}`} className="inline-flex items-center gap-1 text-sm text-muted hover:text-foreground">
        <ChevronLeft aria-hidden className="size-4" /> Back to the request
      </Link>
      <PageHeader icon={Workflow} section="Admin" title={`Technical trace${key ? ` · ${key}` : ""}`}>
        Every model call, decision and build step for this request, oldest first. Open a step for the code that ran, what was
        sent to the model, what guards it, what you can change, and what production would use. Times are US Central.
      </PageHeader>

      <section aria-labelledby="req-h" className="card space-y-2 text-sm">
        <h2 id="req-h" className="font-semibold">
          {r.story?.title ?? "Request"}
        </h2>
        <p className="text-muted">“{r.text}”</p>
        <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-4">
          <Stat label="Steps" value={String(steps.length)} />
          <Stat label="Console model calls" value={`${totals.calls} · ${money(totals.modelCostUsd)}`} />
          <Stat label="Builds" value={`${totals.builds} · ${money(totals.buildCostUsd)}`} />
          <Stat label="Total AI cost" value={money(totals.modelCostUsd + totals.buildCostUsd)} />
          <Stat label="People's decisions" value={String(totals.decisions)} />
          <Stat label="Tokens in / out (console)" value={`${fmt(totals.inputTokens + totals.cacheReadTokens)} / ${fmt(totals.outputTokens)}`} />
          <Stat label="Prompt-cache hits" value={totals.cacheHitRate === null ? "–" : `${Math.round(totals.cacheHitRate * 100)}% of prompt tokens`} />
          <Stat label="First to last step" value={totals.elapsedMs === null ? "–" : duration(totals.elapsedMs)} />
        </dl>
        <Legend />
      </section>

      {steps.length === 0 ? (
        <p className="text-muted">Nothing recorded for this request yet.</p>
      ) : (
        <ol className="relative space-y-3 border-l border-line pl-5" aria-label="Trace steps">
          {steps.map((s, i) => (
            <Step key={s.id} s={s} n={i + 1} />
          ))}
        </ol>
      )}
    </div>
  );
}

const LANE: Record<Lane, { label: string; dot: string }> = {
  person: { label: "Person", dot: "bg-brand" },
  scanner: { label: "Input scanner (code)", dot: "bg-warn" },
  agent: { label: "Console model call", dot: "bg-ok" },
  build: { label: "Build (Agent SDK in Actions)", dot: "bg-danger" },
  github: { label: "GitHub / system", dot: "bg-muted" },
};

function Legend() {
  return (
    <ul className="flex flex-wrap gap-3 pt-1 text-xs text-muted" aria-label="Lanes">
      {Object.values(LANE).map((l) => (
        <li key={l.label} className="inline-flex items-center gap-1.5">
          <span aria-hidden className={`inline-block size-2.5 rounded-full ${l.dot}`} />
          {l.label}
        </li>
      ))}
    </ul>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  );
}

function Step({ s, n }: { s: TraceStep; n: number }) {
  return (
    <li className="relative" data-testid="trace-step" data-lane={s.lane}>
      <span aria-hidden className={`absolute -left-[26px] top-4 size-3 rounded-full ring-2 ring-surface ${LANE[s.lane].dot}`} />
      <article className="card space-y-2">
        <header className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="font-semibold">
            <span className="text-muted">{n}. </span>
            {s.title}
          </h3>
          <span className="text-xs text-muted">{when(s.at)}</span>
        </header>
        <p className="text-xs text-muted">
          {LANE[s.lane].label} · {s.actor}
          {s.stage ? ` · stage ${s.stage.from ?? "new"} → ${s.stage.to}` : ""}
        </p>
        {s.call ? <CallChips c={s.call} /> : null}
        {s.note ? <p className="whitespace-pre-wrap text-sm">{s.note}</p> : null}
        <p className="text-sm">{s.hood.what}</p>
        {s.build ? <BuildDetail b={s.build} /> : null}
        <details className="rounded-md border border-line p-3 text-sm">
          <summary className="cursor-pointer font-medium">Under the hood</summary>
          <HoodDetail h={s.hood} />
        </details>
      </article>
    </li>
  );
}

function CallChips({ c }: { c: CallFacts }) {
  const chips = [
    c.model,
    `${fmt(c.inputTokens)} in`,
    c.cacheReadTokens ? `${fmt(c.cacheReadTokens)} cache read` : null,
    c.cacheWriteTokens ? `${fmt(c.cacheWriteTokens)} cache write` : null,
    `${fmt(c.outputTokens)} out`,
    duration(c.ms),
    money(c.costUsd),
    c.outcome !== "end_turn" && c.outcome !== "ok" ? `stop: ${c.outcome}` : null,
  ].filter(Boolean);
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Call facts">
      {chips.map((t) => (
        <li key={t} className="pill font-mono text-[11px]">
          {t}
        </li>
      ))}
    </ul>
  );
}

function BuildDetail({ b }: { b: BuildFacts }) {
  return (
    <div className="space-y-3 rounded-md border border-danger/30 p-3 text-sm">
      <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-4">
        <Stat label="Run" value={b.runId} />
        <Stat label="Mode" value={b.mode === "github" ? "GitHub Actions" : "Local"} />
        <Stat label="Model · effort" value={`${b.model ?? "–"} · ${b.effort} (risk ${b.workItem.riskTier})`} />
        <Stat label="Cost · turns" value={`${money(b.costUsd)} · ${b.turns}`} />
        <Stat label="Claude working" value={b.agentMs === null ? "–" : duration(b.agentMs)} />
        <Stat label="Independent checks" value={b.gatesMs === null ? "–" : duration(b.gatesMs)} />
        <Stat label="Whole run" value={b.totalMs === null ? "–" : duration(b.totalMs)} />
        <Stat label="Check attempts" value={b.attempts === null ? "–" : String(b.attempts)} />
        <Stat label="Work item" value={`${b.workItem.type}, ${b.workItem.criteria} criteria`} />
        <Stat label="Plan approved by" value={b.workItem.planApprovedBy ?? "– (not needed below high risk)"} />
      </dl>
      {b.prUrl ? (
        <p>
          Pull request:{" "}
          <a href={b.prUrl} className="text-brand hover:underline" target="_blank" rel="noreferrer">
            {b.prUrl.replace("https://github.com/", "")}
          </a>
        </p>
      ) : null}
      {b.phases.length ? (
        <Block title="Orchestrator phases (run.ts)">
          <ol className="list-decimal space-y-0.5 pl-5">
            {b.phases.map((p, i) => (
              <li key={i}>
                <span className="font-medium">{p.phase.replace(/_/g, " ")}</span>
                {p.detail ? <span className="text-muted"> · {p.detail.slice(0, 300)}</span> : null}
              </li>
            ))}
          </ol>
        </Block>
      ) : (
        <p className="text-muted">No step-by-step events were posted back for this run (only its summary).</p>
      )}
      {b.toolCounts.length ? (
        <Block title="Tool calls the agent made (each passed the PreToolUse hook first)">
          <p>{b.toolCounts.map((t) => `${t.tool} × ${t.count}`).join(" · ")}</p>
          {b.skills.length ? <p>Skills loaded: {b.skills.join(", ")}</p> : null}
          {b.subagents.length ? <p>Subagents called (own context): {b.subagents.join(", ")}</p> : null}
          {b.filesEdited.length ? (
            <p>
              Files written: <span className="font-mono text-xs">{b.filesEdited.join(", ")}</span>
            </p>
          ) : null}
          {b.commands.length ? (
            <details>
              <summary className="cursor-pointer">Commands run ({b.commands.length})</summary>
              <ul className="mt-1 space-y-0.5 font-mono text-xs">
                {b.commands.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            </details>
          ) : null}
        </Block>
      ) : null}
      {b.gates.length ? (
        <Block title="Independent gates (gates.ts, last attempt)">
          <ul className="space-y-0.5">
            {b.gates.map((g) => (
              <li key={g.name}>
                <span className={g.passed ? "text-ok" : "text-danger"}>{g.passed ? "✓" : "✗"}</span> {g.name}
                {!g.passed ? <span className="text-muted"> · {g.detail.split("\n").slice(-2).join(" ").slice(0, 300)}</span> : null}
              </li>
            ))}
          </ul>
        </Block>
      ) : null}
      {b.messages.length ? (
        <Block title="What Claude said (first messages)">
          <ul className="list-disc space-y-1 pl-5">
            {b.messages.map((m, i) => (
              <li key={i} className="whitespace-pre-wrap">
                {m}
              </li>
            ))}
          </ul>
        </Block>
      ) : null}
    </div>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <h4 className="text-xs font-semibold uppercase tracking-wide text-muted">{title}</h4>
      {children}
    </div>
  );
}

function HoodDetail({ h }: { h: Hood }) {
  const lists: Array<[string, string[] | undefined, boolean]> = [
    ["Code path", h.code, true],
    ["Sent over the wire", h.sent, false],
    ["Guards", h.guards, false],
    ["Change at design time (git, reviewed)", h.designTime, false],
    ["Change at run time (no code change)", h.runTime, false],
    ["In a production system", h.production, false],
  ];
  return (
    <div className="mt-2 space-y-3">
      {lists.map(([title, items, mono]) =>
        items?.length ? (
          <Block key={title} title={title}>
            <ul className={`list-disc space-y-1 pl-5 ${mono ? "font-mono text-xs" : ""}`}>
              {items.map((i) => (
                <li key={i}>{i}</li>
              ))}
            </ul>
          </Block>
        ) : null,
      )}
      {h.returns ? (
        <Block title="Returns">
          <p>{h.returns}</p>
        </Block>
      ) : null}
      {h.asks?.length ? (
        <Block title="If they ask">
          <dl className="space-y-2">
            {h.asks.map((a) => (
              <div key={a.q}>
                <dt className="font-medium">{a.q}</dt>
                <dd className="text-muted">{a.a}</dd>
              </div>
            ))}
          </dl>
        </Block>
      ) : null}
    </div>
  );
}

function fmt(n: number): string {
  return n >= 10_000 ? `${(n / 1000).toFixed(0)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}

function duration(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  const s = Math.round(ms / 1000);
  if (s < 90) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 90) return `${m} min`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h} h ${m % 60} min` : `${Math.round(h / 24)} days`;
}
