import { readFileSync, readdirSync } from "node:fs";
import { sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPgliteDb, type Db } from "@/db/client";
import { askMessages, llmCalls, requests, runs } from "@/db/schema";
import { getEnv } from "@/lib/env";
import { personaForRole } from "@/lib/personas";
import { ask } from "./ask-agent";
import { assertDailyBudget, dailyBudget } from "./daily-budget";
import { reportBug } from "./requests";
import { startRun } from "./runs";
import { syncFromTracker } from "./tracker-sync";
import { getTracker } from "./tracker";

vi.mock("./tracker", async (original) => ({ ...(await original<typeof import("./tracker")>()), getTracker: vi.fn() }));
const tracker = { kind: "jira", createBug: vi.fn(), findReadyStories: vi.fn(async () => []), findNewBugs: vi.fn(async () => []) };

let db: Db;
beforeEach(async () => {
  vi.clearAllMocks();
  vi.mocked(getTracker).mockReturnValue(tracker as unknown as ReturnType<typeof getTracker>);
  getEnv().ANTHROPIC_API_KEY = "example-key-no-call-is-made";
  db = await createPgliteDb("memory://");
}, 60_000);

const LIMIT = getEnv().DAILY_BUDGET_USD;
const spend = (costUsd: number, at?: ReturnType<typeof sql>) => db.insert(llmCalls).values({ agent: "story", model: "m", inputTokens: 1, outputTokens: 1, ms: 1, costUsd, outcome: "ok", ...(at ? { at: at as never } : {}) });
const workItem = { key: "ABC-1", type: "story" as const, title: "Pricing", description: "Change it", acceptanceCriteria: [], riskTier: "low" as const, kbRefs: [] };
const run = (id: string, over: Partial<typeof runs.$inferInsert> = {}) => db.insert(runs).values({ id, kind: "story", mode: "github", workItem, startedBy: "Sam", ...over } as typeof runs.$inferInsert);

describe("the daily spending limit", () => {
  it("is $25 unless the setting changes it", () => {
    expect(LIMIT).toBe(25);
  });

  it("adds up calls and builds from today only", async () => {
    await spend(3);
    await spend(100, sql`now() - interval '25 hours'`);
    await run("r1", { status: "pr_opened", costUsd: 4, finishedAt: new Date() });
    expect(await dailyBudget(db)).toEqual({ limitUsd: LIMIT, spentUsd: 7, reservedUsd: 0 });
    await expect(assertDailyBudget(db, "build")).resolves.toBeUndefined();
  });

  it("pauses every agent and every build at the limit", async () => {
    await spend(LIMIT);
    await expect(ask(db, "Sam", null, "What is on the board?")).rejects.toThrow(/paused until midnight/);
    expect(await db.select().from(askMessages)).toEqual([]);
    await expect(startRun(db, { request: null, workItem, actor: { type: "human", name: "Sam" } as never })).rejects.toThrow(/paused until midnight/);
    expect(await db.select().from(runs)).toEqual([]);

    // Every file that calls the model checks the limit just before it does.
    const callers = readdirSync("src/server").filter((f) => f.endsWith("-agent.ts")).map((f) => readFileSync(`src/server/${f}`, "utf8")).filter((t) => t.includes("new Anthropic("));
    expect(callers.length).toBe(7);
    for (const text of callers) expect(text).toMatch(/await assertDailyBudget\(db\);\s+const client = new Anthropic\(/);
  });

  it("counts running builds at their full budget before starting another", async () => {
    for (let i = 0; i < 5; i++) await run(`r${i}`, { status: "running" });
    await expect(assertDailyBudget(db, "build")).rejects.toThrow(/builds running now/);
    await expect(assertDailyBudget(db)).resolves.toBeUndefined();
  });

  it("doesn't let a stuck build hold the budget", async () => {
    for (let i = 0; i < 5; i++) await run(`r${i}`, { status: "running", startedAt: new Date(Date.now() - 2 * 3600_000) });
    await expect(assertDailyBudget(db, "build")).resolves.toBeUndefined();
  });

  it("files no bug and leaves the board alone while paused", async () => {
    await spend(LIMIT);
    const [row] = await db.insert(requests).values({ requester: "Priya Shah", text: "Change it", status: "qa", storyKey: "ABC-1", prUrl: "https://github.com/acme/app/pull/8", prBranch: "agent/ABC-1" }).returning();
    await expect(reportBug(db, personaForRole("qa"), row.id, { title: "Wrong total", details: "It is wrong" })).rejects.toThrow(/paused/);
    expect(tracker.createBug).not.toHaveBeenCalled();
    expect((await syncFromTracker(db)).skipped[0]).toMatch(/paused/);
    expect(tracker.findReadyStories).not.toHaveBeenCalled();
  });
});
