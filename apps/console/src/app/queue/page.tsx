import { PageHeader } from "@/components/page-header";
import { Inbox, PartyPopper } from "lucide-react";
import { StatusIcon } from "@/components/stage-icon";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { RiskPill, StatusPill, when } from "@/components/status";
import { getDb } from "@/db/client";
import type { RequestRow } from "@/db/schema";
import { requireActor } from "@/lib/auth";
import { ROLE_LABEL, type Persona } from "@/lib/personas";
import { inQueue } from "@/lib/workflow";
import { listRequests, subject } from "@/server/requests";

export const metadata: Metadata = { title: "My queue" };

export default function QueuePage() {
  return (
    <Suspense fallback={<p className="text-muted">Loading…</p>}>
      <Queue />
    </Suspense>
  );
}

const ASK: Record<string, string> = {
  questions: "Answer Claude's questions",
  story_review: "Review and approve the story",
  tech_review: "Review Claude's plan",
  escalated: "Decide: retry, or take it over",
  failed: "Decide: retry, or take it over",
  code_review: "Review the pull request",
  qa: "Test on the preview: sign off or report a bug",
  uat: "Try it yourself: accept or report a bug",
  ready_to_merge: "Merge the pull request in GitHub",
};

async function Queue() {
  await connection();
  const { persona } = await requireActor();
  const rows = (await listRequests(await getDb())).filter((r) => inQueue(persona, subject(r)));
  const mine = persona.role === "requester" ? (await listRequests(await getDb())).filter((r) => r.requester === persona.name) : [];

  return (
    <div className="space-y-6">
      <PageHeader icon={Inbox} section="Work" title="My queue">
          {persona.name}, {ROLE_LABEL[persona.role]} ({persona.team}). {rows.length ? `${rows.length} waiting for you.` : "Nothing waiting for you."}
        </PageHeader>
      <List rows={rows} persona={persona} />
      {mine.length ? (
        <section className="space-y-2">
          <h2 className="font-medium">Everything I asked for</h2>
          <List rows={mine} persona={persona} />
        </section>
      ) : null}
    </div>
  );
}

function List({ rows, persona }: { rows: RequestRow[]; persona: Persona }) {
  if (!rows.length)
    return (
      <div className="card flex items-center gap-2 text-sm text-muted">
        <PartyPopper size={18} className="text-ok" aria-hidden="true" /> All clear.
      </div>
    );
  return (
    <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
      {rows.map((r) => (
        <li key={r.id}>
          <Link href={`/requests/${r.id}`} className="flex items-start gap-3 px-4 py-3 transition-colors hover:bg-background">
            <span className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand/10 text-brand">
              <StatusIcon status={r.status} size={16} />
            </span>
            <span className="min-w-0 flex-1 space-y-1">
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs text-muted">{r.storyKey ?? "new"}</span>
                {r.story ? <RiskPill tier={r.story.riskTier} /> : null}
                <StatusPill status={r.status} />
              </span>
              <span className="line-clamp-2 font-medium">{r.story?.title ?? r.text}</span>
              {inQueue(persona, subject(r)) ? <span className="block text-xs font-medium text-brand">{ASK[r.status] ?? ""}</span> : null}
            </span>
            <span className="hidden w-40 shrink-0 text-right text-xs text-muted sm:block">
              {r.requester} · {when(r.updatedAt)}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
