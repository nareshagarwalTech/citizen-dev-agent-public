import { BookOpen } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { sql } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { getDb } from "@/db/client";
import { kbChunks } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { explainSearch } from "@/server/kb-index";
import { HowItWorks } from "@/components/how-it-works";
import { when } from "@/components/status";
import { GUIDES } from "@/lib/screen-guides";
import { listGapGroups } from "@/server/chat-gaps";
import { ReindexButton } from "./reindex-button";
import { UnansweredQuestions } from "./unanswered-questions";

export const metadata: Metadata = { title: "Knowledge base" };

export default function KbPage({ searchParams }: PageProps<"/kb">) {
  return (
    <div className="space-y-6">
      <PageHeader icon={BookOpen} section="Under the hood" title="Knowledge base">
          ABC Co&apos;s <code>kb/</code> folder: the same knowledge grounds stories, guides the build agent and answers
          staff questions in Ask.
        </PageHeader>
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <KbSearch searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function KbSearch({ searchParams }: Pick<PageProps<"/kb">, "searchParams">) {
  await connection();
  await requireUser();
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q : "";
  const reader = sp.reader === "customer" ? "customer" : "internal";
  const db = await getDb();
  const [stats] = await db
    .select({
      chunks: sql<number>`count(*)::int`,
      docs: sql<number>`count(distinct ${kbChunks.docId})::int`,
      embedded: sql<number>`count(${kbChunks.embedding})::int`,
      indexedAt: sql<string | null>`max(${kbChunks.indexedAt})`,
    })
    .from(kbChunks);
  const gaps = await listGapGroups(db);
  const hits = q ? (await explainSearch(db, q, { reader, limit: 8, voyageKey: getEnv().VOYAGE_API_KEY })).final : [];
  const docs = await db
    .select({
      docId: kbChunks.docId,
      title: sql<string>`min(${kbChunks.docTitle})`,
      audience: sql<string>`min(${kbChunks.audience})`,
      module: sql<string>`min(${kbChunks.module})`,
      path: sql<string>`min(${kbChunks.path})`,
      sections: sql<number>`count(*)::int`,
      embedded: sql<number>`count(${kbChunks.embedding})::int`,
    })
    .from(kbChunks)
    .groupBy(kbChunks.docId)
    .orderBy(sql`min(${kbChunks.path})`);

  return (
    <>
      <UnansweredQuestions groups={gaps} />
      <HowItWorks
        guide={GUIDES.knowledge}
        live={[
          { label: "Documents", value: stats.docs },
          { label: "Sections", value: stats.chunks },
          { label: "With embeddings", value: `${stats.embedded} of ${stats.chunks}` },
          { label: "Customer-facing documents", value: docs.filter((d) => d.audience !== "internal").length },
          { label: "Last indexed", value: stats.indexedAt ? when(new Date(stats.indexedAt)) : "never" },
          { label: "Unanswered questions (open)", value: gaps.filter((g) => g.status === "open").length },
        ]}
      />
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted">
        <span>
          {stats.docs} documents · {stats.chunks} sections ·{" "}
          {stats.embedded ? "keyword + semantic search" : "keyword search (add VOYAGE_API_KEY for semantic)"}
          {stats.indexedAt ? ` · indexed ${when(new Date(stats.indexedAt))}` : ""} ·{" "}
          <Link href={`/kb/lab${q ? `?q=${encodeURIComponent(q)}&reader=${reader}` : ""}`} className="text-brand underline">
            Compare rankings in the Search lab
          </Link>
        </span>
        <ReindexButton />
      </div>
      <form method="get" className="flex flex-wrap gap-2" role="search">
        <label htmlFor="q" className="sr-only">
          Search the knowledge base
        </label>
        <input id="q" name="q" defaultValue={q} className="field max-w-md flex-1" placeholder="e.g. how long is a quote valid" />
        <label htmlFor="reader" className="sr-only">
          Search as
        </label>
        <select id="reader" name="reader" defaultValue={reader} className="field w-auto">
          <option value="internal">As staff (all docs)</option>
          <option value="customer">As a customer (customer docs only)</option>
        </select>
        <button type="submit" className="btn">
          Search
        </button>
      </form>
      {q && hits.length === 0 ? <p className="text-sm text-muted">Nothing found.</p> : null}
      <ul className="space-y-3">
        {hits.map((h) => (
          <li key={h.id} className="card space-y-1 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{h.docTitle}</span>
              {h.heading ? <span className="text-muted">› {h.heading}</span> : null}
              <span className="pill text-muted">{h.audience}</span>
              <span className="font-mono text-xs text-muted">{h.path}</span>
              <span className="ml-auto text-xs text-muted" title="Where this result came from">
                {[h.keyword ? `keyword #${h.keyword.rank}` : null, h.vector ? `vector #${h.vector.rank}` : null, `hybrid #${h.fused.rank}`]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </div>
            <p className="whitespace-pre-wrap text-muted">{h.content.split("\n\n").slice(1).join("\n\n").slice(0, 600)}</p>
          </li>
        ))}
      </ul>
      <details className="card text-sm" open={!q}>
        <summary className="cursor-pointer font-medium">All documents ({docs.length})</summary>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Indexed documents</caption>
            <thead className="border-b border-line text-muted">
              <tr>
                {["Document", "Audience", "Module", "Sections", "Embedded", "File"].map((h) => (
                  <th key={h} scope="col" className="px-2 py-1.5 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {docs.map((d) => (
                <tr key={d.docId} className="border-b border-line last:border-0">
                  <td className="px-2 py-1.5">
                    <span className="font-medium">{d.title}</span>
                    <span className="block font-mono text-[11px] text-muted">{d.docId}</span>
                  </td>
                  <td className="px-2 py-1.5">
                    <span className={`pill ${d.audience === "internal" ? "text-muted" : "border-ok/40 text-ok"}`}>{d.audience}</span>
                  </td>
                  <td className="px-2 py-1.5">{d.module}</td>
                  <td className="px-2 py-1.5 tabular-nums">{d.sections}</td>
                  <td className="px-2 py-1.5 tabular-nums">{d.embedded ? `${d.embedded}/${d.sections}` : "-"}</td>
                  <td className="px-2 py-1.5 font-mono text-[11px] text-muted">{d.path}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}
