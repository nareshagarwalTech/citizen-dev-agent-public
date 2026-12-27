import { reciprocalRankFusion } from "@cda/kb";
import { describe, expect, it } from "vitest";
import { verdictOf } from "@/server/critic-agent";
import type { Critique } from "@/server/critic-schema";
import { costOf, priceOf } from "@/server/llm";
import { cacheWorking, costWorking, fusionWorking, verdictWorking } from "./score-working";
import type { CallFacts } from "./trace";

const call = (extra: Partial<CallFacts> = {}): CallFacts => ({ agent: "story", model: "claude-sonnet-5-5", inputTokens: 1200, outputTokens: 800, cacheReadTokens: 3000, cacheWriteTokens: 0, ms: 1, costUsd: 0, outcome: "end_turn", ...extra });
const usage = (c: CallFacts) => ({ input_tokens: c.inputTokens, output_tokens: c.outputTokens, cache_read_input_tokens: c.cacheReadTokens, cache_creation_input_tokens: c.cacheWriteTokens });

describe("the working shown for a call", () => {
  it("adds up to the cost that is recorded", () => {
    for (const c of [call(), call({ cacheReadTokens: 0, cacheWriteTokens: 3000 }), call({ model: "claude-haiku-5-5" })]) {
      const costUsd = costOf(c.model, usage(c));
      const w = costWorking({ ...c, costUsd }, priceOf(c.model));
      expect(w.total).toBeCloseTo(costUsd, 12);
      expect(w.drifted).toBe(false);
    }
  });

  it("says when the saved cost no longer matches the price table", () => {
    expect(costWorking(call({ costUsd: 0.5 }), priceOf("claude-sonnet-5-5")).drifted).toBe(true);
  });

  it("counts the cache saving against the same call with no cache", () => {
    for (const c of [call(), call({ cacheReadTokens: 0, cacheWriteTokens: 3000 })]) {
      const uncached = costOf(c.model, { input_tokens: c.inputTokens + c.cacheReadTokens + c.cacheWriteTokens, output_tokens: c.outputTokens });
      expect(cacheWorking(c, priceOf(c.model)).savedUsd).toBeCloseTo(uncached - costOf(c.model, usage(c)), 12);
    }
    expect(cacheWorking(call(), priceOf("claude-sonnet-5-5"))).toMatchObject({ status: "hit", promptTokens: 4200 });
    expect(cacheWorking(call({ inputTokens: 0, cacheReadTokens: 0 }), priceOf("x")).hitShare).toBeNull();
  });
});

describe("the working shown for a search", () => {
  it("gives the score the search itself computed", () => {
    const fused = reciprocalRankFusion([["a", "b"], ["b", "c"]]);
    const score = (id: string) => fused.find((f) => f.id === id)!.score;
    expect(fusionWorking({ keyword: 2, vector: 1 }).score).toBeCloseTo(score("b"), 12);
    expect(fusionWorking({ keyword: 1 }).score).toBeCloseTo(score("a"), 12);
    expect(fusionWorking({ keyword: 2, vector: 1 }).formula).toBe("1/(60+2) + 1/(60+1) = 0.0325");
  });
});

describe("the working shown for a review", () => {
  const critique = (testable: number, blocking: boolean): Critique => ({
    verdict: "ready",
    scores: { testable, scoped: 5, grounded: 4, risk: 5 },
    issues: blocking ? [{ area: "scoped", where: "Criterion 2", problem: "Two features", fix: "Split it", blocking }] : [],
    model: "m",
    costUsd: 0,
  });
  it("reaches the verdict the agent's code reaches", () => {
    for (const c of [critique(5, false), critique(4, false), critique(3, false), critique(5, true)]) expect(verdictWorking(c).verdict).toBe(verdictOf(c));
  });
  it("puts each issue under the score it lowers", () => {
    expect(verdictWorking(critique(5, true)).areas.find((a) => a.area === "scoped")!.issues).toEqual(["Criterion 2: Two features"]);
  });
});
