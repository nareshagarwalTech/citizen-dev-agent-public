import { buildChunks, embed, reciprocalRankFusion, rerank, visibleAudiences } from "@cda/kb";
import { inArray, sql } from "drizzle-orm";
import { readKbFiles } from "./app-repo";
import type { Db } from "@/db/client";
import { kbChunks } from "@/db/schema";

export type KbHit = {
  id: string;
  docId: string;
  docTitle: string;
  heading: string;
  path: string;
  audience: "internal" | "customer" | "both";
  content: string;
  score: number;
};

/** Re-reads kb/ (local checkout, or GitHub when deployed) and replaces the index. Returns counts for the audit log. */
export async function reindexKb(db: Db, voyageKey?: string) {
  const chunks = buildChunks(await readKbFiles());
  const vectors = await embed(
    chunks.map((c) => c.content),
    "document",
    voyageKey,
  );
  await db.delete(kbChunks);
  if (chunks.length > 0) {
    await db.insert(kbChunks).values(chunks.map((c, i) => ({ ...c, embedding: vectors?.[i] ?? null })));
  }
  return { chunks: chunks.length, docs: new Set(chunks.map((c) => c.docId)).size, embedded: Boolean(vectors) };
}

/** One stage's view of a chunk: its rank (1-based) and score in that ranking. */
export type StageRank = { rank: number; score: number };

export type ExplainedHit = KbHit & { keyword?: StageRank; vector?: StageRank; fused: StageRank; rerank?: StageRank };

export type SearchExplanation = {
  query: string;
  reader: "customer" | "internal";
  /** What ran: keyword always; vector and rerank only with embeddings / a Voyage key. */
  stages: { keyword: boolean; vector: boolean; rerank: boolean };
  keyword: Array<{ id: string; score: number }>;
  vector: Array<{ id: string; score: number }>;
  fused: ExplainedHit[];
  /** The final order: reranked when a reranker ran, otherwise the fused order. */
  final: ExplainedHit[];
};

/**
 * Hybrid search with every stage visible: Postgres full-text (keyword) and embedding similarity (vector) are fused
 * with reciprocal-rank fusion, then the top candidates are optionally re-scored by a cross-encoder reranker.
 * `reader: "customer"` only ever searches customer-facing docs (access control happens before ranking).
 */
export async function explainSearch(
  db: Db,
  query: string,
  options: { reader: "customer" | "internal"; limit?: number; voyageKey?: string; rerank?: boolean },
): Promise<SearchExplanation> {
  const limit = options.limit ?? 6;
  const audiences = visibleAudiences(options.reader);
  const q = query.trim().slice(0, 500);
  const empty: SearchExplanation = { query: q, reader: options.reader, stages: { keyword: true, vector: false, rerank: false }, keyword: [], vector: [], fused: [], final: [] };
  if (!q) return empty;

  // Keyword: OR the words so partial matches still rank (websearch syntax would AND them).
  const terms = q
    .toLowerCase()
    .match(/[a-z0-9]{3,}/g)
    ?.filter((t) => !STOP.has(t));
  const tsquery = terms?.length ? [...new Set(terms)].join(" | ") : null;
  const rankExpr = tsquery ? sql<number>`ts_rank_cd(to_tsvector('english', ${kbChunks.content}), to_tsquery('english', ${tsquery}))` : null;
  const keyword =
    tsquery && rankExpr
      ? await db
          .select({ id: kbChunks.id, score: rankExpr })
          .from(kbChunks)
          .where(sql`${kbChunks.audience} in ${audiences} and to_tsvector('english', ${kbChunks.content}) @@ to_tsquery('english', ${tsquery})`)
          .orderBy(sql`2 desc`)
          .limit(20)
      : [];

  let vector: Array<{ id: string; score: number }> = [];
  const [queryVector] = (await embed([q], "query", options.voyageKey).catch(() => null)) ?? [];
  if (queryVector) {
    const candidates = await db
      .select({ id: kbChunks.id, embedding: kbChunks.embedding })
      .from(kbChunks)
      .where(inArray(kbChunks.audience, audiences));
    vector = candidates
      .filter((c) => c.embedding)
      .map((c) => ({ id: c.id, score: cosine(queryVector, c.embedding!) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 20);
  }

  const fusedRefs = reciprocalRankFusion([keyword.map((k) => k.id), vector.map((v) => v.id)]).slice(0, Math.max(limit, 10));
  if (fusedRefs.length === 0) return { ...empty, stages: { keyword: true, vector: vector.length > 0, rerank: false }, keyword, vector };

  const rows = await db.select().from(kbChunks).where(inArray(kbChunks.id, fusedRefs.map((f) => f.id)));
  const byId = new Map(rows.map((r) => [r.id, r]));
  const stage = (list: Array<{ id: string; score: number }>, id: string): StageRank | undefined => {
    const i = list.findIndex((x) => x.id === id);
    return i < 0 ? undefined : { rank: i + 1, score: list[i].score };
  };
  const fused: ExplainedHit[] = fusedRefs.flatMap((f, i) => {
    const r = byId.get(f.id);
    return r
      ? [{ id: r.id, docId: r.docId, docTitle: r.docTitle, heading: r.heading, path: r.path, audience: r.audience, content: r.content, score: f.score, keyword: stage(keyword, r.id), vector: stage(vector, r.id), fused: { rank: i + 1, score: f.score } }]
      : [];
  });

  let final = fused;
  let reranked = false;
  if (options.rerank !== false && options.voyageKey) {
    const order = await rerank(q, fused.map((h) => h.content), options.voyageKey).catch(() => null);
    if (order) {
      reranked = true;
      final = order.map((o, i) => ({ ...fused[o.index], rerank: { rank: i + 1, score: o.score }, score: o.score }));
    }
  }
  return {
    query: q,
    reader: options.reader,
    stages: { keyword: true, vector: vector.length > 0, rerank: reranked },
    keyword,
    vector,
    fused: fused.slice(0, limit),
    final: final.slice(0, limit),
  };
}

/** Compact, storable record of a search, shown as "Why these sources?" on a request. */
export type RetrievalTrace = {
  query: string;
  stages: SearchExplanation["stages"];
  hits: Array<{
    id: string;
    docTitle: string;
    heading: string;
    /** Position (1-based) in each ranking. */
    keyword?: number;
    vector?: number;
    fused: number;
    rerank?: number;
    /** The score that decided the final order. */
    score: number;
    /** The raw score in each ranking. Missing on searches saved before scores were kept. */
    scores?: { keyword?: number; vector?: number; fused: number; rerank?: number };
  }>;
};

export function toTrace(e: SearchExplanation): RetrievalTrace {
  return {
    query: e.query,
    stages: e.stages,
    hits: e.final.map((h) => ({
      id: h.id,
      docTitle: h.docTitle,
      heading: h.heading,
      keyword: h.keyword?.rank,
      vector: h.vector?.rank,
      fused: h.fused.rank,
      rerank: h.rerank?.rank,
      score: h.score,
      scores: { keyword: h.keyword?.score, vector: h.vector?.score, fused: h.fused.score, rerank: h.rerank?.score },
    })),
  };
}

/** The hits the agents use: hybrid (and reranked, when available) results. */
export async function searchKb(
  db: Db,
  query: string,
  options: { reader: "customer" | "internal"; limit?: number; voyageKey?: string; rerank?: boolean },
): Promise<KbHit[]> {
  return (await explainSearch(db, query, options)).final;
}

/** A fresh deployment has an empty index: build it on first use. */
export async function ensureKbIndexed(db: Db, voyageKey?: string): Promise<void> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(kbChunks);
  if (row.n === 0) await reindexKb(db, voyageKey);
}

export async function kbDocIds(db: Db): Promise<Set<string>> {
  const rows = await db.selectDistinct({ docId: kbChunks.docId }).from(kbChunks);
  return new Set(rows.map((r) => r.docId));
}

function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / (Math.sqrt(na) * Math.sqrt(nb) || 1);
}

const STOP = new Set([
  "the", "and", "for", "you", "are", "can", "how", "what", "when", "with", "this", "that", "from", "have", "has",
  "our", "your", "who", "why", "will", "would", "should", "could", "does", "want", "into", "about", "they", "them",
]);
