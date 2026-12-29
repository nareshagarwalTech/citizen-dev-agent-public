import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPgliteDb, type Db } from "@/db/client";
import { auditLog, llmCalls, requestEvents, requests, runs, type RequestRow } from "@/db/schema";
import { PERSONAS, personaForRole } from "@/lib/personas";
import { REQUEST_STATUSES } from "@/lib/workflow";
import { boardSummaryTool, findRequestsTool, getRequestTool } from "./ask-tools";
import { dailyBudget } from "./daily-budget";
import { deleteRequest, getRequest, listDeleted, listRequests, restoreRequest } from "./requests";
import { startRun, storyWorkItem } from "./runs";
import { getTracker } from "./tracker";
import { syncFromTracker } from "./tracker-sync";

vi.mock("./tracker", async (original) => ({ ...(await original<typeof import("./tracker")>()), getTracker: vi.fn() }));

const tracker = {
  kind: "github",
  comment: vi.fn(async () => undefined),
  markStarted: vi.fn(async () => undefined),
  setStatus: vi.fn(async () => undefined),
  findReadyStories: vi.fn(async (): Promise<unknown[]> => []),
  findNewBugs: vi.fn(async (): Promise<unknown[]> => []),
};
const priya = PERSONAS.find((p) => p.name === "Priya Shah")!;
const po = personaForRole("product_owner");
const story = { title: "Pricing", userStory: "u", background: "b", acceptanceCriteria: ["Prices show dates"], outOfScope: [], impactedModules: [], kbReferences: [], kbUpdatesNeeded: [], riskTier: "low" as const, riskReason: "r", testNotes: "" };

let db: Db;
beforeEach(async () => {
  vi.clearAllMocks();
  vi.mocked(getTracker).mockReturnValue(tracker as unknown as ReturnType<typeof getTracker>);
  db = await createPgliteDb("memory://");
}, 60_000);

async function add(over: Partial<typeof requests.$inferInsert> = {}): Promise<RequestRow> {
  const [row] = await db.insert(requests).values({ requester: priya.name, text: "Change the pricing", status: "qa", storyKey: "GH-10", prUrl: "https://github.com/acme/app/pull/8", prBranch: "agent/GH-10", story, ...over }).returning();
  return row;
}
const build = (row: RequestRow, over: Partial<typeof runs.$inferInsert> = {}) =>
  db.insert(runs).values({ id: "r1", requestId: row.id, kind: "story", mode: "github", workItem: storyWorkItem(row), startedBy: "Sam", status: "running", ...over });

describe("deleting a story", () => {
  it("works at every stage and restores to the same stage", async () => {
    for (const status of REQUEST_STATUSES) {
      const row = await add({ status });
      await deleteRequest(db, po, row.id, "duplicate");
      expect(await listRequests(db), status).toEqual([]);
      expect((await listDeleted(db)).map((r) => [r.id, r.deletedBy]), status).toEqual([[row.id, po.name]]);
      await restoreRequest(db, priya, row.id);
      expect((await listRequests(db)).map((r) => [r.id, r.status]), status).toEqual([[row.id, status]]);
      await db.delete(requestEvents);
      await db.delete(requests);
    }
  });

  it("records who and why, and tells the board without closing anything", async () => {
    const row = await add();
    await deleteRequest(db, po, row.id, "duplicate");
    const [event] = await db.select().from(requestEvents);
    expect(event).toMatchObject({ actor: po.name, action: "deleted", note: "duplicate" });
    expect((await db.select().from(auditLog))[0]).toMatchObject({ action: "request.deleted", target: row.id });
    expect(tracker.comment).toHaveBeenCalledExactlyOnceWith("GH-10", expect.stringContaining("Deleted in the console"));
    expect(tracker.setStatus).not.toHaveBeenCalled();
  });

  it("waits for a running build, but not for one that is stuck", async () => {
    const row = await add({ status: "building" });
    await build(row);
    await expect(deleteRequest(db, po, row.id)).rejects.toThrow(/building this story right now/);
    expect((await getRequest(db, row.id))!.deletedAt).toBeNull();
    await db.update(runs).set({ startedAt: sql`now() - interval '2 hours'` });
    await deleteRequest(db, po, row.id);
    expect((await getRequest(db, row.id))!.deletedAt).not.toBeNull();
  });

  it("keeps the money already spent in the daily limit", async () => {
    const row = await add();
    await build(row, { status: "pr_opened", costUsd: 4, finishedAt: new Date() });
    await db.insert(llmCalls).values({ agent: "story", requestId: row.id, model: "m", inputTokens: 1, outputTokens: 1, ms: 1, costUsd: 3 });
    await deleteRequest(db, po, row.id);
    expect((await dailyBudget(db)).spentUsd).toBe(7);
  });

  it("starts no build for a deleted story, from the console or the board", async () => {
    const row = await add({ status: "ready" });
    await deleteRequest(db, po, row.id);
    await expect(startRun(db, { request: row, workItem: storyWorkItem(row), actor: { name: "Sam", role: "product_owner" } })).rejects.toThrow(/was deleted/);

    const issue = { url: "u", title: "Pricing", description: "Change it", labels: ["risk:low"], linkedPrNumbers: [] };
    tracker.findReadyStories.mockResolvedValueOnce([{ ...issue, key: "GH-10", linkedKeys: [] }]);
    tracker.findNewBugs.mockResolvedValueOnce([{ ...issue, key: "GH-11", linkedKeys: ["GH-10"], linkedPrNumbers: [8] }]);
    const result = await syncFromTracker(db);
    expect(result.started).toEqual([]);
    expect(result.skipped).toEqual([expect.stringContaining("deleted in the console"), expect.stringContaining("GH-11: not linked")]);
    expect(await db.select().from(runs)).toEqual([]);
    expect(await db.select().from(requests)).toHaveLength(1);
  });

  it("hides it from Ask", async () => {
    const row = await add();
    await deleteRequest(db, po, row.id);
    expect((await findRequestsTool(db, { text: "pricing" })).sources).toEqual([]);
    expect((await getRequestTool(db, { key: "GH-10" })).content).toContain("No request");
    expect(JSON.parse((await boardSummaryTool(db)).content).total).toBe(0);
  });
});
