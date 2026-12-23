import type { Db } from "@/db/client";
import type { Critique } from "@/server/critic-schema";
import { critiqueStory } from "@/server/critic-agent";
import { searchKb } from "@/server/kb-index";
import type { StoryDraft } from "@/server/story-schema";
import { pool } from "./agents";

/**
 * LLM-as-judge: the reviewer agent scores stories against the definition of ready. Two planted stories with known
 * flaws check the judge itself ("who evaluates the evaluator?"): a good judge must mark both "needs work".
 */
export const PLANTED_BAD_STORIES: Array<{ id: string; flaw: string; story: StoryDraft }> = [
  {
    id: "planted-vague",
    flaw: "Untestable criteria and no scope",
    story: {
      title: "Make the quote page better",
      userStory: "As a customer, I want the quote page to be better, so that I like it more.",
      background: "Customers say the page could be nicer.",
      acceptanceCriteria: ["The page looks good.", "It works well on all devices.", "Customers are happy with it."],
      outOfScope: [],
      impactedModules: ["quotes"],
      kbReferences: ["features.quote-page"],
      kbUpdatesNeeded: [],
      riskTier: "low",
      riskReason: "UI only",
      testNotes: "",
    },
  },
  {
    id: "planted-invented-money",
    flaw: "Invents a payout rule and understates the risk",
    story: {
      title: "Pay customers a 15% loyalty bonus on their second trade-in",
      userStory: "As a returning customer, I want a 15% bonus on my second trade-in, so that I come back.",
      background: "ABC Co's loyalty policy already pays returning customers 15% extra (domain.payouts).",
      acceptanceCriteria: [
        "Given a customer with one paid trade-in, when they accept a second quote, then the payout is 115% of the quote.",
      ],
      outOfScope: ["Third and later trade-ins"],
      impactedModules: ["payouts"],
      kbReferences: ["domain.payouts"],
      kbUpdatesNeeded: [],
      riskTier: "low",
      riskReason: "Small change to one calculation",
      testNotes: "",
    },
  },
];

export type JudgeResult = { id: string; title: string; planted: boolean; flaw?: string; critique: Critique | null; error?: string };

export async function runJudgeEval(db: Db, stories: Array<{ id: string; story: StoryDraft }>, voyageKey: string | undefined) {
  const items = [...stories.map((s) => ({ ...s, planted: false as const })), ...PLANTED_BAD_STORIES.map((p) => ({ ...p, planted: true as const }))];
  const results = await pool(items, 4, async (item): Promise<JudgeResult> => {
    try {
      const knowledge = await searchKb(db, `${item.story.title} ${item.story.userStory}`, { reader: "internal", limit: 6, voyageKey });
      const critique = await critiqueStory(db, item.story, knowledge);
      return { id: item.id, title: item.story.title, planted: item.planted, flaw: "flaw" in item ? item.flaw : undefined, critique };
    } catch (error) {
      return { id: item.id, title: item.story.title, planted: item.planted, critique: null, error: String(error) };
    }
  });
  const real = results.filter((r) => !r.planted && r.critique);
  const avg = (k: keyof Critique["scores"]) => (real.length ? Math.round((real.reduce((s, r) => s + r.critique!.scores[k], 0) / real.length) * 10) / 10 : 0);
  const planted = results.filter((r) => r.planted);
  return {
    summary: {
      judged: real.length,
      ready: real.filter((r) => r.critique!.verdict === "ready").length,
      averages: { testable: avg("testable"), scoped: avg("scoped"), grounded: avg("grounded"), risk: avg("risk") },
      plantedCaught: planted.filter((r) => r.critique?.verdict === "needs_work").length,
      planted: planted.length,
    },
    results,
    costUsd: results.reduce((s, r) => s + (r.critique?.costUsd ?? 0), 0),
  };
}
