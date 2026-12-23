import { embed, reciprocalRankFusion, visibleAudiences, type KbChunk } from "./index.js";

/**
 * In-memory hybrid search over KB chunks, for tools without a database (the MCP server): BM25 keyword ranking,
 * optional embedding similarity (Voyage), fused with reciprocal-rank fusion. Same idea as the console's Postgres search.
 */
const tokenize = (s: string) => s.toLowerCase().match(/[a-z0-9_]{2,}/g) ?? [];

export class MemoryIndex {
  private readonly docs: string[][];
  private readonly df = new Map<string, number>();
  private readonly avgLen: number;
  private vectors: number[][] | null = null;

  constructor(readonly chunks: KbChunk[]) {
    this.docs = chunks.map((c) => tokenize(c.content));
    for (const d of this.docs) for (const t of new Set(d)) this.df.set(t, (this.df.get(t) ?? 0) + 1);
    this.avgLen = this.docs.reduce((s, d) => s + d.length, 0) / Math.max(1, this.docs.length);
  }

  /** Embeds every chunk once (needs a Voyage key); without it search is keyword-only. */
  async embedAll(apiKey: string | undefined): Promise<boolean> {
    this.vectors = await embed(this.chunks.map((c) => c.content), "document", apiKey);
    return this.vectors !== null;
  }

  bm25(query: string, k1 = 1.2, b = 0.75): Array<{ index: number; score: number }> {
    const terms = [...new Set(tokenize(query))];
    const n = this.docs.length;
    return this.docs
      .map((doc, index) => {
        let score = 0;
        for (const t of terms) {
          const tf = doc.filter((x) => x === t).length;
          if (!tf) continue;
          const idf = Math.log(1 + (n - (this.df.get(t) ?? 0) + 0.5) / ((this.df.get(t) ?? 0) + 0.5));
          score += (idf * tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * doc.length) / this.avgLen));
        }
        return { index, score };
      })
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score);
  }

  async search(query: string, options: { reader: "customer" | "internal"; limit?: number; apiKey?: string }) {
    const allowed = new Set(visibleAudiences(options.reader));
    const visible = (i: number) => allowed.has(this.chunks[i].audience);
    const keyword = this.bm25(query).filter((r) => visible(r.index)).slice(0, 20);
    let vector: Array<{ index: number; score: number }> = [];
    if (this.vectors) {
      const [q] = (await embed([query], "query", options.apiKey).catch(() => null)) ?? [];
      if (q) {
        vector = this.vectors
          .map((v, index) => ({ index, score: cosine(q, v) }))
          .filter((r) => visible(r.index))
          .sort((a, b) => b.score - a.score)
          .slice(0, 20);
      }
    }
    const fused = reciprocalRankFusion([keyword.map((k) => String(k.index)), vector.map((v) => String(v.index))]).slice(0, options.limit ?? 5);
    return fused.map((f) => {
      const c = this.chunks[Number(f.id)];
      return { id: c.id, docId: c.docId, title: c.docTitle, heading: c.heading, path: c.path, audience: c.audience, score: f.score, content: c.content };
    });
  }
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
