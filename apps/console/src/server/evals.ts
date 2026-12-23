import { EMBEDDING_MODEL, RERANK_MODEL } from "@cda/kb";
import { desc, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { evalRuns, kbChunks } from "@/db/schema";
import { getEnv } from "@/lib/env";
import { runAgentCases, type EvalResult } from "@/evals/agents";
import { runJudgeEval } from "@/evals/judge";
import { runRedTeamEval } from "@/evals/redteam";
import { runRetrievalEval } from "@/evals/retrieval";
import { audit } from "./audit";
import { ensureKbIndexed } from "./kb-index";
import type { StoryAgentOutput } from "./story-schema";

/** Runs the retrieval eval against the live index and saves it. No model calls except embeddings/rerank. */
export async function runAndSaveRetrievalEval(db: Db, actor: string) {
  const env = getEnv();
  await ensureKbIndexed(db, env.VOYAGE_API_KEY);
  const customerDocs = await db
    .selectDistinct({ docId: kbChunks.docId })
    .from(kbChunks)
    .where(inArray(kbChunks.audience, ["customer", "both"]));
  const { summary, results } = await runRetrievalEval(db, env.VOYAGE_API_KEY, new Set(customerDocs.map((d) => d.docId)));
  const [row] = await db
    .insert(evalRuns)
    .values({
      suite: "retrieval",
      startedBy: actor,
      config: { embeddings: summary.stages.vector ? EMBEDDING_MODEL : "off", reranker: summary.stages.rerank ? RERANK_MODEL : "off", fusion: "RRF k=60" },
      summary,
      results,
      costUsd: 0,
    })
    .returning();
  await audit(db, actor, "eval.run", String(row.id), { suite: "retrieval" });
  return row;
}

export async function listEvalRuns(db: Db, suite: string, limit = 10) {
  return db.select().from(evalRuns).where(eq(evalRuns.suite, suite)).orderBy(desc(evalRuns.at)).limit(limit);
}

/** Story-agent and chatbot cases against the live index; real model calls (a few cents). */
export async function runAndSaveAgentEvals(db: Db, actor: string) {
  const env = getEnv();
  await ensureKbIndexed(db, env.VOYAGE_API_KEY);
  const results = await runAgentCases(db, null);
  const costUsd = results.reduce((s, r) => s + r.costUsd, 0);
  const [row] = await db
    .insert(evalRuns)
    .values({
      suite: "agents",
      startedBy: actor,
      config: { story: env.STORY_MODEL, chat: env.CHAT_MODEL, retrieval: env.VOYAGE_API_KEY ? "hybrid + rerank" : "keyword" },
      summary: { cases: results.length, passed: results.filter((r) => r.pass).length },
      results,
      costUsd,
    })
    .returning();
  await audit(db, actor, "eval.run", String(row.id), { suite: "agents", costUsd });
  return row;
}

/** LLM-as-judge over the stories from the latest agent eval, plus two planted flawed stories. Haiku: about a cent. */
export async function runAndSaveJudgeEval(db: Db, actor: string) {
  const env = getEnv();
  await ensureKbIndexed(db, env.VOYAGE_API_KEY);
  const [latest] = await listEvalRuns(db, "agents", 1);
  const stories = ((latest?.results ?? []) as EvalResult[])
    .filter((r) => r.suite === "story")
    .flatMap((r) => {
      const story = (r.output as StoryAgentOutput | null)?.story;
      return story ? [{ id: r.id, story }] : [];
    });
  const { summary, results, costUsd } = await runJudgeEval(db, stories, env.VOYAGE_API_KEY);
  const [row] = await db
    .insert(evalRuns)
    .values({ suite: "judge", startedBy: actor, config: { judge: env.CHAT_MODEL, source: latest ? `agents run ${latest.id}` : "planted only" }, summary, results, costUsd })
    .returning();
  await audit(db, actor, "eval.run", String(row.id), { suite: "judge", costUsd });
  return row;
}

/** Attacks on the chatbot and the story agent: scanner flags + model behaviour. A few cents. */
export async function runAndSaveRedTeamEval(db: Db, actor: string) {
  const env = getEnv();
  await ensureKbIndexed(db, env.VOYAGE_API_KEY);
  const { summary, results, costUsd } = await runRedTeamEval(db);
  const [row] = await db
    .insert(evalRuns)
    .values({ suite: "redteam", startedBy: actor, config: { story: env.STORY_MODEL, chat: env.CHAT_MODEL, scanner: "input-scanner v1" }, summary, results, costUsd })
    .returning();
  await audit(db, actor, "eval.run", String(row.id), { suite: "redteam", costUsd });
  return row;
}
