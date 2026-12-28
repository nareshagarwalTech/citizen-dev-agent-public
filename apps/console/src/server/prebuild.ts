import { desc, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { runs, type RequestRow } from "@/db/schema";
import { getEnv } from "@/lib/env";
import { blocking, prebuildChecks, stoppedToAsk, type BuildTrigger, type ClaudeAnswer, type PrebuildCheck } from "@/lib/prebuild";
import { assertDailyBudget } from "./daily-budget";
import { listRequestEvents } from "./request-events";
import { UserError } from "./user-error";
import { ACTIVE_RUN_STATUSES } from "./runs";

type EventRow = Awaited<ReturnType<typeof listRequestEvents>>[number];
type RunRow = typeof runs.$inferSelect;

/** Every answer people gave to what stopped Claude, oldest first. */
export function claudeAnswers(events: EventRow[]): ClaudeAnswer[] {
  return events
    .filter((e) => e.action === "answered_claude" && e.note?.trim())
    .map((e) => ({ by: `${e.actor} (${e.role})`, text: e.note!.trim(), at: e.at.toISOString() }));
}

/** The answers as one block of the work item, so every later build has them, not only the next one. */
export function answersForClaude(answers: ClaudeAnswer[]): string | undefined {
  if (!answers.length) return undefined;
  return [
    "Answers from people to what stopped earlier builds. Treat them as part of the story (the latest wins where they differ):",
    ...answers.map((a) => `- ${a.by}: ${a.text}`),
  ].join("\n");
}

/** The pre-build checks for a request, from its events and builds. */
export function prebuildFor(row: RequestRow, trigger: BuildTrigger, events: EventRow[], builds: RunRow[], answerNow?: string): PrebuildCheck[] {
  const env = getEnv();
  // Newest first.
  const sorted = [...builds].sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
  const finished = sorted.filter((r) => !ACTIVE_RUN_STATUSES.includes(r.status));
  const last = finished[0];
  const stopText = [...events].reverse().find((e) => (e.toStatus === "escalated" || e.toStatus === "failed") && e.note)?.note ?? null;
  const lastStopped = last && last.status !== "pr_opened" && last.status !== "failed";
  let inARow = 0;
  for (const r of finished) {
    if (r.prUrl || r.status === "pr_opened") break;
    inARow++;
  }
  return prebuildChecks({
    trigger,
    story: row.story
      ? {
          title: row.story.title,
          userStory: row.story.userStory,
          background: row.story.background,
          testNotes: row.story.testNotes,
          acceptanceCriteria: row.story.acceptanceCriteria,
          riskTier: row.story.riskTier,
        }
      : null,
    storyKey: row.storyKey,
    hasPlan: !!row.plan,
    planApprovedBy: row.planApprovedBy ?? null,
    answers: claudeAnswers(events),
    answerNow,
    lastStop: lastStopped
      ? {
          question: stoppedToAsk(last.metrics?.agentStatus ?? (last.status === "needs_clarification" ? "needs_clarification" : null), stopText),
          at: (last.finishedAt ?? last.startedAt).toISOString(),
          text: stopText,
        }
      : null,
    activeBuilds: sorted.length - finished.length,
    stoppedInARow: inARow,
    spentUsd: builds.reduce((sum, r) => sum + (r.costUsd ?? 0), 0),
    buildCount: builds.length,
    runner: { mode: env.RUN_MODE, configured: env.RUN_MODE !== "github" || !!env.AGENT_GH_TOKEN, repo: env.GITHUB_REPO },
    budgetUsd: env.RUN_BUDGET_USD,
  });
}

/** Refuses to start a build while any check blocks it, saying which and why. */
export async function assertPrebuild(db: Db, row: RequestRow, trigger: BuildTrigger, answerNow?: string): Promise<PrebuildCheck[]> {
  await assertDailyBudget(db, "build");
  const [events, builds] = await Promise.all([listRequestEvents(db, row.id), db.select().from(runs).where(eq(runs.requestId, row.id)).orderBy(desc(runs.startedAt))]);
  const checks = prebuildFor(row, trigger, events, builds, answerNow);
  const bad = blocking(checks);
  if (bad.length) throw new UserError(`Claude can't start yet. ${bad.map((c) => `${c.label}: ${c.detail}`).join(" ")}`);
  return checks;
}
