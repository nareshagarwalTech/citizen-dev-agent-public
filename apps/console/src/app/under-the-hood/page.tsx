import { Route } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { AdminOnly } from "@/components/admin-only";
import { PageHeader } from "@/components/page-header";
import { StatusPill, money, when } from "@/components/status";
import { getDb } from "@/db/client";
import { requireActor } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { NOT_RECORDED, SCORE_LEVELS } from "@/lib/score-guide";
import { KEEP_DAYS } from "@/server/call-capture";
import { agentActivity, recentRequests } from "@/server/hood";

export const metadata: Metadata = { title: "Under the hood" };

export default function UnderTheHoodPage() {
  return (
    <Suspense fallback={<p className="text-muted">Loading…</p>}>
      <Hood />
    </Suspense>
  );
}

async function Hood() {
  await connection();
  const { persona } = await requireActor();
  if (persona.role !== "admin") return <AdminOnly icon={Route} title="Follow a request" />;
  const db = await getDb();
  const env = getEnv();
  const [agents, requests] = await Promise.all([agentActivity(db), recentRequests(db)]);
  const settings: Array<[string, string, string]> = [
    ["Prompts and replies", env.savePrompts ? "Saved" : "Not saved", env.savePrompts ? `Secrets and personal data are masked. Deleted after ${KEEP_DAYS} days.` : "Only tokens, time and cost are kept. Set SAVE_PROMPTS=1 to save the text."],
    ["Prompt cache", "On", "Anthropic keeps the fixed part of each agent's prompt for a few minutes and charges less to read it."],
    ["Semantic search", env.VOYAGE_API_KEY ? "On" : "Off", env.VOYAGE_API_KEY ? "Knowledge is searched by meaning as well as by keyword, then reranked." : "Knowledge is searched by keyword only. It needs a VOYAGE_API_KEY."],
    ["Semantic cache", "None", "No agent reuses an answer because two questions are similar."],
  ];
  return (
    <div className="space-y-8">
      <PageHeader icon={Route} section="Under the hood" title="Follow a request">
        See what each agent was sent, what it sent back, what the cache and search did, and how each score was worked out.
      </PageHeader>

      <section aria-label="What is switched on" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {settings.map(([label, value, note]) => (
          <div key={label} className="card space-y-1 p-4">
            <p className="text-sm text-muted">{label}</p>
            <p className="text-lg font-semibold">{value}</p>
            <p className="text-xs text-muted">{note}</p>
          </div>
        ))}
      </section>

      <section aria-labelledby="requests-h" className="space-y-3">
        <h2 id="requests-h" className="text-lg font-semibold">
          Pick a request
        </h2>
        {requests.length ? (
          <ul className="divide-y divide-line rounded-2xl border border-line bg-surface">
            {requests.map((r) => (
              <li key={r.id}>
                <Link href={`/requests/${r.id}/trace`} className="block space-y-1 px-4 py-3 hover:bg-background">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="min-w-0 break-words font-medium">
                      {r.key ? <span className="text-muted">{r.key} </span> : null}
                      {r.title}
                    </span>
                    <StatusPill status={r.status} />
                    {r.deleted ? <span className="pill">Deleted</span> : null}
                  </span>
                  <span className="block text-xs text-muted">
                    {r.calls} model call{r.calls === 1 ? "" : "s"} · {r.builds} build{r.builds === 1 ? "" : "s"} · {money(r.costUsd)} · {when(r.updatedAt)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="card text-sm text-muted">No requests yet. Raise an idea or a bug, then come back to follow it.</p>
        )}
      </section>

      <section aria-labelledby="agents-h" className="space-y-3">
        <h2 id="agents-h" className="text-lg font-semibold">
          Every agent that calls a model
        </h2>
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {agents.map((a) => (
            <li key={a.key} className="card flex flex-col gap-2 p-4 text-sm">
              <h3 className="font-medium">{a.name}</h3>
              <p className="flex-1 text-muted">{a.job}</p>
              <p className="text-xs">
                {a.calls} call{a.calls === 1 ? "" : "s"} · {money(a.costUsd)}
                {a.cacheShare !== null ? ` · ${Math.round(a.cacheShare * 100)}% of prompts from cache` : ""}
              </p>
              <p className="font-mono text-xs text-muted">{a.model}</p>
              {a.latest ? (
                <Link href={`/under-the-hood/calls/${a.latest.callId}`} className="text-brand hover:underline">
                  See its latest call
                </Link>
              ) : (
                <p className="text-xs text-muted">No calls yet</p>
              )}
            </li>
          ))}
        </ul>
        <p className="text-sm text-muted">
          The build agent runs in the client&apos;s repository. Its steps, tools and checks are inside each request, and on{" "}
          <Link href="/runs" className="text-brand hover:underline">
            Runs
          </Link>
          .
        </p>
      </section>

      <section aria-labelledby="scores-h" className="space-y-3">
        <h2 id="scores-h" className="text-lg font-semibold">
          How scores are worked out at each level
        </h2>
        <ol className="divide-y divide-line rounded-2xl border border-line bg-surface text-sm">
          {SCORE_LEVELS.map((s) => (
            <li key={s.level} className="grid gap-1 px-4 py-3 md:grid-cols-[11rem_1fr]">
              <div>
                <p className="font-medium">{s.level}</p>
                <p className="text-xs text-muted">Decided by: {s.by.toLowerCase()}</p>
              </div>
              <div className="min-w-0">
                <p className="font-medium">{s.score}</p>
                <p className="text-muted">
                  {s.how}{" "}
                  {s.href ? (
                    <Link href={s.href} className="text-brand hover:underline">
                      Open {s.hrefLabel}
                    </Link>
                  ) : null}
                </p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="missing-h" className="space-y-3">
        <h2 id="missing-h" className="text-lg font-semibold">
          What you won&apos;t find here
        </h2>
        <dl className="grid gap-3 text-sm md:grid-cols-2">
          {NOT_RECORDED.map((n) => (
            <div key={n.title} className="card p-4">
              <dt className="font-medium">{n.title}</dt>
              <dd className="text-muted">{n.body}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
