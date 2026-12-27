import { ChevronLeft, Route } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { AdminOnly } from "@/components/admin-only";
import { CacheDetail, CostDetail, HoodDetail, SearchDetail, TextBox, noTextReason } from "@/components/call-detail";
import { PageHeader } from "@/components/page-header";
import { money, when } from "@/components/status";
import { getDb } from "@/db/client";
import { requireActor } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { agentTitle } from "@/lib/trace";
import { agentHood } from "@/lib/trace-hood";
import { exchangesFor } from "@/server/call-capture";
import { getCall } from "@/server/hood";
import { priceOf } from "@/server/llm";

export const metadata: Metadata = { title: "Model call" };

/** Admin-only: one model call in full. */
export default function CallPage({ params }: PageProps<"/under-the-hood/calls/[id]">) {
  return (
    <Suspense fallback={<p className="text-muted">Loading the call…</p>}>
      <Call params={params} />
    </Suspense>
  );
}

async function Call({ params }: Pick<PageProps<"/under-the-hood/calls/[id]">, "params">) {
  await connection();
  const { persona } = await requireActor();
  if (persona.role !== "admin") return <AdminOnly icon={Route} title="Model call" />;
  const { id } = await params;
  if (!/^\d{1,9}$/.test(id)) notFound();
  const db = await getDb();
  const c = await getCall(db, Number(id));
  if (!c) notFound();
  const text = (await exchangesFor(db, [c.id])).get(c.id);
  const price = priceOf(c.model);
  return (
    <div className="space-y-6">
      <Link href={c.requestId ? `/requests/${c.requestId}/trace#call-${c.id}` : "/under-the-hood"} className="inline-flex items-center gap-1 text-sm text-muted hover:text-foreground">
        <ChevronLeft aria-hidden className="size-4" /> {c.requestId ? "Back to the request's steps" : "Back to Follow a request"}
      </Link>
      <PageHeader icon={Route} section="Under the hood" title={agentTitle(c.agent)}>
        {when(c.at)} · {c.model} · {(c.ms / 1000).toFixed(1)} s · {money(c.costUsd)} · ended with {c.outcome}
      </PageHeader>

      {text ? (
        <>
          <p className="text-sm text-muted">
            Settings: up to {text.settings.maxTokens.toLocaleString("en-US")} output tokens, {text.settings.effort ?? "default"} effort
            {text.settings.structured ? ", reply must match a fixed structure" : ""}.{" "}
            {text.hidden ? `${text.hidden} secret${text.hidden === 1 ? "" : "s"} or personal detail${text.hidden === 1 ? " was" : "s were"} hidden in this copy.` : "Nothing matched the secret or personal data patterns."}
          </p>
          <Section id="system" title="1. Instructions sent" note={text.settings.systemCached ? "The same on every call by this agent, and marked for the prompt cache." : undefined}>
            <TextBox label="Instructions sent to the model" text={text.system} total={text.chars.system} tall />
          </Section>
          <Section id="input" title="2. Message sent" note="What was different about this call: the request, the knowledge found and any earlier work.">
            <TextBox label="Message sent to the model" text={text.input} total={text.chars.input} tall />
          </Section>
          <Section id="output" title="3. What came back">
            <TextBox label="The model's reply" text={pretty(text.output)} total={text.chars.output > text.output.length ? text.chars.output : undefined} tall />
          </Section>
          {text.retrieval ? (
            <Section id="search" title="Knowledge search">
              <SearchDetail t={text.retrieval} />
            </Section>
          ) : null}
        </>
      ) : (
        <p className="card text-sm text-muted">{noTextReason(c.agent, getEnv().savePrompts)}</p>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Section id="cache" title="Cache">
          <CacheDetail c={c} price={price} />
        </Section>
        <Section id="cost" title="Cost">
          <CostDetail c={c} price={price} />
        </Section>
      </div>
      <Section id="built" title="How this agent is built">
        <div className="text-sm">
          <HoodDetail h={agentHood(c.agent)} />
        </div>
      </Section>
    </div>
  );
}

function Section({ id, title, note, children }: { id: string; title: string; note?: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={`${id}-h`} className="card min-w-0 space-y-2">
      <h2 id={`${id}-h`} className="font-semibold">
        {title}
      </h2>
      {note ? <p className="text-sm text-muted">{note}</p> : null}
      {children}
    </section>
  );
}

/** Structured replies are one long JSON line: indent them to read. Anything else is shown as it came. */
function pretty(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}
