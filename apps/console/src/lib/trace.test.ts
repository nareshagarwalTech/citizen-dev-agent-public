import { describe, expect, it } from "vitest";
import { AGENTS } from "./agents";
import { buildTrace, traceTotals, type TraceInput } from "./trace";
import { AGENT_HOOD, BUILD_HOOD, eventHood } from "./trace-hood";

const t = (min: number) => new Date(Date.UTC(2026, 11, 3, 23, min));
const call = (id: number, agent: string, at: Date, extra: Partial<TraceInput["calls"][number]> = {}) => ({
  id,
  at,
  agent,
  model: agent === "critic" ? "claude-haiku-5-5" : "claude-sonnet-5-5",
  inputTokens: 1000,
  outputTokens: 500,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  ms: 9000,
  costUsd: 0.01,
  outcome: "end_turn",
  ...extra,
});
const event = (id: number, at: Date, actor: string, role: string, action: string, fromStatus: string | null = null, toStatus: string | null = null, note: string | null = null) => ({
  id,
  at,
  actor,
  role,
  action,
  fromStatus,
  toStatus,
  note,
});

const input: TraceInput = {
  calls: [call(1, "story", t(1)), call(2, "critic", t(2), { cacheReadTokens: 3000 }), call(3, "mockup", t(2)), call(4, "advice:code_review", t(20))],
  events: [
    event(1, t(0), "Priya Shah", "requester", "submitted"),
    event(2, t(2), "Reviewer agent", "agent", "reviewed_story", null, null, "Ready · testable 5/5"),
    event(3, t(2), "Mockup agent", "agent", "drafted_preview", null, null, "Quote page (revision 1)"),
    event(4, t(2), "Claude", "agent", "drafted_story", "drafting", "preview"),
    event(5, t(5), "Sam", "product_owner", "approved_story", "story_review", "building"),
    event(6, t(5), "Claude", "agent", "build_started", "story_review", "building"),
    event(7, t(15), "Claude", "agent", "pr_opened", "building", "code_review"),
    event(8, t(40), "GitHub", "developer", "merged", "ready_to_merge", "done"),
  ],
  runs: [
    {
      id: "run-1",
      kind: "story",
      mode: "github",
      status: "pr_opened",
      startedAt: t(5),
      finishedAt: t(14),
      costUsd: 0,
      turns: 0,
      prUrl: null,
      workItem: { key: "GH-37", type: "story", riskTier: "low", acceptanceCriteria: ["a", "b"] },
      metrics: null,
      events: [
        { at: t(6), event: { type: "run_started", key: "GH-37", at: t(6).toISOString(), model: "claude-sonnet-5-5" } },
        { at: t(6), event: { type: "phase", phase: "agent", at: t(6).toISOString() } },
        { at: t(7), event: { type: "tool", at: t(7).toISOString(), tool: "Skill", target: "implement-story", subagent: false } },
        { at: t(7), event: { type: "tool", at: t(7).toISOString(), tool: "Edit", target: "/home/runner/work/app/src/app/quote/page.tsx", subagent: false } },
        { at: t(8), event: { type: "tool", at: t(8).toISOString(), tool: "Agent", target: "reviewer", subagent: false } },
        { at: t(9), event: { type: "tool", at: t(9).toISOString(), tool: "Bash", target: "npx vitest run src/x.test.ts", subagent: false } },
        { at: t(10), event: { type: "phase", phase: "gates", at: t(10).toISOString(), detail: "attempt 1" } },
        { at: t(11), event: { type: "gate", at: t(11).toISOString(), name: "npm run verify", passed: false, detail: "1 failed" } },
        { at: t(12), event: { type: "phase", phase: "gates", at: t(12).toISOString(), detail: "attempt 2" } },
        { at: t(13), event: { type: "gate", at: t(13).toISOString(), name: "npm run verify", passed: true, detail: "ok" } },
        {
          at: t(14),
          event: { type: "run_finished", at: t(14).toISOString(), status: "pr_opened", costUsd: 0.24, turns: 18, prUrl: "https://github.com/o/r/pull/38", timing: { startedAt: "", agentMs: 300000, gatesMs: 120000, totalMs: 500000, attempts: 2, model: "claude-sonnet-5-5" } },
        },
      ],
    },
  ],
};

describe("technical trace", () => {
  const steps = buildTrace(input);

  it("orders every step by time and folds agent notes into their model call", () => {
    expect(steps.map((s) => s.id)).toEqual(["event-1", "call-1", "call-2", "call-3", "event-5", "event-6", "run-run-1", "event-7", "call-4", "event-8"]);
    const critic = steps.find((s) => s.id === "call-2")!;
    expect(critic.note).toBe("Ready · testable 5/5");
    const story = steps.find((s) => s.id === "call-1")!;
    expect(story.stage).toEqual({ from: "drafting", to: "preview" });
  });

  it("summarises what happened inside a build: tools, skills, subagents, files and the last gates", () => {
    const b = steps.find((s) => s.build)!.build!;
    expect(b.status).toBe("pr_opened");
    expect(b.costUsd).toBe(0.24);
    expect(b.skills).toEqual(["implement-story"]);
    expect(b.subagents).toEqual(["reviewer"]);
    expect(b.filesEdited).toEqual(["src/app/quote/page.tsx"]);
    expect(b.gates).toEqual([{ name: "npm run verify", passed: true, detail: "ok" }]);
    expect(b.effort).toBe("medium");
    expect(b.attempts).toBe(2);
    expect(b.prUrl).toBe("https://github.com/o/r/pull/38");
  });

  it("totals cost, decisions and the prompt-cache hit rate", () => {
    const totals = traceTotals(steps);
    expect(totals.calls).toBe(4);
    expect(totals.builds).toBe(1);
    expect(totals.buildCostUsd).toBe(0.24);
    expect(totals.decisions).toBe(2);
    expect(totals.cacheHitRate).toBeCloseTo(3000 / 7000);
  });

  it("explains every agent on the Agents page, the build, and every lane's code", () => {
    const consoleAgents = AGENTS.map((a) => a.id).filter((id) => ["story", "critic", "mockup", "plan", "advice", "ask"].includes(id));
    for (const id of consoleAgents) expect([id, AGENT_HOOD[id]?.sent?.length ?? 0]).not.toEqual([id, 0]);
    expect(BUILD_HOOD.asks?.length).toBeGreaterThan(3);
    for (const s of steps) expect([s.id, s.hood.code.length > 0]).toEqual([s.id, true]);
    expect(eventHood("run_blocked").what).toContain("blocked");
  });
});
