/**
 * Knowledge base: load the client's kb/ Markdown, split it into retrievable chunks, embed them (optional),
 * and fuse keyword + vector rankings. Storage-agnostic: the console stores chunks in Postgres.
 */
import fs from "node:fs";
import path from "node:path";
import matter from "gray-matter";
import { z } from "zod";

export const audienceSchema = z.enum(["internal", "customer", "both"]);
export type Audience = z.infer<typeof audienceSchema>;

const frontmatter = z.object({
  id: z.string(),
  title: z.string(),
  audience: audienceSchema,
  module: z.string(),
  status: z.enum(["current", "deprecated"]).default("current"),
  updated: z.union([z.string(), z.date()]).transform((v) => (v instanceof Date ? v.toISOString().slice(0, 10) : v)),
  related: z.array(z.string()).default([]),
});

export type KbDoc = z.infer<typeof frontmatter> & { path: string; body: string };

export type KbChunk = {
  /** Stable id: `<docId>#<n>` */
  id: string;
  docId: string;
  docTitle: string;
  heading: string;
  audience: Audience;
  module: string;
  path: string;
  /** Text used for search and given to the model: title + heading path + section text. */
  content: string;
};

export type KbFile = { path: string; text: string };

/** Reads every .md file under dir (recursively). Paths are relative to dir's parent, e.g. "kb/domain/x.md". */
export function readKbDir(dir: string): KbFile[] {
  const root = path.dirname(path.resolve(dir));
  const walk = (d: string): string[] =>
    fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
      const full = path.join(d, e.name);
      return e.isDirectory() ? walk(full) : e.name.endsWith(".md") ? [full] : [];
    });
  return walk(path.resolve(dir))
    .sort()
    .map((full) => ({ path: path.relative(root, full).split(path.sep).join("/"), text: fs.readFileSync(full, "utf8") }));
}

export function parseKbFiles(files: KbFile[]): KbDoc[] {
  return files.flatMap((file) => {
    const parsed = matter(file.text);
    const data = frontmatter.safeParse(parsed.data);
    if (!data.success || data.data.status === "deprecated") return [];
    return [{ ...data.data, path: file.path, body: parsed.content.trim() }];
  });
}

const MAX_CHUNK_CHARS = 2_400;

/** One chunk per H2 section (H1 intro is its own chunk). Long sections are split on paragraph boundaries. */
export function chunkDoc(doc: KbDoc): KbChunk[] {
  const sections: Array<{ heading: string; text: string }> = [];
  let heading = "";
  let buffer: string[] = [];
  const flush = () => {
    const text = buffer.join("\n").trim();
    if (text) sections.push({ heading, text });
    buffer = [];
  };
  for (const line of doc.body.split("\n")) {
    if (/^#\s/.test(line)) continue; // the H1 duplicates the title
    const h2 = line.match(/^##\s+(.*)/);
    if (h2) {
      flush();
      heading = h2[1].trim();
      continue;
    }
    buffer.push(line);
  }
  flush();

  const chunks: KbChunk[] = [];
  for (const section of sections) {
    for (const piece of splitLong(section.text)) {
      const headingPath = section.heading ? `${doc.title} › ${section.heading}` : doc.title;
      chunks.push({
        id: `${doc.id}#${chunks.length}`,
        docId: doc.id,
        docTitle: doc.title,
        heading: section.heading,
        audience: doc.audience,
        module: doc.module,
        path: doc.path,
        content: `${headingPath}\n\n${piece}`,
      });
    }
  }
  return chunks;
}

function splitLong(text: string): string[] {
  if (text.length <= MAX_CHUNK_CHARS) return [text];
  const out: string[] = [];
  let current = "";
  for (const para of text.split(/\n{2,}/)) {
    if (current && current.length + para.length + 2 > MAX_CHUNK_CHARS) {
      out.push(current);
      current = "";
    }
    current = current ? `${current}\n\n${para}` : para;
  }
  if (current) out.push(current);
  return out;
}

export function buildChunks(files: KbFile[]): KbChunk[] {
  return parseKbFiles(files).flatMap(chunkDoc);
}

/** Which audiences a reader may see. The customer chatbot never sees internal docs. */
export function visibleAudiences(reader: "customer" | "internal"): Audience[] {
  return reader === "customer" ? ["customer", "both"] : ["internal", "customer", "both"];
}

/** Reciprocal-rank fusion of several ranked id lists (keyword, vector). */
export function reciprocalRankFusion(rankings: string[][], k = 60): Array<{ id: string; score: number }> {
  const scores = new Map<string, number>();
  for (const ranking of rankings) {
    ranking.forEach((id, index) => scores.set(id, (scores.get(id) ?? 0) + 1 / (k + index + 1)));
  }
  return [...scores.entries()].map(([id, score]) => ({ id, score })).sort((a, b) => b.score - a.score);
}

// ---- Embeddings (optional: Voyage AI). Without a key, search is keyword-only. ----

export const EMBEDDING_MODEL = "voyage-3.5-lite";
export const EMBEDDING_DIMENSIONS = 1024;

export async function embed(
  texts: string[],
  inputType: "document" | "query",
  apiKey: string | undefined = process.env.VOYAGE_API_KEY,
): Promise<number[][] | null> {
  if (!apiKey || texts.length === 0) return null;
  const vectors: number[][] = [];
  for (let i = 0; i < texts.length; i += 64) {
    const response = await fetch("https://api.voyageai.com/v1/embeddings", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ input: texts.slice(i, i + 64), model: EMBEDDING_MODEL, input_type: inputType }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`Voyage embeddings failed: ${response.status} ${await response.text()}`);
    const body = (await response.json()) as { data: Array<{ embedding: number[]; index: number }> };
    vectors.push(...body.data.sort((a, b) => a.index - b.index).map((d) => d.embedding));
  }
  return vectors;
}

// ---- Reranking (optional: Voyage AI). A cross-encoder re-scores the top candidates against the query. ----

export const RERANK_MODEL = "rerank-2.5-lite";

/** Re-orders `documents` by relevance to `query`. Returns indexes into `documents` with scores, best first. */
export async function rerank(
  query: string,
  documents: string[],
  apiKey: string | undefined = process.env.VOYAGE_API_KEY,
  topK = documents.length,
): Promise<Array<{ index: number; score: number }> | null> {
  if (!apiKey || documents.length === 0) return null;
  const response = await fetch("https://api.voyageai.com/v1/rerank", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ query, documents, model: RERANK_MODEL, top_k: topK }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Voyage rerank failed: ${response.status} ${await response.text()}`);
  const body = (await response.json()) as { data: Array<{ index: number; relevance_score: number }> };
  return body.data.map((d) => ({ index: d.index, score: d.relevance_score }));
}

// ---- Retrieval metrics (for retrieval evals). Relevance is judged per document, not per chunk. ----

/** Document ids in ranked order, without repeats (several chunks of one doc count once, at its best rank). */
export function rankedDocs(chunkIds: string[]): string[] {
  return [...new Set(chunkIds.map((id) => id.split("#")[0]))];
}

/** Share of the relevant documents found in the top k. */
export function recallAtK(ranked: string[], relevant: string[], k: number): number {
  if (relevant.length === 0) return 1;
  const top = new Set(ranked.slice(0, k));
  return relevant.filter((r) => top.has(r)).length / relevant.length;
}

/** 1 / rank of the first relevant document (0 when none is found). */
export function reciprocalRank(ranked: string[], relevant: string[]): number {
  const i = ranked.findIndex((d) => relevant.includes(d));
  return i < 0 ? 0 : 1 / (i + 1);
}
