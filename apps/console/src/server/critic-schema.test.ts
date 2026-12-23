import { describe, expect, it } from "vitest";
import { critiqueIssues, issueText, verdictReason, type Critique } from "./critic-schema";

const base: Critique = {
  verdict: "needs_work",
  scores: { testable: 3, scoped: 4, grounded: 3, risk: 2 },
  issues: [],
  model: "m",
  costUsd: 0,
};

describe("reviewer critique helpers", () => {
  it("explains a needs-work verdict by the scores below the bar and blocking issues", () => {
    const c: Critique = {
      ...base,
      issues: [{ area: "risk", where: "Risk tier", problem: "Too low", fix: "Set the tier to medium", blocking: true }],
    };
    expect(verdictReason(c)).toBe("Testable 3/5, Grounded 3/5, Risk fits 2/5 are below 4 and 1 blocking issue. Ready needs every score at 4 or 5 and nothing blocking.");
  });

  it("says why a story is ready", () => {
    expect(verdictReason({ ...base, verdict: "ready", scores: { testable: 5, scoped: 4, grounded: 4, risk: 5 } })).toBe("Every score is 4 or 5 and nothing is blocking.");
  });

  it("reads old plain-sentence issues, guessing the score they belong to", () => {
    const issues = critiqueIssues({
      issues: [
        "Risk tier is 'low' but the story adds a customer-facing dependency",
        "Grounded: the story references domain.grading",
        "Criterion 4 needs a concrete check",
      ],
    });
    expect(issues.map((i) => i.area)).toEqual(["risk", "grounded", "testable"]);
    expect(issues.every((i) => i.legacy && i.fix === "")).toBe(true);
  });

  it("turns an issue into one line with its fix", () => {
    expect(issueText({ area: "testable", where: "Criterion 2", problem: "No checkable value.", fix: "Add the exact text.", blocking: false })).toBe(
      "Criterion 2: No checkable value. Fix: Add the exact text.",
    );
    expect(issueText("plain")).toBe("plain");
  });
});
