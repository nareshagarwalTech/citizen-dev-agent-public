import { describe, expect, it } from "vitest";
import { buildChunks, chunkDoc, parseKbFiles, reciprocalRankFusion, visibleAudiences } from "../src/index.js";

const doc = (id: string, audience: string, body: string, extra = "") => ({
  path: `kb/${id}.md`,
  text: `---\nid: ${id}\ntitle: ${id} title\naudience: ${audience}\nmodule: quotes\nstatus: current\nupdated: 2026-12-01\nrelated: []\n${extra}---\n\n# ${id} title\n\n${body}\n`,
});

describe("kb parsing and chunking", () => {
  it("chunks by H2 and keeps the heading path for citations", () => {
    const [d] = parseKbFiles([doc("domain.quotes", "internal", "Intro text.\n\n## Validity\n\nValid 14 days.\n\n## Pricing\n\nRound down.")]);
    const chunks = chunkDoc(d);
    expect(chunks.map((c) => c.heading)).toEqual(["", "Validity", "Pricing"]);
    expect(chunks[1].content).toBe("domain.quotes title › Validity\n\nValid 14 days.");
    expect(chunks[1].id).toBe("domain.quotes#1");
  });

  it("skips deprecated and invalid docs", () => {
    const files = [doc("a", "internal", "x", "").text.replace("status: current", "status: deprecated"), "no frontmatter"].map(
      (text, i) => ({ path: `kb/${i}.md`, text }),
    );
    expect(parseKbFiles(files)).toEqual([]);
  });

  it("splits very long sections on paragraph boundaries", () => {
    const long = Array.from({ length: 30 }, (_, i) => `Paragraph ${i} ${"word ".repeat(40)}`).join("\n\n");
    const chunks = buildChunks([doc("big", "both", `## Big\n\n${long}`)]);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((c) => c.content.length < 2_600)).toBe(true);
  });
});

describe("audience filter", () => {
  it("never shows internal docs to customers", () => {
    expect(visibleAudiences("customer")).toEqual(["customer", "both"]);
    expect(visibleAudiences("internal")).toContain("internal");
  });
});

describe("reciprocal rank fusion", () => {
  it("rewards ids ranked well by both lists", () => {
    const fused = reciprocalRankFusion([
      ["a", "b", "c"],
      ["b", "c", "a"],
    ]);
    expect(fused[0].id).toBe("b");
    expect(fused.map((f) => f.id)).toHaveLength(3);
  });
});

describe("the real knowledge base", () => {
  it("chunks the client's kb/ when it is checked out next to this repo", async () => {
    const { readKbDir } = await import("../src/index.js");
    const fs = await import("node:fs");
    const dir = new URL("../../../../abc-marketplace/kb", import.meta.url).pathname;
    if (!fs.existsSync(dir)) return;
    const chunks = buildChunks(readKbDir(dir));
    expect(chunks.length).toBeGreaterThan(40);
    expect(chunks.some((c) => c.audience === "customer")).toBe(true);
    expect(chunks.every((c) => c.path.startsWith("kb/"))).toBe(true);
  });
});

import { rankedDocs, recallAtK, reciprocalRank } from "../src/index.js";

describe("retrieval metrics", () => {
  it("dedupes chunks to documents in rank order", () => {
    expect(rankedDocs(["a#1", "b#0", "a#2", "c#0"])).toEqual(["a", "b", "c"]);
  });
  it("computes recall@k and reciprocal rank", () => {
    expect(recallAtK(["a", "b", "c"], ["b", "z"], 2)).toBe(0.5);
    expect(reciprocalRank(["a", "b", "c"], ["c"])).toBeCloseTo(1 / 3);
    expect(reciprocalRank(["a"], ["z"])).toBe(0);
  });
});

import { MemoryIndex } from "../src/memory-search.js";

describe("in-memory hybrid search (MCP server)", () => {
  const chunks = buildChunks([
    { path: "kb/a.md", text: "---\nid: domain.quotes\ntitle: Quotes\naudience: internal\nmodule: quotes\nupdated: 2026-12-01\n---\n\n## Validity\n\nA quote is valid for 14 days.\n" },
    { path: "kb/b.md", text: "---\nid: support.faq\ntitle: FAQ\naudience: customer\nmodule: quotes\nupdated: 2026-12-01\n---\n\n## How long is my quote valid?\n\n14 days from when you get it.\n" },
  ]);
  it("ranks by BM25 and respects the reader's audience", async () => {
    const index = new MemoryIndex(chunks);
    expect((await index.search("quote valid days", { reader: "internal" })).length).toBe(2);
    const customer = await index.search("quote valid days", { reader: "customer" });
    expect(customer.map((h) => h.docId)).toEqual(["support.faq"]);
  });
});
