import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createPgliteDb, type Db } from "@/db/client";
import { llmCalls, llmCallTexts } from "@/db/schema";
import { MAX_PART_CHARS, exchangeRow, exchangesFor, type CallExchange } from "./call-capture";
import { agentActivity } from "./hood";
import { recordCall } from "./llm";

const env = vi.hoisted(() => ({ savePrompts: true }));
vi.mock("@/lib/env", () => ({ getEnv: () => env }));

// Built at run time so no secret-shaped string sits in the repository.
const KEY = `sk-ant-${"a1B2".repeat(8)}`;
const exchange = (input: string, output = '{"kind":"story"}'): CallExchange => ({
  params: { max_tokens: 100, output_config: { effort: "low" }, system: [{ type: "text", text: "Rules", cache_control: { type: "ephemeral" } }], messages: [{ role: "user", content: input }] },
  response: { content: [{ type: "text", text: output, citations: null }] },
});
const usage = { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 30 };

describe("exchangeRow", () => {
  it("masks secrets and personal data in every part, and counts them", () => {
    const pem = `-----BEGIN PRIVATE KEY-----\n${"QUJD".repeat(10)}\n-----END PRIVATE KEY-----`;
    const row = exchangeRow(1, {
      ...exchange(`Key ${KEY} for jo@example.com and ${pem} at postgres://app:hunter2pass@db/x`, `Reply to jo@example.com`),
      retrieval: { query: "mail jo@example.com", stages: { keyword: true, vector: false, rerank: false }, hits: [] },
    });
    const all = JSON.stringify(row);
    for (const secret of [KEY, "jo@example.com", "QUJDQUJD", "hunter2pass"]) expect(all).not.toContain(secret);
    expect(row.hidden).toBe(6);
    expect(row.settings).toMatchObject({ systemCached: true, effort: "low" });
  });

  it("masks before it cuts, so a cut can't leave part of a secret", () => {
    const row = exchangeRow(1, exchange(`${"x ".repeat(MAX_PART_CHARS / 2 - 5)}${KEY} tail`));
    expect(row.input.length).toBe(MAX_PART_CHARS);
    expect(row.input).not.toContain("sk-ant");
    expect(row.chars.input).toBeGreaterThan(MAX_PART_CHARS);
  });
});

describe("recordCall", () => {
  let db: Db;
  beforeAll(async () => {
    db = await createPgliteDb("memory://");
  });
  const lastId = async () => Math.max(...(await db.select({ id: llmCalls.id }).from(llmCalls)).map((r) => r.id));

  it("saves the text next to the call, and drops text past its keep date", async () => {
    await recordCall(db, "story", "claude-sonnet-5-5", usage, Date.now(), "end_turn", exchange("first"));
    const old = await lastId();
    await db.update(llmCallTexts).set({ at: new Date(Date.now() - 31 * 86_400_000) }).where(eq(llmCallTexts.callId, old));
    await recordCall(db, "story", "claude-sonnet-5-5", usage, Date.now(), "end_turn", exchange("second"));
    const id = await lastId();
    const texts = await exchangesFor(db, [old, id]);
    expect(texts.has(old)).toBe(false);
    expect(texts.get(id)?.input).toBe("second");
    expect(await db.select().from(llmCalls)).toHaveLength(2);
  });

  it("keeps only the numbers when saving is off or no text was passed", async () => {
    env.savePrompts = false;
    await recordCall(db, "story", "claude-sonnet-5-5", usage, Date.now(), "end_turn", exchange("private"));
    env.savePrompts = true;
    const off = await lastId();
    await recordCall(db, "advice:qa", "claude-haiku-5-5", usage, Date.now());
    expect((await exchangesFor(db, [off, await lastId()])).size).toBe(0);
  });

  it("sums each agent's activity, with stage advice counted as one agent", async () => {
    const agents = await agentActivity(db);
    expect(agents.find((a) => a.key === "story")).toMatchObject({ calls: 3, cacheShare: 0.75 });
    expect(agents.find((a) => a.key === "advice")).toMatchObject({ calls: 1, latest: { callId: await lastId() } });
    expect(agents.find((a) => a.key === "plan")).toMatchObject({ calls: 0, latest: null });
  });
});
