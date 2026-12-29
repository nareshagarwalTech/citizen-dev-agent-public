import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { and, desc, eq, gt, gte, inArray, ne, sql } from "drizzle-orm";
import { workItemSchema, type RunEvent, type WorkItem } from "@cda/runner/schemas";
import type { Db } from "@/db/client";
import { requestEvents, requests, runEvents, runs, type RequestRow } from "@/db/schema";
import { getEnv } from "@/lib/env";
import { assertDailyBudget } from "./daily-budget";
import { audit } from "./audit";
import { actionsReport, actionsRunState, type ActionsReport, agentBranch, runMetaFromPr } from "./github";
import { actorText, CLAUDE, setStage, type Actor } from "./request-events";
import { getTracker } from "./tracker";
import { UserError } from "./user-error";
import { parseBuildQuestions, questionsNote } from "@/lib/build-questions";

export const ACTIVE_RUN_STATUSES = ["queued", "running"];

/** A build job ends within 45 minutes, so an older "running" one is stuck and doesn't count. */
export const buildInProgress = and(inArray(runs.status, ACTIVE_RUN_STATUSES), gte(runs.startedAt, sql`now() - interval '1 hour'`));

export function newRunId(key: string): string {
  return `${key}-${new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14)}`;
}

/** Story → the work item the build agent receives (with the tech lead's approved plan when there is one). */
/** The product owner's approval note, kept with the answers so every build path hands it to Claude. */
export const PO_NOTE = "Product owner's note on approving the story";

/** The product owner's approval note: it settles open points in the story, so the build follows it. */
function poNote(request: RequestRow): string {
  const note = request.answers?.find((a) => a.question === PO_NOTE)?.answer;
  return note ? `The product owner approved the story with this note, which settles the points it covers: ${note}` : "";
}

export function storyWorkItem(request: RequestRow, approvedPlan?: string, answers?: string): WorkItem {
  const story = request.story;
  if (!story || !request.storyKey) throw new Error("This request has no approved story yet.");
  return workItemSchema.parse({
    key: request.storyKey,
    type: "story",
    title: story.title,
    description: [
      story.userStory,
      `Background: ${story.background}`,
      story.outOfScope.length ? `Out of scope:\n${story.outOfScope.map((s) => `- ${s}`).join("\n")}` : "",
      story.kbUpdatesNeeded.length ? `KB updates needed: ${story.kbUpdatesNeeded.join(", ")}` : "",
      story.testNotes ? `Test notes: ${story.testNotes}` : "",
      poNote(request),
      approvedPlan ?? "",
      answers ?? "",
      request.mockup
        ? `The requester approved a preview of the screen (illustrative, the acceptance criteria decide): ${request.mockup.notes.join("; ")}`
        : "",
    ]
      .filter(Boolean)
      .join("\n\n"),
    acceptanceCriteria: story.acceptanceCriteria,
    riskTier: story.riskTier,
    kbRefs: story.kbReferences,
    planApprovedBy: request.planApprovedBy ?? undefined,
  });
}

/** Starts a build run: locally (spawned runner, live trace) or in GitHub Actions (repository_dispatch). */
export async function startRun(
  db: Db,
  input: { request: RequestRow | null; workItem: WorkItem; actor: Actor },
): Promise<string> {
  const env = getEnv();
  await assertDailyBudget(db, "build");
  if (input.request) {
    // Read again: it may have been deleted while Claude was drafting or checking it.
    const [now] = await db.select({ deletedAt: requests.deletedAt }).from(requests).where(eq(requests.id, input.request.id));
    if (now?.deletedAt) throw new UserError("This story was deleted, so no build was started.");
  }
  const active = await db.select({ id: runs.id }).from(runs).where(inArray(runs.status, ACTIVE_RUN_STATUSES));
  if (env.RUN_MODE === "local" && active.length > 0) {
    throw new Error(`Run ${active[0].id} is still in progress. Local mode builds one story at a time.`);
  }

  const id = newRunId(input.workItem.key);
  await db.insert(runs).values({
    id,
    requestId: input.request?.id ?? null,
    kind: input.workItem.type,
    mode: env.RUN_MODE,
    workItem: input.workItem,
    startedBy: actorText(input.actor),
  });
  if (input.request) {
    const bug = input.workItem.type === "bug";
    await setStage(db, input.request, "building", CLAUDE, bug ? "fixing_bug" : "build_started", {
      note: bug ? `Fixing ${input.workItem.key}: ${input.workItem.title}` : undefined,
      comment: `Run ${id} (${env.RUN_MODE === "github" ? "GitHub Actions" : "local runner"}).`,
    });
  }
  await audit(db, actorText(input.actor), "run.start", id, { key: input.workItem.key, type: input.workItem.type, mode: env.RUN_MODE });

  if (env.RUN_MODE === "github") {
    try {
      await dispatchToGithub(id, input.workItem);
    } catch (error) {
      // Never leave a run "queued" (and its request "building") when the hand-off to Actions failed.
      const at = new Date().toISOString();
      await recordEvent(db, id, { type: "message", at, text: `Could not start the build in GitHub Actions: ${error instanceof Error ? error.message : String(error)}` });
      await recordEvent(db, id, { type: "run_finished", at, status: "failed", costUsd: 0, turns: 0 });
      throw error;
    }
  } else spawnLocalRunner(db, id, input.workItem);
  return id;
}

function spawnLocalRunner(db: Db, runId: string, workItem: WorkItem) {
  const env = getEnv();
  const runsDir = env.runsDir;
  fs.mkdirSync(runsDir, { recursive: true });
  const itemFile = path.join(runsDir, `${runId}.item.json`);
  fs.writeFileSync(itemFile, JSON.stringify(workItem, null, 2));
  const log = fs.openSync(path.join(runsDir, `${runId}.log`), "a");

  const child = spawn(
    "npx",
    ["tsx", "src/cli.ts", "--story", itemFile, "--repo", env.appRepoDir, "--run-id", runId, "--runs-dir", runsDir, "--budget", String(env.RUN_BUDGET_USD)],
    {
      cwd: env.runnerDir,
      stdio: ["ignore", log, log],
      env: {
        ...runnerEnv(),
        CDA_CONSOLE_URL: env.CONSOLE_PUBLIC_URL,
        CDA_CONSOLE_TOKEN: env.RUNNER_CALLBACK_TOKEN,
        ...(env.AGENT_GH_TOKEN ? { AGENT_GH_TOKEN: env.AGENT_GH_TOKEN } : {}),
      } as unknown as NodeJS.ProcessEnv,
    },
  );
  child.on("exit", async (code) => {
    // If the runner died before reporting a result, record the failure so nothing hangs in "running".
    const [run] = await db.select().from(runs).where(eq(runs.id, runId));
    if (run && ACTIVE_RUN_STATUSES.includes(run.status)) {
      const tail = fs.readFileSync(path.join(runsDir, `${runId}.log`), "utf8").split("\n").slice(-15).join("\n");
      await recordEvent(db, runId, { type: "message", at: new Date().toISOString(), text: `Runner exited (${code}).\n${tail}` });
      await recordEvent(db, runId, { type: "run_finished", at: new Date().toISOString(), status: "failed", costUsd: 0, turns: 0 });
    }
  });
}

/** The console runs under `next dev`/`next start`; the runner must not inherit NODE_ENV or Next.js internals. */
function runnerEnv(): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(process.env).filter(([k]) => k !== "NODE_ENV" && !k.startsWith("__NEXT") && !k.startsWith("NEXT_") && k !== "TURBOPACK"),
  );
}

async function dispatchToGithub(runId: string, workItem: WorkItem) {
  const env = getEnv();
  if (!env.AGENT_GH_TOKEN) throw new Error("AGENT_GH_TOKEN is required for RUN_MODE=github.");
  const response = await fetch(`https://api.github.com/repos/${env.GITHUB_REPO}/dispatches`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.AGENT_GH_TOKEN}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "citizen-dev-agent",
    },
    // client_payload allows at most 10 top-level keys, so the work item is nested.
    body: JSON.stringify({ event_type: "agent-run", client_payload: { key: workItem.key, run_id: runId, work_item: workItem } }),
  });
  if (!response.ok) throw new Error(`GitHub dispatch failed: ${response.status} ${await response.text()}`);
}

/** The latest reason Claude gave for stopping (its "escalated" phase detail), if any. */
export async function stopReason(db: Db, runId: string): Promise<string | null> {
  const rows = await db.select().from(runEvents).where(eq(runEvents.runId, runId)).orderBy(desc(runEvents.id));
  for (const r of rows) if (r.event.type === "phase" && r.event.phase === "escalated" && r.event.detail) return r.event.detail;
  return null;
}

/** Stores a runner event and moves the run/request (and Jira) along when the run starts or finishes. */
export async function recordEvent(db: Db, runId: string, event: RunEvent): Promise<void> {
  const [run] = await db.select().from(runs).where(eq(runs.id, runId));
  if (!run) throw new Error(`Unknown run ${runId}`);
  await db.insert(runEvents).values({ runId, event, at: new Date(event.at) });

  if (event.type === "run_started") {
    await db.update(runs).set({ status: "running" }).where(eq(runs.id, runId));
    return;
  }
  if (event.type !== "run_finished" || !ACTIVE_RUN_STATUSES.includes(run.status)) return;

  await db
    .update(runs)
    .set({
      status: event.status,
      finishedAt: new Date(event.at),
      costUsd: event.costUsd,
      turns: event.turns,
      prUrl: event.prUrl ?? null,
      // A local runner sends its timing with the event; a GitHub run's was stored from the workflow's annotation.
      ...(event.timing ? { metrics: { ...(run.metrics ?? {}), ...event.timing } } : {}),
    })
    .where(eq(runs.id, runId));

  const reason = event.status === "pr_opened" ? null : await stopReason(db, runId);
  const summary =
    event.status === "pr_opened"
      ? `Claude opened a pull request: ${event.prUrl}\n\nAll independent checks passed. Cost: $${event.costUsd.toFixed(2)}.`
      : event.prUrl
        ? `Claude could not get every check green and handed over a draft pull request: ${event.prUrl}`
        : `Claude stopped (${event.status.replace(/_/g, " ")}).${reason ? `\n\n${reason}` : " See the run in the console."}`;

  if (run.requestId) {
    const [request] = await db.select().from(requests).where(eq(requests.id, run.requestId));
    if (request) {
      const ok = event.status === "pr_opened";
      // A story build goes to code review; a fix on the existing PR goes back where it was asked for (QA, UAT's bugs
      // also go to QA; changes asked in code review go back to code review).
      const startedFrom = run.kind === "bug" ? await fixStartedFrom(db, request.id) : null;
      // A story build that stopped to ask goes to "Claude has questions" for the requester to answer, not to a person.
      const asked = !ok && run.kind === "story" && !event.prUrl && (event.status === "needs_clarification" || run.metrics?.agentStatus === "needs_clarification");
      const to = ok
        ? run.kind === "bug"
          ? startedFrom === "code_review"
            ? "code_review"
            : "qa"
          : "code_review"
        : asked
          ? "build_questions"
          : event.status === "failed"
            ? "failed"
            : "escalated";
      await setStage(db, request, to, CLAUDE, ok ? (run.kind === "bug" ? "bug_fixed" : "pr_opened") : asked ? "asked_build_questions" : `run_${event.status}`, {
        note: ok ? undefined : asked ? questionsNote(reason ?? "", parseBuildQuestions(reason).questions) : summary,
        set: { ...(event.prUrl ? { prUrl: event.prUrl } : {}), ...(event.branch ? { prBranch: event.branch } : {}) },
        comment: summary,
      });
    }
  }

  // The bug's own issue gets the outcome too (the story issue got it above).
  const tracker = getTracker();
  if (tracker.kind !== "local" && run.kind === "bug") await tracker.comment(run.workItem.key, summary).catch(() => undefined);
}

export async function listRunEvents(db: Db, runId: string, afterId = 0) {
  return db
    .select()
    .from(runEvents)
    .where(and(eq(runEvents.runId, runId), gt(runEvents.id, afterId)))
    .orderBy(runEvents.id);
}

export async function recentRuns(db: Db, limit = 30) {
  return db.select().from(runs).orderBy(desc(runs.startedAt)).limit(limit);
}

type RunRow = typeof runs.$inferSelect;

/** What identifies this build's workflow run in GitHub, and whether another build could be mistaken for it. */
async function buildIdentity(db: Db, run: RunRow): Promise<{ id: string; startedAt: Date; alone: boolean }> {
  const [other] = await db
    .select({ id: runs.id })
    .from(runs)
    .where(and(eq(runs.mode, "github"), ne(runs.id, run.id), gte(runs.startedAt, new Date(run.startedAt.getTime() - 2 * 60_000))))
    .limit(1);
  return { id: run.id, startedAt: run.startedAt, alone: !other };
}

/** A report that names a pull request on another story's branch is not this build's, whatever run it came from. */
export function reportBelongsTo(workItem: Pick<WorkItem, "key" | "branch">, report: ActionsReport): boolean {
  if (!report.metrics?.prUrl) return true;
  const branch = report.metrics.branch ?? "";
  return workItem.branch ? branch === workItem.branch : branch.startsWith(`agent/${workItem.key}-`);
}

async function ownReport(workItem: WorkItem, workflowRunId: number): Promise<ActionsReport | null> {
  const report = await actionsReport(workflowRunId).catch(() => null);
  return report && reportBelongsTo(workItem, report) ? report : null;
}

const lastActionsCheck = new Map<string, number>();

/**
 * GitHub Actions runs can't post events to a console on a laptop, so the console checks the workflow and the
 * branch's PR itself (at most every 15 s per run) and records the outcome. Cost and the full trace are in the
 * workflow run's summary and audit-trail artifact.
 */
export async function refreshActionsRun(db: Db, runId: string): Promise<void> {
  const now = Date.now();
  if (now - (lastActionsCheck.get(runId) ?? 0) < 15_000) return;
  lastActionsCheck.set(runId, now);

  const [run] = await db.select().from(runs).where(eq(runs.id, runId));
  if (!run || run.mode !== "github" || !ACTIVE_RUN_STATUSES.includes(run.status)) return;
  const branch = run.workItem.branch ?? agentBranch(run.workItem.key, run.workItem.title);
  const state = await actionsRunState(await buildIdentity(db, run), branch);
  const at = new Date().toISOString();

  // A dispatch GitHub accepted but never turned into a workflow run (or one from before the dispatch error fix).
  if (state.status === "unknown" && now - run.startedAt.getTime() > 5 * 60_000) {
    await recordEvent(db, runId, { type: "message", at, text: "No GitHub Actions run was found for this build." });
    await recordEvent(db, runId, { type: "run_finished", at, status: "failed", costUsd: 0, turns: 0 });
    return;
  }

  const seen = await listRunEvents(db, runId);
  if (state.htmlUrl && !seen.some((e) => e.event.type === "run_started")) {
    await recordEvent(db, runId, { type: "run_started", key: run.workItem.key, at, model: "GitHub Actions" });
    await recordEvent(db, runId, { type: "message", at, text: `Running in GitHub Actions: ${state.htmlUrl}` });
  }
  if (state.status !== "completed") return;

  // The workflow only succeeds when the agent opened (or, for a bug, updated) a PR with every check green.
  // An open PR alone proves nothing for a bug fix or a retry: an earlier run's PR may already be there. It counts as
  // this run's only if it changed after the run started.
  // The workflow's annotations carry the run's cost, turns, timing, checks and PR, and (without a ready PR) why Claude
  // stopped. The PR it reports wins: a retry may open a new branch when the old one can't be replaced.
  const report = state.id ? await ownReport(run.workItem, state.id) : null;
  const reported = report?.metrics?.prUrl ? { url: report.metrics.prUrl, draft: report.metrics.status !== "pr_opened" } : null;
  const prBranch = reported ? (report?.metrics?.branch ?? branch) : branch;
  const pr = reported ?? (state.pr && (!state.pr.updatedAt || Date.parse(state.pr.updatedAt) >= run.startedAt.getTime()) ? state.pr : null);
  const status =
    state.conclusion === "success"
      ? pr && !pr.draft
        ? "pr_opened"
        : "escalated"
      : pr?.draft
        ? "escalated"
        : "failed";
  await recordEvent(db, runId, {
    type: "message",
    at,
    text: `Workflow ${state.conclusion}. ${pr ? `Pull request: ${pr.url}` : state.pr ? `The pull request was not updated: ${state.pr.url}` : "No pull request."} Cost and checks are in the workflow summary.`,
  });
  if (report?.stopReason && status !== "pr_opened") await recordEvent(db, runId, { type: "phase", phase: "escalated", at, detail: report.stopReason });
  // The build's independent checks, so code review's guardrails line has them (the runner can't stream from Actions).
  if (!seen.some((e) => e.event.type === "gate")) {
    for (const g of report?.metrics?.gates ?? []) await recordEvent(db, runId, { type: "gate", at, name: g.name, passed: g.passed, detail: g.detail });
  }
  await db
    .update(runs)
    .set({ metrics: { ...(report?.metrics?.timing ?? {}), workflowMs: state.workflowMs ?? undefined, agentStatus: report?.metrics?.status ?? undefined } })
    .where(eq(runs.id, runId));
  const meta = report?.metrics?.costUsd !== undefined ? { costUsd: report.metrics.costUsd, turns: report.metrics.turns ?? 0 } : pr ? await runMetaFromPr(pr.url, run.kind).catch(() => null) : null;
  await recordEvent(db, runId, {
    type: "run_finished",
    at,
    status,
    costUsd: meta?.costUsd ?? 0,
    turns: meta?.turns ?? 0,
    prUrl: pr?.url,
    branch: pr ? prBranch : undefined,
  });
}

const repaired = new Set<string>();

/**
 * Once per build: a GitHub build that finished while the console couldn't read its report (no Checks: read on the
 * token) was recorded as $0 with no reason. Read the report again (the job log works without that permission) and fill
 * in the cost, turns, the runner's outcome and, on the request, why Claude stopped.
 */
export async function repairStoppedReport(db: Db, requestId: string): Promise<void> {
  const [run] = await db.select().from(runs).where(eq(runs.requestId, requestId)).orderBy(desc(runs.startedAt)).limit(1);
  if (!run || run.mode !== "github" || ACTIVE_RUN_STATUSES.includes(run.status) || run.status === "pr_opened") return;
  if (run.metrics?.agentStatus || repaired.has(run.id)) return moveAskedToQuestions(db, requestId, run);
  repaired.add(run.id);
  const state = await actionsRunState(await buildIdentity(db, run), run.workItem.branch ?? agentBranch(run.workItem.key, run.workItem.title));
  if (!state.id || state.status !== "completed") return;
  const report = await ownReport(run.workItem, state.id);
  if (!report?.metrics) return;
  await db
    .update(runs)
    .set({
      costUsd: report.metrics.costUsd ?? run.costUsd,
      turns: report.metrics.turns ?? run.turns,
      metrics: { ...(run.metrics ?? {}), ...(report.metrics.timing ?? {}), agentStatus: report.metrics.status ?? undefined },
    })
    .where(eq(runs.id, run.id));
  if (report.stopReason) {
    const generic = `Claude stopped (${run.status.replace(/_/g, " ")}). See the run in the console.`;
    const [event] = await db
      .select({ id: requestEvents.id })
      .from(requestEvents)
      .where(and(eq(requestEvents.requestId, requestId), eq(requestEvents.note, generic), gt(requestEvents.at, run.startedAt)))
      .orderBy(desc(requestEvents.id))
      .limit(1);
    if (event) {
      await db
        .update(requestEvents)
        .set({ note: `Claude stopped (${run.status.replace(/_/g, " ")}).\n\n${report.stopReason}` })
        .where(eq(requestEvents.id, event.id));
    }
  }
  const [fresh] = await db.select().from(runs).where(eq(runs.id, run.id));
  if (fresh) await moveAskedToQuestions(db, requestId, fresh);
}

/** A request handed to a person before "Claude has questions" existed, when its last build stopped to ask: move it there. */
async function moveAskedToQuestions(db: Db, requestId: string, run: typeof runs.$inferSelect): Promise<void> {
  if (run.kind !== "story" || run.metrics?.agentStatus !== "needs_clarification") return;
  const [request] = await db.select().from(requests).where(eq(requests.id, requestId));
  if (request?.status !== "escalated") return;
  const [stop] = await db
    .select({ note: requestEvents.note })
    .from(requestEvents)
    .where(and(eq(requestEvents.requestId, requestId), eq(requestEvents.toStatus, "escalated")))
    .orderBy(desc(requestEvents.id))
    .limit(1);
  const parsed = parseBuildQuestions(stop?.note);
  await setStage(db, request, "build_questions", CLAUDE, "asked_build_questions", { note: questionsNote(parsed.intro, parsed.questions) });
}

let backfilled = false;

/** Once per server process: fill in the real cost of earlier Actions builds that were recorded as $0. */
export async function backfillActionsCosts(db: Db): Promise<void> {
  if (backfilled) return;
  backfilled = true;
  const zero = await db
    .select()
    .from(runs)
    .where(and(eq(runs.mode, "github"), eq(runs.status, "pr_opened"), eq(runs.costUsd, 0)));
  for (const run of zero) {
    if (!run.prUrl) continue;
    const meta = await runMetaFromPr(run.prUrl, run.kind).catch(() => null);
    if (meta) await db.update(runs).set({ costUsd: meta.costUsd, turns: meta.turns }).where(eq(runs.id, run.id));
  }
}

/** The stage a fix run was asked from: the status the request left when the latest fix started. */
async function fixStartedFrom(db: Db, requestId: string): Promise<string | null> {
  const [e] = await db
    .select({ from: requestEvents.fromStatus })
    .from(requestEvents)
    .where(and(eq(requestEvents.requestId, requestId), eq(requestEvents.action, "fixing_bug")))
    .orderBy(desc(requestEvents.id))
    .limit(1);
  return e?.from ?? null;
}
