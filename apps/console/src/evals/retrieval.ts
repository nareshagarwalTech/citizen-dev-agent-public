import { rankedDocs, recallAtK, reciprocalRank } from "@cda/kb";
import type { Db } from "@/db/client";
import { explainSearch } from "@/server/kb-index";

/**
 * Retrieval evals: labelled questions → the documents a good search must find. Scores each stage of the hybrid
 * pipeline (keyword alone, vector alone, fused, reranked) with recall@5 and MRR, so "is hybrid worth it?" has a number.
 * Many questions are paraphrases with few shared words (where keyword search struggles); some are exact terms (where
 * vector search struggles). Customer cases also check access control: only customer-facing docs may come back.
 */
export type RetrievalCase = {
  id: string;
  query: string;
  reader: "customer" | "internal";
  relevant: string[];
  kind: "paraphrase" | "exact" | "mixed";
};

export const RETRIEVAL_CASES: RetrievalCase[] = [
  { id: "smashed-display", query: "money back for a phone with a smashed display", reader: "internal", relevant: ["domain.grading", "domain.trade-in-quotes"], kind: "paraphrase" },
  { id: "offer-runs-out", query: "how long before my offer runs out", reader: "customer", relevant: ["support.faq-trade-in"], kind: "paraphrase" },
  { id: "voucher", query: "can I get a voucher instead of cash", reader: "customer", relevant: ["support.faq-payouts"], kind: "paraphrase" },
  { id: "repair-shop", query: "bulk handsets for my repair shop", reader: "customer", relevant: ["support.faq-wholesale"], kind: "paraphrase" },
  { id: "when-paid", query: "when will the money land in my account", reader: "customer", relevant: ["support.faq-payouts"], kind: "paraphrase" },
  { id: "forget-me", query: "erase everything you hold about me", reader: "customer", relevant: ["support.faq-account-and-privacy"], kind: "paraphrase" },
  { id: "worse-condition", query: "inspection finds the phone is in worse shape than the customer said", reader: "internal", relevant: ["domain.trade-in-quotes", "domain.grading"], kind: "paraphrase" },
  { id: "pristine", query: "no marks at all and the battery is healthy, which condition is that", reader: "customer", relevant: ["support.faq-trade-in"], kind: "paraphrase" },
  { id: "validity-const", query: "QUOTE_VALIDITY_DAYS", reader: "internal", relevant: ["domain.trade-in-quotes"], kind: "exact" },
  { id: "require-admin", query: "requireAdmin server action", reader: "internal", relevant: ["features.admin-pricing", "standards.security"], kind: "exact" },
  { id: "daily-limit", query: "$2,000 daily limit", reader: "internal", relevant: ["domain.payouts"], kind: "exact" },
  { id: "axe", query: "axe WCAG checks", reader: "internal", relevant: ["standards.accessibility"], kind: "exact" },
  { id: "who-changes-prices", query: "who is allowed to change base prices", reader: "internal", relevant: ["features.admin-pricing"], kind: "mixed" },
  { id: "filter-lots", query: "filter wholesale lots by brand and grade", reader: "internal", relevant: ["features.listings-page", "domain.wholesale-listings"], kind: "mixed" },
  { id: "migrations", query: "how schema changes and migrations are done", reader: "internal", relevant: ["architecture.data-model"], kind: "mixed" },
  { id: "recycle-minimum", query: "minimum payout and recycling", reader: "customer", relevant: ["support.faq-payouts", "support.faq-trade-in"], kind: "mixed" },
];

const STAGES = ["keyword", "vector", "hybrid", "reranked"] as const;
type Stage = (typeof STAGES)[number];

export type RetrievalCaseResult = {
  id: string;
  query: string;
  kind: RetrievalCase["kind"];
  reader: RetrievalCase["reader"];
  relevant: string[];
  top: Record<Stage, string[]>;
  recall5: Record<Stage, number>;
  rr: Record<Stage, number>;
  /** Access control: a customer query returned an internal document. Must always be false. */
  leaked: boolean;
};

export type RetrievalSummary = {
  cases: number;
  stages: { vector: boolean; rerank: boolean };
  "recall@5": Record<Stage, number>;
  mrr: Record<Stage, number>;
  byKind: Record<RetrievalCase["kind"], Record<Stage, number>>;
  leaks: number;
};

const mean = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 1000) / 1000 : 0);

export async function runRetrievalEval(db: Db, voyageKey: string | undefined, customerDocIds: Set<string>) {
  const results: RetrievalCaseResult[] = [];
  let stages = { vector: false, rerank: false };
  for (const c of RETRIEVAL_CASES) {
    const e = await explainSearch(db, c.query, { reader: c.reader, limit: 10, voyageKey });
    stages = { vector: stages.vector || e.stages.vector, rerank: stages.rerank || e.stages.rerank };
    const top: Record<Stage, string[]> = {
      keyword: rankedDocs(e.keyword.map((k) => k.id)),
      vector: rankedDocs(e.vector.map((v) => v.id)),
      hybrid: rankedDocs(e.fused.map((h) => h.id)),
      reranked: rankedDocs((e.stages.rerank ? e.final : e.fused).map((h) => h.id)),
    };
    const every = [...top.keyword, ...top.vector, ...top.hybrid, ...top.reranked];
    results.push({
      id: c.id,
      query: c.query,
      kind: c.kind,
      reader: c.reader,
      relevant: c.relevant,
      top: Object.fromEntries(STAGES.map((s) => [s, top[s].slice(0, 5)])) as Record<Stage, string[]>,
      recall5: Object.fromEntries(STAGES.map((s) => [s, recallAtK(top[s], c.relevant, 5)])) as Record<Stage, number>,
      rr: Object.fromEntries(STAGES.map((s) => [s, reciprocalRank(top[s], c.relevant)])) as Record<Stage, number>,
      leaked: c.reader === "customer" && every.some((d) => !customerDocIds.has(d)),
    });
  }
  const by = (pick: (r: RetrievalCaseResult) => number[], rows = results) => mean(rows.flatMap(pick));
  const summary: RetrievalSummary = {
    cases: results.length,
    stages,
    "recall@5": Object.fromEntries(STAGES.map((s) => [s, by((r) => [r.recall5[s]])])) as Record<Stage, number>,
    mrr: Object.fromEntries(STAGES.map((s) => [s, by((r) => [r.rr[s]])])) as Record<Stage, number>,
    byKind: Object.fromEntries(
      (["paraphrase", "exact", "mixed"] as const).map((k) => [
        k,
        Object.fromEntries(STAGES.map((s) => [s, by((r) => [r.recall5[s]], results.filter((r) => r.kind === k))])),
      ]),
    ) as RetrievalSummary["byKind"],
    leaks: results.filter((r) => r.leaked).length,
  };
  return { summary, results };
}
