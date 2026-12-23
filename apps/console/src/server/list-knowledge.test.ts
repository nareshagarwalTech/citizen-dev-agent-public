import { beforeAll, describe, expect, it } from "vitest";
import { createPgliteDb, type Db } from "@/db/client";
import { kbChunks } from "@/db/schema";
import { listKnowledgeTool } from "./ask-tools";

let db: Db;
beforeAll(async () => {
  db = await createPgliteDb("memory://");
  const row = (id: string, docId: string, docTitle: string, heading: string) => ({ id, docId, docTitle, heading, audience: "internal" as const, module: "domain", path: `kb/domain/${docId}.md`, content: "x" });
  await db.insert(kbChunks).values([row("q#0", "trade-in-quotes", "Trade-in quotes", "Pricing"), row("q#1", "trade-in-quotes", "Trade-in quotes", "Rounding"), row("g#0", "glossary", "Glossary", "Terms")]);
}, 60_000);

describe("list_knowledge: Ask can list everything it answers from", () => {
  it("lists each product document once with its section count, and every technical section", async () => {
    const out = JSON.parse((await listKnowledgeTool(db, {})).content);
    expect(out.product_knowledge_base.documents).toBe(2);
    expect(out.product_knowledge_base.list.find((d: { id: string }) => d.id === "trade-in-quotes")).toMatchObject({ sections: 2, path: "abc-marketplace/kb/domain/trade-in-quotes.md" });
    expect(out.technical_reference.sections.map((s: { id: string }) => s.id)).toEqual(expect.arrayContaining(["ask-sources", "gaps", "call:build"]));
    expect(out.technical_reference.code_index.files).toBeGreaterThan(100);
  });

  it("lists one store when asked", async () => {
    expect(Object.keys(JSON.parse((await listKnowledgeTool(db, { store: "product" })).content))).toEqual(["product_knowledge_base"]);
    expect(Object.keys(JSON.parse((await listKnowledgeTool(db, { store: "technical" })).content))).toEqual(["technical_reference"]);
  });
});
