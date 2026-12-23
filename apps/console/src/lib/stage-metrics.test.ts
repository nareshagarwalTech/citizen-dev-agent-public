import { describe, expect, it } from "vitest";
import { duration, stageKpis, stays, type StageMove, type StageRequest } from "./stage-metrics";

const now = new Date("2026-12-02T12:00:00Z");
const h = (hoursAgo: number) => new Date(now.getTime() - hoursAgo * 3_600_000);
const move = (requestId: string, hoursAgo: number, toStatus: StageMove["toStatus"]): StageMove => ({ requestId, at: h(hoursAgo), toStatus });

describe("stays", () => {
  it("ignores moves inside one stage (drafting to questions, ready to building)", () => {
    const r: StageRequest = { id: "a", status: "building", createdAt: h(10) };
    const s = stays([r], [move("a", 9, "questions"), move("a", 8, "drafting"), move("a", 7, "preview"), move("a", 6, "story_review"), move("a", 5, "ready"), move("a", 4, "building")]);
    expect(s.map((x) => x.stage)).toEqual(["intake", "preview", "story_review", "build"]);
    expect(s.at(-1)).toMatchObject({ to: null, from: h(5) });
  });

  it("marks a bug sent back from QA as going back, and the second QA visit as not the first", () => {
    const r: StageRequest = { id: "b", status: "uat", createdAt: h(20) };
    const s = stays([r], [move("b", 10, "qa"), move("b", 8, "building"), move("b", 7, "qa"), move("b", 2, "uat")]);
    const qa = s.filter((x) => x.stage === "qa");
    expect(qa.map((x) => [x.outcome, x.first])).toEqual([
      ["back", true],
      ["forward", false],
    ]);
  });
});

describe("stageKpis", () => {
  const requests: StageRequest[] = [
    { id: "slow", status: "code_review", createdAt: h(100) },
    { id: "new", status: "code_review", createdAt: h(10) },
    { id: "bug", status: "uat", createdAt: h(100) },
    { id: "clean", status: "done", createdAt: h(100) },
  ];
  const moves: StageMove[] = [
    move("slow", 30, "code_review"),
    move("new", 2, "code_review"),
    // Passed review, then QA found a bug: back to Claude, then QA again and on to UAT.
    move("bug", 50, "code_review"),
    move("bug", 40, "qa"),
    move("bug", 30, "building"),
    move("bug", 29, "qa"),
    move("bug", 5, "uat"),
    // Straight through.
    move("clean", 60, "code_review"),
    move("clean", 56, "qa"),
    move("clean", 50, "uat"),
    move("clean", 48, "ready_to_merge"),
    move("clean", 46, "done"),
  ];
  const k = stageKpis(requests, moves, now);

  it("counts who waits, the oldest wait and how many are over target", () => {
    expect(k.code_review).toMatchObject({ waiting: 2, oldestHours: 30, targetHours: 24, overTarget: 1 });
  });

  it("gives the median time spent in a stage", () => {
    expect(k.code_review.medianHours).toBe(7); // 10h and 4h
  });

  it("counts only the first visit for the pass rate", () => {
    expect(k.qa).toMatchObject({ passRate: 0.5, passSample: 2 });
    expect(k.code_review).toMatchObject({ passRate: 1, passSample: 2 });
  });

  it("leaves out stages with nothing to pass, and discarded requests", () => {
    expect(k.merge.passLabel).toBeNull();
    const d = stageKpis([{ id: "x", status: "discarded", createdAt: h(5) }], [move("x", 4, "preview"), move("x", 3, "discarded")], now);
    expect(d.preview).toMatchObject({ waiting: 0, passRate: null, medianHours: null });
  });

  it("ignores stays that ended before the window", () => {
    const old = stageKpis([{ id: "o", status: "done", createdAt: h(2000) }], [move("o", 1900, "code_review"), move("o", 1890, "qa"), move("o", 1880, "done")], now);
    expect(old.code_review.medianHours).toBeNull();
  });
});

describe("duration", () => {
  it("reads as plain words", () => {
    expect(duration(0.4)).toBe("under 1h");
    expect(duration(5.2)).toBe("5h");
    expect(duration(72)).toBe("3d");
  });
});
