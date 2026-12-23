import { describe, expect, it, vi } from "vitest";

vi.mock("@anthropic-ai/sdk", () => ({ default: class {} }));
const { adviceBasis, adviceIsCurrent } = await import("./stage-advice-agent");
import type { RequestRow } from "@/db/schema";
import type { StageAdvice } from "./stage-advice-schema";

const row = (over: Partial<RequestRow> = {}) =>
  ({ status: "tech_review", text: "Add a promo code", story: null, critique: null, assessment: null, concerns: [], flags: [], plan: null, ...over }) as unknown as RequestRow;
const ev = (hours: number, ciValue = "3 passed") => ({ hoursInStage: hours, scorecard: [{ key: "ci", label: "CI checks", tone: "ok" as const, value: ciValue }], bugs: [] });

describe("advice basis", () => {
  it("ignores the clock but notices changed evidence", () => {
    const a = adviceBasis(row(), "tech_review", ev(1)).basis;
    expect(adviceBasis(row(), "tech_review", ev(30)).basis).toBe(a);
    expect(adviceBasis(row(), "tech_review", ev(1, "1 of 3 failed")).basis).not.toBe(a);
    expect(adviceBasis(row({ concerns: ["new concern"] }), "tech_review", ev(1)).basis).not.toBe(a);
  });

  it("treats advice saved before fingerprints as out of date", () => {
    const old = { stage: "tech_review", status: "tech_review" } as StageAdvice;
    expect(adviceIsCurrent(old, row(), "tech_review", ev(1))).toBe(false);
    const fresh = { ...old, basis: adviceBasis(row(), "tech_review", ev(1)).basis };
    expect(adviceIsCurrent(fresh, row(), "tech_review", ev(5))).toBe(true);
  });
});

describe("test names for the criteria check", () => {
  it("lists every added test, whatever the excerpt keeps", async () => {
    const { testNames } = await import("./stage-advice-agent");
    const patch = ['@@ -1 +1 @@', '+test("AC5 unknown code shows an error", async () => {', ' test("old", () => {});', "+  it.only('AC7 regrade keeps the bonus', () => {"].join("\n");
    expect(testNames([{ path: "e2e/quote.spec.ts", status: "modified", additions: 2, deletions: 0, patch }, { path: "src/a.ts", status: "modified", additions: 1, deletions: 0, patch }])).toEqual([
      "e2e/quote.spec.ts: AC5 unknown code shows an error",
      "e2e/quote.spec.ts: AC7 regrade keeps the bonus",
    ]);
  });
});

describe("advice past story review", () => {
  it("lists the decisions and answers that settle earlier questions", async () => {
    const { decisionsSoFar } = await import("./stage-advice-agent");
    expect(
      decisionsSoFar([
        { actor: "Sam Rivera", action: "approved_story", note: null },
        { actor: "Priya Shah", action: "answered_claude", note: "Which year?\n→ 2026" },
        { actor: "Claude", action: "drafted_story", note: "ignored" },
        { actor: "Dana Okafor", action: "passed_code_review", note: null },
      ]),
    ).toEqual(["Sam Rivera approved the story", "Priya Shah answered Claude: Which year? → 2026", "Dana Okafor passed code review"]);
  });

  it("leaves the draft story's review out from QA on", () => {
    const critique = { verdict: "needs_work", scores: {}, issues: [] };
    const withCritique = row({ status: "qa", critique } as never);
    const without = row({ status: "qa" });
    expect(adviceBasis(withCritique, "qa", ev(1)).basis).toBe(adviceBasis(without, "qa", ev(1)).basis);
    expect(adviceBasis(withCritique, "qa", ev(1)).read.join(" ")).not.toMatch(/reviewer agent/);
    expect(adviceBasis(row({ status: "code_review", critique } as never), "code_review", ev(1)).read.join(" ")).toMatch(/reviewer agent/);
  });

  it("judges the preview by the screen, not the reviewer agent's critique of the story", () => {
    const critique = { verdict: "needs_work", scores: {}, issues: [] };
    const mockup = { screenTitle: "Quote page", notes: ["A Copy button sits by the reference"], revision: 1 };
    const r = row({ status: "preview", critique, mockup, concerns: ["Copied hides after 2s"] } as never);
    const read = adviceBasis(r, "preview", ev(1)).read.join(" ");
    expect(read).toMatch(/screen preview/);
    expect(read).toMatch(/concern/);
    expect(read).not.toMatch(/reviewer agent/);
    const redrawn = row({ status: "preview", critique, mockup: { ...mockup, revision: 2, notes: ["changed"] }, concerns: ["Copied hides after 2s"] } as never);
    expect(adviceBasis(redrawn, "preview", ev(1)).basis).not.toBe(adviceBasis(r, "preview", ev(1)).basis);
  });
});
