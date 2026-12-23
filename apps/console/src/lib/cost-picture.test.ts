import { describe, expect, it } from "vitest";
import { costPicture, span } from "./cost-picture";

const t = (h: number) => new Date(Date.UTC(2026, 11, 1, h));

describe("cost picture", () => {
  const base = {
    createdAt: t(0),
    storyCostUsd: 0.1,
    planCostUsd: 0.04,
    calls: [
      { agent: "story", calls: 2, costUsd: 0.06, ms: 40_000 },
      { agent: "critic", calls: 2, costUsd: 0.002, ms: 8_000 },
      { agent: "advice:story_review", calls: 1, costUsd: 0.001, ms: 3_000 },
    ],
    runs: [
      { id: "b", kind: "bug" as const, status: "pr_opened", startedAt: t(9), finishedAt: t(10), costUsd: 0.3, turns: 20, metrics: null },
      { id: "a", kind: "story" as const, status: "escalated", startedAt: t(5), finishedAt: t(6), costUsd: 0.99, turns: 74, metrics: { agentMs: 480_000, gatesMs: 130_000, workflowMs: 760_000 } },
    ],
    moves: [
      { at: t(1), toStatus: "preview" },
      { at: t(2), toStatus: "story_review" },
      { at: t(4), toStatus: "building" },
      { at: t(6), toStatus: "escalated" },
      { at: t(12), toStatus: "done" },
    ],
    now: t(20),
  };

  it("adds model calls, earlier un-itemised spend and builds into one total", () => {
    const p = costPicture({ ...base, status: "done" });
    // Itemised story+critic = 0.062 of the 0.14 counters: 0.078 was spent before itemising.
    expect(p.earlierUsd).toBeCloseTo(0.078);
    expect(p.beforeBuildUsd).toBeCloseTo(0.063 + 0.078);
    expect(p.buildUsd).toBeCloseTo(1.29);
    expect(p.totalUsd).toBeCloseTo(0.141 + 1.29);
  });

  it("orders builds and uses the workflow time when known", () => {
    const p = costPicture({ ...base, status: "done" });
    expect(p.runs.map((r) => r.label)).toEqual(["Build", "Bug fix"]);
    expect(p.runs[0].ms).toBe(760_000);
    expect(p.runs[1].ms).toBe(3_600_000);
  });

  it("times each stage and stops the clock at done", () => {
    const p = costPicture({ ...base, status: "done" });
    expect(p.finished).toBe(true);
    expect(p.leadMs).toBe(12 * 3_600_000);
    const byStage = Object.fromEntries(p.stages.map((s) => [s.stage, s.ms / 3_600_000]));
    expect(byStage.intake).toBe(1);
    expect(byStage.preview).toBe(1);
    expect(byStage.story_review).toBe(2);
  });

  it("keeps the clock running for an open request", () => {
    const p = costPicture({ ...base, status: "escalated", moves: base.moves.slice(0, 4) });
    expect(p.finished).toBe(false);
    expect(p.leadMs).toBe(20 * 3_600_000);
    expect(p.stages.find((s) => s.current)).toBeTruthy();
  });

  it("formats spans", () => {
    expect(span(45_000)).toBe("45s");
    expect(span(12 * 60_000)).toBe("12 min");
    expect(span(3.4 * 3_600_000)).toBe("3.4 h");
    expect(span(3 * 86_400_000)).toBe("3.0 days");
  });
});
