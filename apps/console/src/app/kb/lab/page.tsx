import { FlaskRound } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import type { Metadata } from "next";
import Link from "next/link";
import { inArray } from "drizzle-orm";
import { connection } from "next/server";
import { Suspense } from "react";
import { getDb } from "@/db/client";
import { kbChunks } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { explainSearch, type SearchExplanation } from "@/server/kb-index";
import { HowItWorks } from "@/components/how-it-works";
import { GUIDES } from "@/lib/screen-guides";

export const metadata: Metadata = { title: "Search lab" };

/** Queries where the methods disagree: paraphrases (vector wins), exact terms (keyword wins), mixed (fusion wins). */
const EXAMPLES = [
  "money back for a phone with a smashed display",
  "how long before my offer runs out",
  "can I get a voucher instead of cash",
  "bulk handsets for my repair shop",
  "QUOTE_VALIDITY_DAYS",
  "who is allowed to change base prices",
];

export default function SearchLabPage({ searchParams }: PageProps<"/kb/lab">) {
  return (
    <div className="space-y-6">
      <PageHeader icon={FlaskRound} section="Under the hood" title="Search lab">
          One query, four rankings: keyword (Postgres full-text), vector (Voyage embeddings, cosine similarity), hybrid
          (reciprocal-rank fusion of the two) and reranked (a cross-encoder re-scores the hybrid candidates). The agents
          use the last column. <Link href="/kb" className="underline">Back to the knowledge base</Link>
        </PageHeader>
      <Suspense fallback={<p className="text-muted">Searching…</p>}>
        <Lab searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Lab({ searchParams }: Pick<PageProps<"/kb/lab">, "searchParams">) {
  await connection();
  await requireUser();
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q : EXAMPLES[0];
  const reader = sp.reader === "customer" ? "customer" : "internal";
  const db = await getDb();
  const e = await explainSearch(db, q, { reader, limit: 8, voyageKey: getEnv().VOYAGE_API_KEY });
  const ids = [...new Set([...e.keyword.slice(0, 8), ...e.vector.slice(0, 8)].map((x) => x.id))];
  const labels = new Map(
    (ids.length ? await db.select({ id: kbChunks.id, docTitle: kbChunks.docTitle, heading: kbChunks.heading }).from(kbChunks).where(inArray(kbChunks.id, ids)) : []).map(
      (r) => [r.id, `${r.docTitle}${r.heading ? ` › ${r.heading}` : ""}`],
    ),
  );

  return (
    <>
      <HowItWorks
        guide={GUIDES.lab}
        live={[
          { label: "Keyword search", value: "on" },
          { label: "Vector search", value: e.stages.vector ? "on" : "off (no embeddings)" },
          { label: "Reranker", value: e.stages.rerank ? "on" : "off (needs VOYAGE_API_KEY)" },
          { label: "Searching as", value: reader === "customer" ? "a customer" : "staff" },
          { label: "Keyword matches", value: e.keyword.length },
        ]}
      />
      <form method="get" className="flex flex-wrap items-end gap-2" role="search">
        <div className="min-w-72 flex-1">
          <label htmlFor="q" className="label">
            Query
          </label>
          <input id="q" name="q" defaultValue={q} className="field" />
        </div>
        <div>
          <label htmlFor="reader" className="label">
            Search as
          </label>
          <select id="reader" name="reader" defaultValue={reader} className="field">
            <option value="internal">Staff (all docs)</option>
            <option value="customer">Customer (customer docs only)</option>
          </select>
        </div>
        <button type="submit" className="btn">
          Compare
        </button>
      </form>
      <p className="flex flex-wrap gap-2 text-xs">
        <span className="text-muted">Try:</span>
        {EXAMPLES.map((x) => (
          <Link key={x} href={`/kb/lab?q=${encodeURIComponent(x)}&reader=${reader}`} className="btn-quiet text-xs">
            {x}
          </Link>
        ))}
      </p>
      {!e.stages.vector ? (
        <p role="note" className="card border-warn/50 text-sm text-warn">
          Vector search and reranking are off: add <code>VOYAGE_API_KEY</code> and re-index the knowledge base.
        </p>
      ) : null}
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <Column title="1 · Keyword" note="ts_rank_cd" rows={e.keyword.slice(0, 8).map((k) => ({ id: k.id, label: labels.get(k.id) ?? k.id, score: k.score.toFixed(3) }))} />
        <Column title="2 · Vector" note="cosine similarity" rows={e.vector.slice(0, 8).map((v) => ({ id: v.id, label: labels.get(v.id) ?? v.id, score: v.score.toFixed(3) }))} />
        <Column
          title="3 · Hybrid (RRF)"
          note="Σ 1/(60 + rank)"
          rows={e.fused.map((h) => ({ id: h.id, label: `${h.docTitle}${h.heading ? ` › ${h.heading}` : ""}`, score: h.fused.score.toFixed(4), from: from(h) }))}
        />
        <Column
          title="4 · Reranked"
          note={e.stages.rerank ? "cross-encoder relevance" : "off"}
          rows={e.stages.rerank ? e.final.map((h) => ({ id: h.id, label: `${h.docTitle}${h.heading ? ` › ${h.heading}` : ""}`, score: (h.rerank?.score ?? 0).toFixed(3), from: `was #${h.fused.rank}` })) : []}
        />
      </div>
    </>
  );
}

function from(h: SearchExplanation["fused"][number]): string {
  return [h.keyword ? `kw #${h.keyword.rank}` : null, h.vector ? `vec #${h.vector.rank}` : null].filter(Boolean).join(" · ") || "-";
}

function Column({ title, note, rows }: { title: string; note: string; rows: Array<{ id: string; label: string; score: string; from?: string }> }) {
  return (
    <section className="card space-y-2 p-4" aria-label={title}>
      <h2 className="font-medium">
        {title} <span className="text-xs font-normal text-muted">({note})</span>
      </h2>
      {rows.length === 0 ? (
        <p className="text-xs text-muted">No results.</p>
      ) : (
        <ol className="space-y-1.5 text-xs">
          {rows.map((r, i) => (
            <li key={r.id} className="flex gap-2">
              <span className="w-4 shrink-0 tabular-nums text-muted">{i + 1}</span>
              <span className="min-w-0 flex-1">
                {r.label}
                {r.from ? <span className="block text-muted">{r.from}</span> : null}
              </span>
              <span className="tabular-nums text-muted">{r.score}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
