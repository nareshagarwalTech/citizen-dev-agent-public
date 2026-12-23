import { MessageSquareText } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { HowItWorks } from "@/components/how-it-works";
import { when } from "@/components/status";
import { getDb } from "@/db/client";
import { requests, type FeedbackRow } from "@/db/schema";
import { requireActor } from "@/lib/auth";
import { GUIDES } from "@/lib/screen-guides";
import { inArray } from "drizzle-orm";
import { groupCounts, listGroups, type GroupView } from "@/server/feedback";
import { GroupActions } from "./group-actions";

export const metadata: Metadata = { title: "Feedback" };

const TABS = [
  { id: "open", label: "To decide" },
  { id: "in_request", label: "In a request" },
  { id: "dismissed", label: "Dismissed" },
] as const;
type Tab = (typeof TABS)[number]["id"];

export default function FeedbackPage({ searchParams }: PageProps<"/feedback">) {
  return (
    <Suspense fallback={<p className="text-muted">Loading…</p>}>
      <Inbox searchParams={searchParams} />
    </Suspense>
  );
}

async function Inbox({ searchParams }: { searchParams: PageProps<"/feedback">["searchParams"] }) {
  await connection();
  const { persona } = await requireActor();
  const raw = (await searchParams).status;
  const tab: Tab = TABS.some((t) => t.id === raw) ? (raw as Tab) : "open";
  const db = await getDb();
  const [groups, counts] = await Promise.all([listGroups(db, tab), groupCounts(db)]);
  const requestIds = groups.flatMap((g) => (g.requestId ? [g.requestId] : []));
  const keys = requestIds.length
    ? new Map((await db.select({ id: requests.id, key: requests.storyKey }).from(requests).where(inArray(requests.id, requestIds))).map((r) => [r.id, r.key]))
    : new Map<string, string | null>();
  const isPo = persona.role === "product_owner";

  return (
    <div className="space-y-5">
      <PageHeader icon={MessageSquareText} section="Work" title="Customer feedback">
        Sent from the marketplace&apos;s &quot;Send feedback&quot; button. Claude tags each message and groups similar ones; the product owner turns a
        group into a request or dismisses it. Personal details are removed from the text before anything is stored.
      </PageHeader>
      {!isPo ? (
        <p className="rounded-md border border-line bg-surface p-3 text-sm" role="note">
          You&apos;re acting as {persona.name}. Only the product owner (Sam Rivera) turns feedback into requests or dismisses it.
        </p>
      ) : null}
      <nav aria-label="Feedback status" className="flex flex-wrap gap-1 text-sm">
        {TABS.map((t) => (
          <Link
            key={t.id}
            href={t.id === "open" ? "/feedback" : `/feedback?status=${t.id}`}
            aria-current={tab === t.id ? "page" : undefined}
            className={`rounded-md px-3 py-1.5 ${tab === t.id ? "bg-brand/10 font-medium text-brand" : "text-muted hover:bg-background"}`}
          >
            {t.label} <span className="tabular-nums">({counts[t.id]})</span>
          </Link>
        ))}
      </nav>
      {!groups.length ? (
        <p className="card text-sm text-muted">{tab === "open" ? "No feedback waiting for a decision." : "Nothing here yet."}</p>
      ) : (
        <ul className="space-y-3" data-testid="feedback-groups">
          {groups.map((g) => (
            <GroupCard key={g.id} g={g} isPo={isPo} requestKey={g.requestId ? (keys.get(g.requestId) ?? null) : null} />
          ))}
        </ul>
      )}
      <HowItWorks guide={GUIDES.feedback} />
    </div>
  );
}

const distinct = <T,>(xs: Array<T | undefined | null>) => [...new Set(xs.filter((x): x is T => x != null && x !== ""))];

function GroupCard({ g, isPo, requestKey }: { g: GroupView; isPo: boolean; requestKey: string | null }) {
  const types = distinct(g.items.map((i) => i.tags?.type));
  const modules = distinct(g.items.map((i) => i.tags?.module));
  const pages = distinct(g.items.map((i) => i.page));
  const negative = g.items.filter((i) => i.tags?.sentiment === "negative").length;
  const flagged = g.items.filter((i) => i.flags.some((f) => f.kind === "injection")).length;
  return (
    <li className="card space-y-3" data-testid="feedback-group">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-medium">{g.title}</h2>
          {g.summary ? <p className="text-sm text-muted">{g.summary}</p> : null}
        </div>
        <span className="pill border-brand/40 bg-brand/5 text-brand" data-testid="feedback-count">
          {g.items.length} message{g.items.length === 1 ? "" : "s"}
        </span>
      </div>
      <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
        {types.length ? <span>Type: {types.join(", ")}</span> : <span>Not tagged (no model)</span>}
        {modules.length ? <span>Area: {modules.join(", ")}</span> : null}
        {negative ? <span className="text-warn">{negative} unhappy</span> : null}
        <span>Pages: {pages.join(", ")}</span>
        <span>Latest {when(g.lastAt)}</span>
        {flagged ? <span className="text-danger">{flagged} flagged by the input scanner</span> : null}
      </p>
      <details className="text-sm">
        <summary className="cursor-pointer text-muted">What customers said</summary>
        <ul className="mt-2 space-y-2">
          {g.items.slice(0, 20).map((i) => (
            <Message key={i.id} i={i} showEmail={isPo} />
          ))}
          {g.items.length > 20 ? <li className="text-xs text-muted">and {g.items.length - 20} more</li> : null}
        </ul>
      </details>
      {g.status === "open" && isPo ? <GroupActions groupId={g.id} title={g.title} /> : null}
      {g.status === "in_request" && g.requestId ? (
        <p className="text-sm">
          Turned into{" "}
          <Link href={`/requests/${g.requestId}`} className="text-brand hover:underline">
            {requestKey ?? "a request"}
          </Link>{" "}
          by {g.closedBy}
          {g.closedAt ? `, ${when(g.closedAt)}` : ""}.
        </p>
      ) : null}
      {g.status === "dismissed" ? (
        <p className="text-sm text-muted">
          Dismissed by {g.closedBy}
          {g.closedAt ? `, ${when(g.closedAt)}` : ""}: “{g.closedNote}”
        </p>
      ) : null}
    </li>
  );
}

/** The reply email is shown only to the product owner, who answers customers; it never reaches a model. */
function Message({ i, showEmail }: { i: FeedbackRow; showEmail: boolean }) {
  return (
    <li className="border-l-2 border-line pl-2">
      <span className="whitespace-pre-line">{i.text}</span>
      <span className="block text-xs text-muted">
        {i.kind} · {i.page} · {when(i.at)}
        {i.tags ? ` · ${i.tags.type}, ${i.tags.sentiment}` : ""}
        {i.contactEmail ? (showEmail ? <> · reply to <a href={`mailto:${i.contactEmail}`} className="text-brand hover:underline">{i.contactEmail}</a></> : " · wants a reply") : ""}
      </span>
    </li>
  );
}
