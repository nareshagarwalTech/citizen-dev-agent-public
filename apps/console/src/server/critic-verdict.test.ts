import { describe, expect, it, vi } from "vitest";

vi.mock("@anthropic-ai/sdk", () => ({ default: class {} }));
const { verdictOf } = await import("./critic-agent");

const scores = (n: number) => ({ testable: n, scoped: n, grounded: n, risk: n });
const issue = (blocking: boolean) => ({ area: "testable" as const, where: "AC1", problem: "p", fix: "f", blocking });

describe("reviewer verdict", () => {
  it("is ready when every score is 4 or 5 and nothing blocks, whatever the model said", () => {
    expect(verdictOf({ scores: scores(4), issues: [issue(false)] })).toBe("ready");
  });
  it("needs work when a score is under 4 or an issue blocks", () => {
    expect(verdictOf({ scores: { ...scores(5), grounded: 3 }, issues: [] })).toBe("needs_work");
    expect(verdictOf({ scores: scores(5), issues: [issue(true)] })).toBe("needs_work");
  });
});
