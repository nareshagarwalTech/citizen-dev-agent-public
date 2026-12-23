import type { Db } from "@/db/client";
import { answerWithTools } from "@/server/ask-agent";
import { draftStory } from "@/server/story-agent";
import { CHAT_CASES, STORY_CASES, type Check } from "./cases";

export type EvalResult = {
  suite: "story" | "chat";
  id: string;
  category: string;
  input: string;
  pass: boolean;
  checks: Check[];
  costUsd: number;
  ms: number;
  output: unknown;
  error?: string;
};

/** Runs tasks with a small concurrency limit, keeping input order in the results. */
export async function pool<T, R>(items: T[], size: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await work(items[i]);
      }
    }),
  );
  return out;
}

/** The story-agent and Ask-chat cases with deterministic checks. Real model calls: costs a few cents per run. */
export async function runAgentCases(db: Db, only?: "story" | "chat" | null, concurrency = 4): Promise<EvalResult[]> {
  const story =
    only === "chat"
      ? []
      : await pool(STORY_CASES, concurrency, async (c): Promise<EvalResult> => {
          const started = Date.now();
          try {
            const res = await draftStory(db, { text: c.request, answers: [] });
            const checks = c.checks(res.output);
            return { suite: "story", id: c.id, category: c.category, input: c.request, pass: checks.every((x) => x.pass), checks, costUsd: res.costUsd, ms: Date.now() - started, output: res.output };
          } catch (error) {
            return { suite: "story", id: c.id, category: c.category, input: c.request, pass: false, checks: [], costUsd: 0, ms: Date.now() - started, output: null, error: String(error) };
          }
        });
  const chat =
    only === "story"
      ? []
      : await pool(CHAT_CASES, concurrency, async (c): Promise<EvalResult> => {
          const started = Date.now();
          try {
            const res = await answerWithTools(db, [], c.question);
            const checks = c.checks(res);
            return { suite: "chat", id: c.id, category: c.category, input: c.question, pass: checks.every((x) => x.pass), checks, costUsd: res.costUsd, ms: Date.now() - started, output: res };
          } catch (error) {
            return { suite: "chat", id: c.id, category: c.category, input: c.question, pass: false, checks: [], costUsd: 0, ms: Date.now() - started, output: null, error: String(error) };
          }
        });
  return [...story, ...chat];
}
