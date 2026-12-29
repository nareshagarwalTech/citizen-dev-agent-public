import type { RunEvent } from "@cda/runner/schemas";
import { agentHood, BUILD_HOOD, eventHood, type Hood } from "./trace-hood";

/** Who acted in a step: a person, the deterministic scanner, a console model call, the build, or GitHub. */
export type Lane = "person" | "scanner" | "agent" | "build" | "github";

export type CallFacts = {
  agent: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  ms: number;
  costUsd: number;
  outcome: string;
};

export type BuildFacts = {
  runId: string;
  kind: string;
  mode: string;
  status: string;
  model: string | null;
  effort: string;
  costUsd: number;
  turns: number;
  agentMs: number | null;
  gatesMs: number | null;
  totalMs: number | null;
  attempts: number | null;
  prUrl: string | null;
  phases: Array<{ at: string; phase: string; detail?: string }>;
  toolCounts: Array<{ tool: string; count: number }>;
  skills: string[];
  subagents: string[];
  filesEdited: string[];
  commands: string[];
  gates: Array<{ name: string; passed: boolean; detail: string }>;
  messages: string[];
  workItem: { key: string; type: string; riskTier: string; criteria: number; planApprovedBy: string | null };
};

export type TraceStep = {
  id: string;
  at: Date;
  lane: Lane;
  title: string;
  actor: string;
  note: string | null;
  stage: { from: string | null; to: string | null } | null;
  call: CallFacts | null;
  /** The llm_calls row, to look up what the call sent and got back. */
  callId?: number;
  build: BuildFacts | null;
  hood: Hood;
};

export type TraceInput = {
  events: Array<{ id: number; at: Date; actor: string; role: string; action: string; fromStatus: string | null; toStatus: string | null; note: string | null }>;
  calls: Array<{ id: number; at: Date } & CallFacts>;
  runs: Array<{
    id: string;
    kind: string;
    mode: string;
    status: string;
    startedAt: Date;
    finishedAt: Date | null;
    costUsd: number;
    turns: number;
    prUrl: string | null;
    workItem: { key: string; type: string; riskTier?: string; acceptanceCriteria?: string[]; planApprovedBy?: string };
    metrics: { agentMs?: number; gatesMs?: number; totalMs?: number; attempts?: number; model?: string } | null;
    events: Array<{ at: Date; event: RunEvent }>;
  }>;
};

/** Timeline actions written by an agent right after its model call: they fold into that call's step. */
const CALL_EVENTS: Record<string, string> = {
  drafted_story: "story",
  asked_questions: "story",
  reviewed_story: "critic",
  drafted_preview: "mockup",
  drafted_plan: "plan",
};

const ACTION_TITLE: Record<string, string> = {
  submitted: "Request submitted",
  flagged_input: "Input scanner flagged the text",
  answered: "Requester answered Claude's questions",
  asked_for_redraft: "Redraft requested",
  accepted_preview: "Requester accepted the preview",
  asked_for_changes: "Requester asked for preview changes",
  asked_for_new_preview: "New preview requested",
  edited_request: "Request edited",
  approved_story: "Product owner approved the story",
  approved_plan: "Tech lead approved the plan",
  requested_changes: "Tech lead requested changes",
  sent_back: "Sent back with questions",
  rejected: "Rejected",
  discarded: "Discarded",
  deleted: "Story deleted",
  restored: "Story restored",
  split: "Split into smaller requests",
  picked_up_from_board: "Picked up from the board",
  build_started: "Build dispatched to GitHub Actions",
  fixing_bug: "Bug-fix build dispatched",
  pr_opened: "Pull request opened, request moved to code review",
  bug_fixed: "Bug fix pushed to the pull request",
  asked_build_questions: "Build agent asked questions",
  answered_claude: "Answered the build agent",
  passed_code_review: "Developer passed code review",
  requested_code_changes: "Developer requested code changes",
  qa_signed_off: "QA signed off",
  reported_bug: "QA reported a bug",
  accepted: "Requester accepted in UAT",
  asked_for_signoff: "Sign-off requested",
  signed_off: "Signed off",
  declined_signoff: "Sign-off declined",
  merged: "Merged by a person",
  reran_checks: "CI checks re-run",
  tracked_existing_pr: "Existing PR linked",
  drafting_failed: "Story drafting failed",
  plan_failed: "Plan drafting failed",
};

const AGENT_TITLE: Record<string, string> = {
  story: "Story agent: drafted the story",
  critic: "Reviewer agent: scored the story",
  mockup: "Mockup agent: drew the changed screen",
  plan: "Plan agent: wrote the implementation plan",
  ask: "Ask agent",
  "feedback-triage": "Feedback triage",
};

export function agentTitle(agent: string): string {
  if (agent.startsWith("advice:")) return `Stage advice agent (${agent.slice(7).replace(/_/g, " ")})`;
  return AGENT_TITLE[agent] ?? `${agent} agent`;
}

export function actionTitle(action: string): string {
  if (action.startsWith("run_")) return `Build ended: ${action.slice(4).replace(/_/g, " ")}`;
  return ACTION_TITLE[action] ?? action.replace(/_/g, " ");
}

function laneOf(role: string, action: string): Lane {
  if (action === "flagged_input") return "scanner";
  if (action === "merged" || role === "system") return "github";
  if (role === "agent") return "build";
  return "person";
}

/** Thinking effort the runner picks when none is pinned (mirrors effortFor in packages/runner/src/run.ts). */
export function effortForRisk(risk: string | undefined): string {
  return risk === "high" ? "high" : "medium";
}

export function buildFacts(run: TraceInput["runs"][number]): BuildFacts {
  const counts = new Map<string, number>();
  const skills = new Set<string>();
  const subagents = new Set<string>();
  const files = new Set<string>();
  const commands: string[] = [];
  const phases: BuildFacts["phases"] = [];
  const messages: string[] = [];
  let gates: BuildFacts["gates"] = [];
  let finished: Extract<RunEvent, { type: "run_finished" }> | null = null;
  let model: string | null = run.metrics?.model ?? null;
  for (const { event: e } of run.events) {
    if (e.type === "tool") {
      counts.set(e.tool, (counts.get(e.tool) ?? 0) + 1);
      if (e.tool === "Skill" && e.target) skills.add(e.target);
      if ((e.tool === "Agent" || e.tool === "Task") && e.target) subagents.add(e.target);
      if (["Edit", "Write", "MultiEdit"].includes(e.tool) && e.target) files.add(e.target.replace(/^.*?\/(src|e2e|kb|drizzle|scripts|public)\//, "$1/"));
      if (e.tool === "Bash" && e.target && !e.subagent && commands.length < 40) commands.push(e.target.split("\n")[0].slice(0, 160));
    } else if (e.type === "phase") {
      phases.push({ at: e.at, phase: e.phase, detail: e.detail });
      if (e.phase === "gates") gates = []; // keep only the last attempt's gates
    } else if (e.type === "gate") {
      gates.push({ name: e.name, passed: e.passed, detail: e.detail });
    } else if (e.type === "run_started") {
      // In GitHub mode the console's own start event says "GitHub Actions"; only a real model id counts.
      if (!model && e.model.startsWith("claude")) model = e.model;
    } else if (e.type === "run_finished") {
      finished = e;
    } else if (e.type === "message" && messages.length < 6) {
      messages.push(e.text.slice(0, 400));
    }
  }
  const timing = finished?.timing;
  if (!model && timing?.model) model = timing.model;
  return {
    runId: run.id,
    kind: run.kind,
    mode: run.mode,
    status: finished?.status ?? run.status,
    model,
    effort: effortForRisk(run.workItem.riskTier),
    costUsd: Math.max(run.costUsd, finished?.costUsd ?? 0),
    turns: Math.max(run.turns, finished?.turns ?? 0),
    agentMs: timing?.agentMs ?? run.metrics?.agentMs ?? null,
    gatesMs: timing?.gatesMs ?? run.metrics?.gatesMs ?? null,
    totalMs: timing?.totalMs ?? run.metrics?.totalMs ?? (run.finishedAt ? run.finishedAt.getTime() - run.startedAt.getTime() : null),
    attempts: timing?.attempts ?? run.metrics?.attempts ?? null,
    prUrl: finished?.prUrl ?? run.prUrl,
    phases,
    toolCounts: [...counts].map(([tool, count]) => ({ tool, count })).sort((a, b) => b.count - a.count),
    skills: [...skills],
    subagents: [...subagents],
    filesEdited: [...files],
    commands,
    gates,
    messages,
    workItem: {
      key: run.workItem.key,
      type: run.workItem.type,
      riskTier: run.workItem.riskTier ?? "low",
      criteria: run.workItem.acceptanceCriteria?.length ?? 0,
      planApprovedBy: run.workItem.planApprovedBy ?? null,
    },
  };
}

/**
 * Every step a request went through, oldest first: people's decisions, the scanner, each console model call (with
 * the timeline note it produced folded in), and each build run with what happened inside it.
 */
export function buildTrace(input: TraceInput): TraceStep[] {
  const steps: TraceStep[] = input.calls.map((c) => ({
    id: `call-${c.id}`,
    callId: c.id,
    at: c.at,
    lane: "agent",
    title: agentTitle(c.agent),
    actor: c.model,
    note: null,
    stage: null,
    call: { agent: c.agent, model: c.model, inputTokens: c.inputTokens, outputTokens: c.outputTokens, cacheReadTokens: c.cacheReadTokens, cacheWriteTokens: c.cacheWriteTokens, ms: c.ms, costUsd: c.costUsd, outcome: c.outcome },
    build: null,
    hood: agentHood(c.agent),
  }));
  const used = new Set<string>();

  for (const e of input.events) {
    const agent = CALL_EVENTS[e.action];
    if (agent) {
      // The call is logged when it returns; the event a moment later. Fold the event into the latest such call before it.
      const call = steps
        .filter((s) => s.call?.agent === agent && !used.has(s.id) && s.at.getTime() <= e.at.getTime() + 5_000)
        .sort((a, b) => b.at.getTime() - a.at.getTime())[0];
      if (call) {
        used.add(call.id);
        call.note = e.note;
        if (e.action === "asked_questions") call.title = "Story agent: asked questions instead of guessing";
        if (e.fromStatus !== e.toStatus && e.toStatus) call.stage = { from: e.fromStatus, to: e.toStatus };
        continue;
      }
    }
    steps.push({
      id: `event-${e.id}`,
      at: e.at,
      lane: laneOf(e.role, e.action),
      title: actionTitle(e.action),
      actor: e.actor,
      note: e.note,
      stage: e.toStatus && e.fromStatus !== e.toStatus ? { from: e.fromStatus, to: e.toStatus } : null,
      call: null,
      build: null,
      hood: eventHood(e.action),
    });
  }

  for (const run of input.runs) {
    const facts = buildFacts(run);
    steps.push({
      id: `run-${run.id}`,
      at: run.startedAt,
      lane: "build",
      title: `${run.kind === "bug" ? "Bug-fix build" : "Build"} ${facts.workItem.key}: ${facts.status.replace(/_/g, " ")}`,
      actor: `Claude Agent SDK · ${facts.model ?? "model not reported"}`,
      note: null,
      stage: null,
      call: null,
      build: facts,
      hood: BUILD_HOOD,
    });
  }

  // Same timestamp: the dispatch event before the run it started, the run before what it reported back.
  const order: Record<Lane, number> = { person: 0, scanner: 1, agent: 2, github: 3, build: 4 };
  return steps.sort((a, b) => a.at.getTime() - b.at.getTime() || order[a.lane] - order[b.lane]);
}

export type TraceTotals = {
  calls: number;
  modelCostUsd: number;
  buildCostUsd: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  /** Share of prompt tokens served from the prompt cache across console calls (0-1), or null with no calls. */
  cacheHitRate: number | null;
  decisions: number;
  builds: number;
  elapsedMs: number | null;
};

export function traceTotals(steps: TraceStep[]): TraceTotals {
  const calls = steps.flatMap((s) => (s.call ? [s.call] : []));
  const builds = steps.flatMap((s) => (s.build ? [s.build] : []));
  const input = calls.reduce((n, c) => n + c.inputTokens, 0);
  const read = calls.reduce((n, c) => n + c.cacheReadTokens, 0);
  const write = calls.reduce((n, c) => n + c.cacheWriteTokens, 0);
  const prompt = input + read + write;
  return {
    calls: calls.length,
    modelCostUsd: calls.reduce((n, c) => n + c.costUsd, 0),
    buildCostUsd: builds.reduce((n, b) => n + b.costUsd, 0),
    inputTokens: input,
    outputTokens: calls.reduce((n, c) => n + c.outputTokens, 0),
    cacheReadTokens: read,
    cacheHitRate: prompt ? read / prompt : null,
    decisions: steps.filter((s) => s.lane === "person").length,
    builds: builds.length,
    elapsedMs: steps.length > 1 ? steps[steps.length - 1].at.getTime() - steps[0].at.getTime() : null,
  };
}
