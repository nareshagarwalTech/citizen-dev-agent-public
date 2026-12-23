import { describe, expect, it } from "vitest";
import { parseBuildQuestions, prebuildQuestions, questionsNote } from "./build-questions";
import { prebuildChecks } from "./prebuild";

describe("parseBuildQuestions", () => {
  it("reads the runner's numbered questions", () => {
    const text = "Claude stopped (escalated).\n\nThe window needs a year.\n\nQuestions:\n1. Which year: 2026, 2027 or every year?\n2. Central time?";
    expect(parseBuildQuestions(text)).toEqual({ intro: "The window needs a year.", questions: ["Which year: 2026, 2027 or every year?", "Central time?"] });
  });

  it("round-trips its own note", () => {
    const note = questionsNote("Open points.", ["Which year?", "Who sees it?"]);
    expect(parseBuildQuestions(note)).toEqual({ intro: "Open points.", questions: ["Which year?", "Who sees it?"] });
  });

  it("finds the asking sentences in an older one-paragraph stop", () => {
    const text =
      "Claude stopped (escalated).\n\nThe year is required. Please confirm the year, for example 2026 or 2027. Should it recur every year?\n- No suspicious instructions found.";
    const q = parseBuildQuestions(text);
    expect(q.questions).toEqual(["Please confirm the year, for example 2026 or 2027.", "Should it recur every year?"]);
    expect(q.intro).not.toMatch(/suspicious/);
  });

  it("falls back to the whole text, or a plain question when there is none", () => {
    expect(parseBuildQuestions("Claude stopped (escalated).\n\nThe KB has no rule for refunds.").questions).toEqual(["The KB has no rule for refunds."]);
    expect(parseBuildQuestions(null).questions).toHaveLength(1);
  });
});

describe("prebuildQuestions", () => {
  it("turns the open-point and date warnings into questions", () => {
    const checks = prebuildChecks({
      trigger: "approve_story",
      story: {
        title: "Banner",
        userStory: "Show a banner.",
        background: "From Nov 28 to Dec 1.",
        testNotes: "The year must be confirmed.",
        acceptanceCriteria: ["The banner shows during the window"],
        riskTier: "low",
      },
      storyKey: null,
      hasPlan: false,
      planApprovedBy: null,
      answers: [],
      lastStop: null,
      activeBuilds: 0,
      stoppedInARow: 0,
      spentUsd: 0,
      buildCount: 0,
      runner: { mode: "local", configured: true, repo: "o/r" },
      budgetUsd: 5,
    });
    const q = prebuildQuestions(checks);
    expect(q).toHaveLength(2);
    expect(q[0]).toMatch(/must be confirmed.*What is the decision\?$/);
    expect(q[1]).toMatch(/“Nov 28” has no year.*Which year is it for, or does it repeat every year\?$/);
  });
});
