/**
 * The arithmetic behind the numbers under the hood, written out with the values that went in. Pure functions, so the
 * page shows exactly what the tests check. Judgements a model makes (a 1-5 score) have no formula, and the page says so.
 */
import type { RetrievalTrace } from "@/server/kb-index";
import { CRITIQUE_AREAS, CRITIQUE_RUBRIC, critiqueIssues, type Critique, type CritiqueArea } from "@/server/critic-schema";
import type { CallFacts } from "./trace";

/** USD per million tokens. */
export type Price = { input: number; output: number; cacheRead: number; cacheWrite: number };

export type CostLine = { label: string; tokens: number; price: number; usd: number };
export type CostWorking = { lines: CostLine[]; total: number; /** The total differs from the cost saved with the call: the price table changed since. */ drifted: boolean };

const M = 1_000_000;

export function costWorking(c: CallFacts, p: Price): CostWorking {
  const line = (label: string, tokens: number, price: number): CostLine => ({ label, tokens, price, usd: (tokens * price) / M });
  const lines = [
    line("New input", c.inputTokens, p.input),
    line("Read from cache", c.cacheReadTokens, p.cacheRead),
    line("Written to cache", c.cacheWriteTokens, p.cacheWrite),
    line("Output", c.outputTokens, p.output),
  ];
  const total = lines.reduce((n, l) => n + l.usd, 0);
  return { lines, total, drifted: Math.abs(total - c.costUsd) > 1e-6 };
}

export type CacheWorking = {
  promptTokens: number;
  /** Share of the prompt read from the cache, 0-1, or null for an empty prompt. */
  hitShare: number | null;
  /** What the cache saved on this call, after paying extra to write to it. Negative on a call that only wrote. */
  savedUsd: number;
  status: "hit" | "written" | "none";
};

export function cacheWorking(c: CallFacts, p: Price): CacheWorking {
  const promptTokens = c.inputTokens + c.cacheReadTokens + c.cacheWriteTokens;
  return {
    promptTokens,
    hitShare: promptTokens ? c.cacheReadTokens / promptTokens : null,
    savedUsd: (c.cacheReadTokens * (p.input - p.cacheRead) - c.cacheWriteTokens * (p.cacheWrite - p.input)) / M,
    status: c.cacheReadTokens ? "hit" : c.cacheWriteTokens ? "written" : "none",
  };
}

/** The constant in reciprocalRankFusion (packages/kb); a test checks the two agree. */
export const RRF_K = 60;

/** "1/(60+2) + 1/(60+1) = 0.0325" for a section ranked 2nd by keyword and 1st by meaning. */
export function fusionWorking(h: Pick<RetrievalTrace["hits"][number], "keyword" | "vector">): { formula: string; score: number } {
  const ranks = [h.keyword, h.vector].filter((r): r is number => !!r);
  const score = ranks.reduce((n, r) => n + 1 / (RRF_K + r), 0);
  return { formula: `${ranks.map((r) => `1/(${RRF_K}+${r})`).join(" + ")} = ${score.toFixed(4)}`, score };
}

/** The bar every reviewer score must reach (verdictOf in server/critic-agent.ts applies it; a test checks they agree). */
export const READY_SCORE = 4;

export type VerdictWorking = {
  areas: Array<{ area: CritiqueArea; label: string; measures: string; score: number; passes: boolean; why: string | null; issues: string[] }>;
  blocking: number;
  verdict: Critique["verdict"];
};

export function verdictWorking(c: Critique): VerdictWorking {
  const issues = critiqueIssues(c);
  const areas = CRITIQUE_AREAS.map((area) => ({
    area,
    label: CRITIQUE_RUBRIC[area].label,
    measures: CRITIQUE_RUBRIC[area].measures,
    score: c.scores[area],
    passes: c.scores[area] >= READY_SCORE,
    why: c.why?.[area] ?? null,
    issues: issues.filter((i) => i.area === area).map((i) => `${i.where ? `${i.where}: ` : ""}${i.problem}`),
  }));
  const blocking = issues.filter((i) => i.blocking).length;
  return { areas, blocking, verdict: areas.every((a) => a.passes) && !blocking ? "ready" : "needs_work" };
}
