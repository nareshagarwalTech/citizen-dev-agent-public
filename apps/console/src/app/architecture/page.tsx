import { desc, isNull } from "drizzle-orm";
import { Layers } from "lucide-react";
import Link from "next/link";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { SwitchToButton } from "@/components/acting-as-select";
import { StatusPill, when } from "@/components/status";
import { getDb } from "@/db/client";
import { requests } from "@/db/schema";
import { requireActor } from "@/lib/auth";
import { AGENT_ARCH, PLATFORM, STEPS, type AgentArch, type ArchStep, type Tech } from "@/lib/architecture";

export const metadata: Metadata = { title: "Architecture" };

/** Admin-only reference: how every step and every agent is built today, and what production would use instead. */
export default function ArchitecturePage() {
  return (
    <Suspense fallback={<p className="text-muted">Loading the architecture…</p>}>
      <AdminOnly />
    </Suspense>
  );
}

async function AdminOnly() {
  await connection();
  const { persona } = await requireActor();
  if (persona.role !== "admin") {
    return (
      <div className="space-y-4">
        <PageHeader icon={Layers} section="Admin" title="Architecture" />
        <div className="card space-y-2 text-sm" role="status">
          <p>The architecture reference is for the platform admin.</p>
          <SwitchToButton personaId="morgan" label="Switch to Morgan (Platform admin)" />
        </div>
      </div>
    );
  }
  const db = await getDb();
  const recent = await db
    .select({ id: requests.id, key: requests.storyKey, story: requests.story, text: requests.text, status: requests.status, createdAt: requests.createdAt })
    .from(requests)
    .where(isNull(requests.deletedAt))
    .orderBy(desc(requests.createdAt))
    .limit(40);
  return <Architecture traces={recent.map((r) => ({ id: r.id, key: r.key, title: r.story?.title ?? r.text.slice(0, 90), status: r.status, createdAt: r.createdAt }))} />;
}

type TraceLink = { id: string; key: string | null; title: string; status: string; createdAt: Date };

function Architecture({ traces }: { traces: TraceLink[] }) {
  return (
    <div className="space-y-6">
      <PageHeader icon={Layers} section="Admin" title="Architecture">
        Every step from request to production, and every agent: how it works in this prototype (with the file to open), what a
        production system would use, and how to make it perform better.
      </PageHeader>
      <div className="grid gap-6 lg:grid-cols-[230px_minmax(0,1fr)]">
        <SideNav />
        <div className="min-w-0 space-y-8">
          <section id="platform" aria-labelledby="platform-h" className="scroll-mt-6 space-y-3">
            <h2 id="platform-h" className="text-lg font-semibold">
              Platform at a glance
            </h2>
            <TechList items={PLATFORM} />
          </section>
          <section id="traces" aria-labelledby="traces-h" className="scroll-mt-6 space-y-3">
            <h2 id="traces-h" className="text-lg font-semibold">
              Request traces
            </h2>
            <p className="text-sm text-muted">
              Each request&apos;s technical trace: every model call (model, tokens, cache, cost, latency), every decision and
              every build step, with the code path, what was sent to the model, guards, what can be changed and the
              production equivalent.
            </p>
            <TraceList traces={traces} />
          </section>
          <section aria-labelledby="steps-h" className="space-y-4">
            <h2 id="steps-h" className="text-lg font-semibold">
              Pipeline steps
            </h2>
            {STEPS.map((s) => (
              <Step key={s.id} s={s} />
            ))}
          </section>
          <section id="agents" aria-labelledby="agents-h" className="scroll-mt-6 space-y-4">
            <h2 id="agents-h" className="text-lg font-semibold">
              Agents
            </h2>
            <AgentTable />
            {AGENT_ARCH.map((a) => (
              <Agent key={a.id} a={a} />
            ))}
          </section>
        </div>
      </div>
    </div>
  );
}

function SideNav() {
  const link = "block rounded px-2 py-1 text-muted hover:bg-foreground/[0.04] hover:text-foreground";
  return (
    <nav aria-label="Architecture sections" className="text-sm lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:self-start lg:overflow-y-auto">
      <p className="px-2 pb-1 text-[11px] font-medium uppercase tracking-wider text-muted">Overview</p>
      <a href="#platform" className={link}>
        Platform at a glance
      </a>
      <a href="#traces" className={link}>
        Request traces
      </a>
      <p className="mt-3 px-2 pb-1 text-[11px] font-medium uppercase tracking-wider text-muted">Pipeline steps</p>
      <ul>
        {STEPS.map((s) => (
          <li key={s.id}>
            <a href={`#${s.id}`} className={link}>
              {s.title}
            </a>
          </li>
        ))}
      </ul>
      <p className="mt-3 px-2 pb-1 text-[11px] font-medium uppercase tracking-wider text-muted">Agents</p>
      <ul>
        <li>
          <a href="#agents" className={link}>
            All agents (table)
          </a>
        </li>
        {AGENT_ARCH.map((a) => (
          <li key={a.id}>
            <a href={`#agent-${a.id}`} className={link}>
              {a.name}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function TraceList({ traces }: { traces: TraceLink[] }) {
  if (!traces.length) return <p className="text-sm text-muted">No requests yet.</p>;
  return (
    <div className="overflow-x-auto rounded-lg border border-line bg-surface">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Requests with a technical trace, newest first</caption>
        <thead className="border-b border-line text-muted">
          <tr>
            {["Key", "Request", "Stage", "Created (Central)"].map((h) => (
              <th key={h} scope="col" className="px-3 py-2 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {traces.map((t) => (
            <tr key={t.id} className="border-b border-line align-top last:border-0">
              <td className="px-3 py-2 font-mono text-xs">{t.key ?? "–"}</td>
              <td className="px-3 py-2">
                <Link href={`/requests/${t.id}/trace`} className="text-brand hover:underline">
                  {t.title}
                </Link>
              </td>
              <td className="px-3 py-2">
                <StatusPill status={t.status} />
              </td>
              <td className="px-3 py-2 text-xs text-muted">{when(t.createdAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TechList({ items }: { items: Tech[] }) {
  return (
    <ul className="space-y-1.5 text-sm">
      {items.map((t) => (
        <li key={t.name}>
          <span className="font-medium">{t.name}</span>
          <span className="text-muted"> · {t.role}</span>
        </li>
      ))}
    </ul>
  );
}

function Column({ title, tone, children }: { title: string; tone: string; children: React.ReactNode }) {
  return (
    <div className={`space-y-2 rounded-md border p-3 ${tone}`}>
      <h4 className="text-xs font-semibold uppercase tracking-wide text-muted">{title}</h4>
      {children}
    </div>
  );
}

function Bullets({ items }: { items: string[] }) {
  return (
    <ul className="list-disc space-y-1 pl-5 text-sm">
      {items.map((i) => (
        <li key={i}>{i}</li>
      ))}
    </ul>
  );
}

function Step({ s }: { s: ArchStep }) {
  return (
    <article id={s.id} aria-labelledby={`${s.id}-h`} className="card scroll-mt-6 space-y-3" data-testid="arch-step">
      <header className="space-y-1">
        <h3 id={`${s.id}-h`} className="font-semibold">
          {s.title}
        </h3>
        <p className="text-sm text-muted">{s.purpose}</p>
      </header>
      <div className="space-y-1">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-muted">How it works now</h4>
        <ol className="list-decimal space-y-1 pl-5 text-sm">
          {s.flow.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ol>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <Column title="Built with (prototype)" tone="border-line">
          <TechList items={s.now} />
          <p className="pt-1 text-xs text-muted">Code</p>
          <ul className="space-y-0.5 font-mono text-xs">
            {s.code.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </Column>
        <Column title="In a production system" tone="border-brand/40 bg-brand/[0.03]">
          <TechList items={s.production} />
        </Column>
      </div>
      <Column title="How it can perform better" tone="border-ok/40">
        <Bullets items={s.improve} />
      </Column>
    </article>
  );
}

function AgentTable() {
  return (
    <div className="overflow-x-auto rounded-lg border border-line bg-surface">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Every agent: pattern, model, framework and what calls it</caption>
        <thead className="border-b border-line text-muted">
          <tr>
            {["Agent", "Pattern", "Model", "Framework now", "Called by"].map((h) => (
              <th key={h} scope="col" className="px-3 py-2 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {AGENT_ARCH.map((a) => (
            <tr key={a.id} className="border-b border-line align-top last:border-0">
              <td className="px-3 py-2 font-medium">
                <a href={`#agent-${a.id}`} className="text-brand hover:underline">
                  {a.name}
                </a>
              </td>
              <td className="px-3 py-2">{a.pattern}</td>
              <td className="px-3 py-2 text-xs">{a.model}</td>
              <td className="px-3 py-2 text-xs">{a.framework}</td>
              <td className="px-3 py-2 text-xs">{a.calledBy}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Agent({ a }: { a: AgentArch }) {
  return (
    <article id={`agent-${a.id}`} aria-labelledby={`agent-${a.id}-h`} className="card scroll-mt-6 space-y-3" data-testid="arch-agent">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id={`agent-${a.id}-h`} className="font-semibold">
          {a.name}
        </h3>
        <span className="pill">{a.pattern}</span>
      </header>
      <dl className="grid gap-x-3 gap-y-1 text-sm sm:grid-cols-[120px_1fr]">
        <dt className="text-muted">Model</dt>
        <dd>{a.model}</dd>
        <dt className="text-muted">Framework now</dt>
        <dd>{a.framework}</dd>
        <dt className="text-muted">Called by</dt>
        <dd>{a.calledBy}</dd>
        <dt className="text-muted">How it runs</dt>
        <dd>{a.invocation}</dd>
      </dl>
      <div className="grid gap-3 md:grid-cols-2">
        <Column title="How it is built" tone="border-line">
          <Bullets items={a.built} />
        </Column>
        <Column title="In a production system" tone="border-brand/40 bg-brand/[0.03]">
          <TechList items={a.production} />
        </Column>
      </div>
      <Column title="How it can perform better" tone="border-ok/40">
        <Bullets items={a.improve} />
      </Column>
    </article>
  );
}
