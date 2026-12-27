import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPgliteDb, type Db } from "@/db/client";
import { requests, runs } from "@/db/schema";
import { runIdFromLog } from "./github";
import { refreshActionsRun, reportBelongsTo } from "./runs";

vi.mock("@/lib/env", async (original) => {
  const env = { ...(await original<typeof import("@/lib/env")>()).getEnv(), AGENT_GH_TOKEN: "test", GITHUB_REPO: "o/r", TRACKER: "local" };
  return { getEnv: () => env };
});

type Workflow = { id: number; offset: number; key: string; runId: string; status?: string; title?: string; conclusion?: string; log?: string | null };

const START = Date.now() - 20 * 60_000;
let workflows: Workflow[] = [];
let nextId = 1000;
let db: Db;

/** GitHub, as the console sees it: workflow runs, their job (same id), its annotations and its log. */
function github(url: string): Response {
  const json = (body: unknown) => new Response(JSON.stringify(body));
  const id = Number(url.match(/\/(?:runs|jobs|check-runs)\/(\d+)/)?.[1]);
  const w = workflows.find((x) => x.id === id);
  if (url.includes("/actions/runs?event="))
    return json({
      workflow_runs: workflows
        .toSorted((a, b) => b.offset - a.offset)
        .map((x) => {
          const at = new Date(START + x.offset).toISOString();
          const status = x.status ?? "completed";
          return { id: x.id, status, conclusion: status === "completed" ? (x.conclusion ?? "success") : null, html_url: `https://ci/${x.id}`, created_at: at, updated_at: x.log === null ? new Date().toISOString() : at, display_title: x.title ?? "agent-run" };
        }),
    });
  if (url.endsWith("/logs")) return w && w.log !== null ? new Response(w.log ?? `2026-12-27T03:00:00.0000000Z   RUN_ID: ${w.runId}\n`) : new Response("", { status: 404 });
  if (url.includes("/annotations")) return json([{ title: "Claude run metrics", message: JSON.stringify({ status: "pr_opened", costUsd: 1, turns: 3, prUrl: `https://github.com/o/r/pull/${id}`, branch: `agent/${w!.key}-thing` }) }]);
  if (url.includes("/jobs?")) return json({ jobs: [{ id }] });
  return json([]);
}

/** A build of its own story, started `offset` ms after START, and the workflow run GitHub made for it. */
async function build(key: string, offset: number, over: Partial<Workflow> = {}) {
  const runId = `${key}-${20261227000000 + nextId}`;
  const [request] = await db.insert(requests).values({ requester: "Priya Shah", text: "t", status: "building", storyKey: key }).returning();
  await db.insert(runs).values({
    id: runId,
    requestId: request.id,
    kind: "story",
    mode: "github",
    status: "queued",
    startedAt: new Date(START + offset),
    startedBy: "test",
    workItem: { key, type: "story", title: "Thing", description: "", acceptanceCriteria: [], riskTier: "low", kbRefs: [] },
  });
  const workflow: Workflow = { id: nextId++, offset: offset + 2_000, key, runId, ...over };
  workflows.push(workflow);
  return { runId, workflow, pr: `https://github.com/o/r/pull/${workflow.id}` };
}

const runOf = async (id: string) => (await db.select().from(runs).where(eq(runs.id, id)))[0];

beforeEach(async () => {
  workflows = [];
  db = await createPgliteDb("memory://");
  vi.stubGlobal("fetch", async (url: string) => github(String(url)));
});
afterEach(() => vi.unstubAllGlobals());

describe("matching a build to its GitHub Actions run", () => {
  it("gives two builds started 20 seconds apart their own pull requests", async () => {
    const a = await build("GH-1", 0);
    const b = await build("GH-2", 20_000);
    await refreshActionsRun(db, b.runId);
    await refreshActionsRun(db, a.runId);
    expect(await runOf(a.runId)).toMatchObject({ status: "pr_opened", prUrl: a.pr });
    expect(await runOf(b.runId)).toMatchObject({ status: "pr_opened", prUrl: b.pr });
    const [request] = await db.select().from(requests).where(eq(requests.storyKey, "GH-2"));
    expect(request).toMatchObject({ status: "code_review", prUrl: b.pr });
  });

  it("waits while its own run is still going and another one has finished", async () => {
    await build("GH-1", 0);
    const b = await build("GH-2", 20_000, { status: "in_progress" });
    await refreshActionsRun(db, b.runId);
    expect(await runOf(b.runId)).toMatchObject({ status: "queued", prUrl: null });
  });

  it("matches a running workflow by its title", async () => {
    await build("GH-1", 0, { status: "in_progress" });
    const b = await build("GH-2", 20_000, { status: "in_progress" });
    b.workflow.title = `GH-2 (${b.runId})`;
    await refreshActionsRun(db, b.runId);
    expect((await runOf(b.runId)).status).toBe("running");
  });

  it("waits for a log GitHub hasn't published yet instead of failing the build", async () => {
    await build("GH-1", 0);
    const b = await build("GH-2", 20_000, { log: null });
    await refreshActionsRun(db, b.runId);
    expect((await runOf(b.runId)).status).toBe("queued");
  });

  it("still follows a lone build whose run doesn't name it", async () => {
    const a = await build("GH-1", 0, { status: "in_progress" });
    await refreshActionsRun(db, a.runId);
    expect((await runOf(a.runId)).status).toBe("running");
  });

  it("records a lone build that failed during setup", async () => {
    const a = await build("GH-1", 0, { conclusion: "failure", log: "npm ci failed" });
    vi.stubGlobal("fetch", async (url: string) => (String(url).includes("/annotations") ? new Response("[]") : github(String(url))));
    await refreshActionsRun(db, a.runId);
    expect(await runOf(a.runId)).toMatchObject({ status: "failed", prUrl: null });
  });

  it("never takes a pull request from another story's branch", () => {
    const report = (branch: string | null) => ({ stopReason: null, metrics: { prUrl: "https://github.com/o/r/pull/9", branch } });
    expect(reportBelongsTo({ key: "GH-1" }, report("agent/GH-1-thing-r2"))).toBe(true);
    expect(reportBelongsTo({ key: "GH-1" }, report("agent/GH-12-thing"))).toBe(false);
    expect(reportBelongsTo({ key: "GH-1" }, report(null))).toBe(false);
    expect(reportBelongsTo({ key: "GH-5", branch: "agent/GH-1-thing" }, report("agent/GH-1-thing"))).toBe(true);
    expect(reportBelongsTo({ key: "GH-5", branch: "agent/GH-1-thing" }, report("agent/GH-2-thing"))).toBe(false);
  });

  it("reads the run id from the step's environment, not from other text", () => {
    expect(runIdFromLog("2026-12-27T03:00:00.1234567Z   RUN_ID: GH-12-20261227034912\r\n")).toBe("GH-12-20261227034912");
    expect(runIdFromLog("2026-12-27T03:00:00.1234567Z see GH-12-20261227034912")).toBeNull();
    expect(runIdFromLog("2026-12-27T03:00:00.1234567Z   RUN_ID: ")).toBeNull();
  });
});
