import fs from "node:fs";
import path from "node:path";
import { runAgentTurn, type AgentTurnResult } from "./agent.js";
import { createEventSink } from "./events.js";
import { exec, execOrThrow } from "./exec.js";
import { allPassed, changedFiles, runGates, type Gate } from "./gates.js";
import { closeSupersededPullRequest, commitAndPush, openOrUpdatePullRequest, repoFromRemote } from "./github.js";
import { RUN_LIMITS } from "./limits.js";
import { renderPrBody, renderPrTitle } from "./pr-body.js";
import { buildFixPrompt, buildTaskPrompt } from "./prompt.js";
import type { AgentReport, Phase, RunEvent, RunStatus, RunTiming, WorkItem } from "./schemas.js";

export type RunOptions = {
  repoDir: string;
  baseBranch: string;
  model: string;
  effort: "low" | "medium" | "high" | "xhigh" | "max";
  maxBudgetUsd: number;
  maxTurns: number;
  maxFilesChanged: number;
  maxFixAttempts: number;
  runE2e: boolean;
  push: boolean;
  runsDir: string;
  githubToken?: string;
  consoleUrl?: string;
  consoleToken?: string;
  runId?: string;
};

export type RunSummary = {
  runId: string;
  status: RunStatus;
  costUsd: number;
  turns: number;
  prUrl?: string;
  report: AgentReport | null;
  gates: Gate[];
  runDir: string;
  timing: RunTiming;
};

/**
 * The orchestrator. A fixed sequence in code - the agent decides how to build, never which gate comes next:
 * preflight → agent → independent gates (→ fix attempts) → commit → PR (draft + needs-human if anything failed).
 */
export async function runWorkItem(item: WorkItem, options: RunOptions): Promise<RunSummary> {
  const runId = options.runId ?? `${item.key}-${new Date().toISOString().replace(/[:.]/g, "-")}`;
  const runDir = path.resolve(options.runsDir, runId);
  fs.mkdirSync(runDir, { recursive: true });
  const auditLogPath = path.join(runDir, "audit.jsonl");
  const sink = createEventSink({
    file: path.join(runDir, "events.jsonl"),
    runId,
    consoleUrl: options.consoleUrl,
    consoleToken: options.consoleToken,
  });
  const emit = sink.emit;
  const now = () => new Date().toISOString();
  const phase = (p: Phase, detail?: string) => emit({ type: "phase", phase: p, at: now(), detail });

  let costUsd = 0;
  let turns = 0;
  let report: AgentReport | null = null;
  let gates: Gate[] = [];
  let attempts = 0;
  // Where the time goes: Claude working, the independent checks, and the whole run (setup, commit and PR included).
  const started = Date.now();
  const timing: RunTiming = { startedAt: new Date(started).toISOString(), agentMs: 0, gatesMs: 0, totalMs: 0, attempts: 0, model: options.model };
  const timed = async <T>(key: "agentMs" | "gatesMs", work: () => Promise<T>): Promise<T> => {
    const t = Date.now();
    try {
      return await work();
    } finally {
      timing[key] += Date.now() - t;
    }
  };

  const finish = async (status: RunStatus, prUrl?: string, branch?: string, error?: string): Promise<RunSummary> => {
    timing.totalMs = Date.now() - started;
    timing.attempts = attempts;
    emit({ type: "run_finished", at: now(), status, costUsd, turns, prUrl, branch, timing });
    fs.writeFileSync(path.join(runDir, "summary.json"), JSON.stringify({ runId, item, status, costUsd, turns, prUrl, branch, timing, report, gates, error }, null, 2));
    await sink.flush();
    return { runId, status, costUsd, turns, prUrl, report, gates, runDir, timing };
  };

  emit({ type: "run_started", key: item.key, at: now(), model: options.model });

  // Anything thrown (git, GitHub, the SDK) still ends as a recorded run: a reason, the cost so far and the timing.
  try {
    return await steps();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const reason = `Runner error: ${message.slice(0, 1500)}`;
    phase("escalated", reason);
    return finish("failed", undefined, undefined, reason);
  }

  async function steps(): Promise<RunSummary> {
    // Preflight: clean tree on the right branch, and governance before spending tokens.
    const status = await execOrThrow("git", ["status", "--porcelain"], options.repoDir);
    if (status) throw new Error(`Target repo has uncommitted changes; refusing to run:\n${status}`);
    if (item.branch) {
      await exec("git", ["fetch", "origin", item.branch], { cwd: options.repoDir });
      await execOrThrow("git", ["checkout", "-B", item.branch, `origin/${item.branch}`], options.repoDir);
    } else {
      await execOrThrow("git", ["checkout", options.baseBranch], options.repoDir);
    }
    const baseRef = await execOrThrow("git", ["rev-parse", "HEAD"], options.repoDir);
    // Pinned before the agent runs. A bug fix starts from the agent's own branch, so the rules come from the base branch.
    const policyRef = await execOrThrow("git", ["rev-parse", "--verify", `${options.baseBranch}^{commit}`], options.repoDir);

    if (item.riskTier === "high" && !item.planApprovedBy) {
      phase("escalated", "High-risk story needs a tech lead to approve the plan before the agent builds it.");
      return finish("blocked");
    }

    // Agent.
    phase("agent", `${item.type} ${item.key}`);
    const config = { repoDir: options.repoDir, model: options.model, effort: options.effort, maxBudgetUsd: options.maxBudgetUsd, maxTurns: options.maxTurns, auditLogPath, idleTimeoutMs: RUN_LIMITS.idleMinutes * 60_000, emit };
    let turn: AgentTurnResult = await timed("agentMs", () => runAgentTurn(buildTaskPrompt(item), config));
    ({ costUsd, turns, report } = accumulate(turn, costUsd, turns));

    if (turn.errorSubtype) emit({ type: "message", at: now(), text: `Agent stopped: ${turn.errorSubtype}. ${turn.rawResult}` });
    if (report?.outcome === "needs_clarification" || report?.outcome === "blocked") {
      // The questions ride in the blocker text too: the workflow reports that text, and the console lists them.
      if (report.questions.length) report = { ...report, blockerReason: withQuestions(report.blockerReason ?? report.summary, report.questions) };
      phase("escalated", report.blockerReason ?? report.summary);
      await resetWorkingTree(options.repoDir, baseRef);
      return finish(report.outcome === "blocked" ? "blocked" : "needs_clarification");
    }

    // Independent gates, with bounded fix attempts in the same agent session.
    attempts = 1;
    for (;;) {
      phase("gates", `attempt ${attempts}`);
      gates = await timed("gatesMs", () => runGates(item, { repoDir: options.repoDir, baseRef, policyRef, maxFilesChanged: options.maxFilesChanged, runE2e: options.runE2e }));
      for (const g of gates) emit({ type: "gate", at: now(), name: g.name, passed: g.passed, detail: g.detail });
      if (allPassed(gates) || attempts > options.maxFixAttempts || !turn.sessionId) break;
      if (costUsd >= options.maxBudgetUsd) {
        emit({ type: "message", at: now(), text: "Budget used up; handing over to a person." });
        break;
      }
      const failures = gates.filter((g) => !g.passed).map((g) => `### ${g.name}\n${g.detail}`).join("\n\n");
      // Structural gate failures (protected paths, deleted tests) are not something to "fix" by retrying.
      if (gates.some((g) => !g.passed && ["No protected paths", "Tests not weakened", "High-risk plan approved"].includes(g.name))) break;
      phase("fix_attempt", `${attempts} of ${options.maxFixAttempts}`);
      const sessionId = turn.sessionId ?? undefined;
      turn = await timed("agentMs", () => runAgentTurn(buildFixPrompt(failures), { ...config, maxBudgetUsd: Math.max(RUN_LIMITS.minFixBudgetUsd, options.maxBudgetUsd - costUsd) }, sessionId));
      ({ costUsd, turns, report } = accumulate(turn, costUsd, turns, report));
      attempts++;
    }

    const files = await changedFiles(options.repoDir, baseRef);
    const passed = allPassed(gates);
    const body = renderPrBody(item, report, gates, { costUsd, turns, model: options.model, files, attempts, agentMs: timing.agentMs, gatesMs: timing.gatesMs });
    fs.writeFileSync(path.join(runDir, "pr-body.md"), body);
    if (report) fs.writeFileSync(path.join(runDir, "report.json"), JSON.stringify(report, null, 2));

    if (files.length === 0) {
      phase("escalated", "No changes to propose.");
      return finish("escalated");
    }
    if (!options.push) {
      phase("commit", `dry run: changes left in the working tree; PR body at ${path.join(runDir, "pr-body.md")}`);
      return finish("dry_run");
    }
    if (!options.githubToken) throw new Error("GITHUB_TOKEN (or AGENT_GH_TOKEN) is required to open a pull request.");

    phase("commit");
    const planned = item.branch ?? `agent/${item.key}-${slugify(item.title)}`;
    // A story always builds from the base branch, so it replaces an earlier run's commit; a bug fix adds to the PR branch.
    const { branch } = await commitAndPush(options.repoDir, planned, `${renderPrTitle(item)}\n\nRun: ${runId}\nCost: $${costUsd.toFixed(2)}`, !item.branch);
    // Leave the checkout on the base branch, ready for the next run.
    await exec("git", ["checkout", options.baseBranch], { cwd: options.repoDir });

    phase("pull_request", passed ? "ready for review" : "draft, needs a person");
    const repo = await repoFromRemote(options.repoDir);
    const pr = await openOrUpdatePullRequest(repo, options.githubToken, {
      branch,
      base: options.baseBranch,
      title: renderPrTitle(item),
      body,
      draft: !passed,
      labels: ["agent", passed ? "ready-for-review" : "needs-human", `risk:${item.riskTier}`],
    }, item.type === "bug" && item.branch ? "comment" : "replace-body");
    if (branch !== planned) await closeSupersededPullRequest(repo, options.githubToken, planned, pr);
    return finish(passed ? "pr_opened" : "escalated", pr.url, branch);
  }
}

function accumulate(turn: AgentTurnResult, cost: number, turns: number, previous: AgentReport | null = null) {
  return { costUsd: cost + turn.costUsd, turns: turns + turn.turns, report: turn.report ?? previous };
}

async function resetWorkingTree(repoDir: string, baseRef: string) {
  await exec("git", ["reset", "--hard", baseRef], { cwd: repoDir });
  await exec("git", ["clean", "-fd"], { cwd: repoDir });
}

/**
 * Thinking effort when none is pinned: high-risk work (pricing, payouts, customer data, sign-in) keeps high effort;
 * everything else runs at medium, which is quicker and cheaper for display, copy and routine changes.
 */
export function effortFor(riskTier: "low" | "medium" | "high"): "medium" | "high" {
  return riskTier === "high" ? "high" : "medium";
}

export function slugify(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
}

export type { RunEvent };

/** "<why>\n\nQuestions:\n1. …\n2. …": the format the console reads Claude's questions from. */
export function withQuestions(reason: string, questions: string[]): string {
  return `${reason.trim()}\n\nQuestions:\n${questions.map((q, i) => `${i + 1}. ${q.trim()}`).join("\n")}`;
}
