/**
 * The whole cost and time of one request: every Claude call made for it (by agent), every build run with where its
 * time went, and how long the request spent in each stage. Pure, so the request page and tests share it.
 */
import { BOARD_COLUMNS, stageOf } from "./workflow";

export type AgentCost = { agent: string; calls: number; costUsd: number; ms: number };
export type RunCost = {
  id: string;
  kind: "story" | "bug";
  status: string;
  startedAt: Date;
  finishedAt: Date | null;
  costUsd: number;
  turns: number;
  metrics: { agentMs?: number; gatesMs?: number; totalMs?: number; workflowMs?: number; attempts?: number } | null;
};
export type StageTime = { stage: string; label: string; ms: number; current: boolean };

export type CostPicture = {
  agents: Array<AgentCost & { label: string }>;
  /** Story and plan spend recorded before calls were itemised by request. */
  earlierUsd: number;
  beforeBuildUsd: number;
  runs: Array<RunCost & { label: string; ms: number | null }>;
  buildUsd: number;
  totalUsd: number;
  stages: StageTime[];
  leadMs: number;
  finished: boolean;
};

const AGENT_LABEL: Record<string, string> = {
  story: "Story drafting (Claude Sonnet)",
  critic: "Reviewer agent (Claude Haiku)",
  mockup: "Screen preview (Claude Sonnet)",
  plan: "Technical plan (Claude Sonnet)",
};

export function agentLabel(agent: string): string {
  if (AGENT_LABEL[agent]) return AGENT_LABEL[agent];
  if (agent.startsWith("advice:")) {
    const stage = BOARD_COLUMNS.find((c) => c.id === agent.slice(7));
    return `Claude's advice${stage ? `, ${stage.label}` : ""} (Claude Haiku)`;
  }
  return agent;
}

const ENDED = new Set(["done", "rejected", "discarded"]);

export function costPicture(input: {
  status: string;
  createdAt: Date;
  storyCostUsd: number;
  planCostUsd: number;
  calls: AgentCost[];
  runs: RunCost[];
  moves: Array<{ at: Date; toStatus: string | null }>;
  now: Date;
}): CostPicture {
  const agents = input.calls.map((c) => ({ ...c, label: agentLabel(c.agent) })).sort((a, b) => b.costUsd - a.costUsd);
  // The request's counters hold every story/reviewer/preview/plan call, itemised or not.
  const itemised = input.calls.filter((c) => ["story", "critic", "mockup", "plan"].includes(c.agent)).reduce((n, c) => n + c.costUsd, 0);
  const earlierUsd = Math.max(0, input.storyCostUsd + input.planCostUsd - itemised);
  const beforeBuildUsd = input.calls.reduce((n, c) => n + c.costUsd, 0) + (earlierUsd > 0.0005 ? earlierUsd : 0);

  const runs = [...input.runs]
    .sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime())
    .map((r, i, all) => ({
      ...r,
      label: r.kind === "bug" ? "Bug fix" : all.slice(0, i).some((x) => x.kind === "story") ? "Build (retry)" : "Build",
      ms: r.metrics?.workflowMs ?? r.metrics?.totalMs ?? (r.finishedAt ? r.finishedAt.getTime() - r.startedAt.getTime() : null),
    }));
  const buildUsd = runs.reduce((n, r) => n + r.costUsd, 0);

  // Time in each stage, from the moves between statuses (a stage visited twice adds up).
  const finished = ENDED.has(input.status);
  const moves = [...input.moves].filter((m) => m.toStatus).sort((a, b) => a.at.getTime() - b.at.getTime());
  const end = finished && moves.length ? moves[moves.length - 1].at : input.now;
  const byStage = new Map<string, number>();
  let stage: string | null = "intake";
  let from = input.createdAt;
  for (const m of moves) {
    if (stage) byStage.set(stage, (byStage.get(stage) ?? 0) + Math.max(0, m.at.getTime() - from.getTime()));
    stage = stageOf(m.toStatus as never)?.id ?? null;
    from = m.at;
  }
  if (stage && !finished) byStage.set(stage, (byStage.get(stage) ?? 0) + Math.max(0, end.getTime() - from.getTime()));
  const currentStage = finished ? null : (stageOf(input.status as never)?.id ?? null);
  const stages = BOARD_COLUMNS.filter((c) => byStage.has(c.id) && c.id !== "done").map((c) => ({
    stage: c.id,
    label: c.label,
    ms: byStage.get(c.id)!,
    current: c.id === currentStage,
  }));

  return {
    agents,
    earlierUsd: earlierUsd > 0.0005 ? earlierUsd : 0,
    beforeBuildUsd,
    runs,
    buildUsd,
    totalUsd: beforeBuildUsd + buildUsd,
    stages,
    leadMs: end.getTime() - input.createdAt.getTime(),
    finished,
  };
}

/** "45s", "12 min", "3.4 h", "2.1 days". */
export function span(ms: number): string {
  if (ms < 60_000) return `${Math.max(1, Math.round(ms / 1000))}s`;
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)} min`;
  if (ms < 48 * 3_600_000) return `${(ms / 3_600_000).toFixed(1)} h`;
  return `${(ms / 86_400_000).toFixed(1)} days`;
}
