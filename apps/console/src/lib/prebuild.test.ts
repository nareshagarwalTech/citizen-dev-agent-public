import { describe, expect, it } from "vitest";
import { blocking, prebuildChecks, stoppedToAsk, type PrebuildInput } from "./prebuild";

const base: PrebuildInput = {
  trigger: "retry",
  story: {
    title: "Black Friday banner",
    userStory: "As a customer I see a banner with the ABCFRIDAY code.",
    background: "Shown from Nov 28 to Dec 1, US Central.",
    testNotes: "The year must be confirmed.",
    acceptanceCriteria: ["The banner shows the code during the window", "The banner can be dismissed for the session"],
    riskTier: "low",
  },
  storyKey: "GH-34",
  hasPlan: false,
  planApprovedBy: null,
  answers: [],
  lastStop: { question: true, at: "2026-12-04T03:08:50.000Z", text: "Which year?" },
  activeBuilds: 0,
  stoppedInARow: 4,
  spentUsd: 0.13,
  buildCount: 4,
  runner: { mode: "github", configured: true, repo: "o/r" },
  budgetUsd: 5,
};
const tone = (i: PrebuildInput, key: string) => prebuildChecks(i).find((c) => c.key === key)?.tone;

describe("pre-build checks", () => {
  it("blocks a retry after a question until it is answered, and flags the open year", () => {
    const checks = prebuildChecks(base);
    expect(blocking(checks).map((c) => c.key)).toEqual(["question"]);
    expect(tone(base, "open_points")).toBe("warn");
    expect(tone(base, "dates")).toBe("warn");
    expect(tone(base, "budget")).toBe("warn");
  });

  it("passes once someone answers, now or since the stop", () => {
    const now = { ...base, answerNow: "Every year, Nov 28 to Dec 1 US Central." };
    expect(blocking(prebuildChecks(now))).toEqual([]);
    expect(tone(now, "dates")).toBe("ok");
    const earlier = { ...base, answers: [{ by: "Alex", text: "2027 only", at: "2026-12-04T04:00:00.000Z" }] };
    expect(tone(earlier, "question")).toBe("ok");
    expect(tone(earlier, "dates")).toBe("ok");
  });

  it("does not count an answer given before the latest stop", () => {
    const stale = { ...base, answers: [{ by: "Alex", text: "2026", at: "2026-12-03T21:00:00.000Z" }] };
    expect(tone(stale, "question")).toBe("bad");
  });

  it("needs an approved plan for medium risk, and a plan to approve at tech review", () => {
    const medium = { ...base, story: { ...base.story!, riskTier: "medium" as const } };
    expect(tone(medium, "plan")).toBe("bad");
    expect(tone({ ...medium, planApprovedBy: "Alex" }, "plan")).toBe("ok");
    expect(tone({ ...medium, trigger: "approve_plan", hasPlan: false }, "plan")).toBe("bad");
    expect(tone({ ...medium, trigger: "approve_plan", hasPlan: true }, "plan")).toBe("ok");
  });

  it("blocks without criteria, with a build running, or without a runner token", () => {
    expect(tone({ ...base, story: { ...base.story!, acceptanceCriteria: [] } }, "story")).toBe("bad");
    expect(tone({ ...base, activeBuilds: 1 }, "one_build")).toBe("bad");
    expect(tone({ ...base, runner: { mode: "github", configured: false, repo: "o/r" } }, "runner")).toBe("bad");
  });

  it("passes a clean story approved by the product owner", () => {
    const clean = {
      ...base,
      trigger: "approve_story" as const,
      storyKey: null,
      lastStop: null,
      stoppedInARow: 0,
      buildCount: 0,
      story: { ...base.story!, background: "Shown on the home page.", testNotes: "" },
    };
    expect(prebuildChecks(clean).every((c) => c.tone === "ok")).toBe(true);
    expect(prebuildChecks(clean).some((c) => c.key === "dates")).toBe(false);
  });
});

describe("stoppedToAsk", () => {
  it("trusts the runner's status, else reads the stop text", () => {
    expect(stoppedToAsk("needs_clarification", null)).toBe(true);
    expect(stoppedToAsk("escalated", "Which year?")).toBe(false);
    expect(stoppedToAsk(null, "Please confirm the year.")).toBe(true);
    expect(stoppedToAsk(null, "npm run verify failed")).toBe(false);
  });
});
