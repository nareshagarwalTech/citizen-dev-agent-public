import { and, gte, inArray, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { llmCalls, runs } from "@/db/schema";
import { getEnv } from "@/lib/env";
import { UserError } from "./user-error";

/** Midnight in the time zone the console shows. */
const TODAY = sql`date_trunc('day', now() at time zone 'America/Chicago') at time zone 'America/Chicago'`;

export type DailyBudget = {
  limitUsd: number;
  /** Every recorded model call today, plus builds that finished or started today. */
  spentUsd: number;
  /** Set aside for builds still running: they report their cost at the end, so each counts at its full budget. */
  reservedUsd: number;
};

export async function dailyBudget(db: Db): Promise<DailyBudget> {
  const env = getEnv();
  const [[calls], [built], [active]] = await Promise.all([
    db.select({ usd: sql<number>`coalesce(sum(${llmCalls.costUsd}), 0)::float8` }).from(llmCalls).where(gte(llmCalls.at, TODAY)),
    db.select({ usd: sql<number>`coalesce(sum(${runs.costUsd}), 0)::float8` }).from(runs).where(gte(sql`coalesce(${runs.finishedAt}, ${runs.startedAt})`, TODAY)),
    // A build job ends within 45 minutes, so an older "running" one is stuck and must not hold the budget.
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(runs)
      .where(and(inArray(runs.status, ["queued", "running"]), gte(runs.startedAt, sql`now() - interval '1 hour'`))),
  ]);
  return { limitUsd: env.DAILY_BUDGET_USD, spentUsd: Number(calls.usd) + Number(built.usd), reservedUsd: Number(active.n) * env.RUN_BUDGET_USD };
}

/**
 * Refuses to start work once today's spending reaches the limit. Checked before every agent's model call and before
 * every build. Work that has already started is left to finish, so a day can end a little over.
 */
export async function assertDailyBudget(db: Db, work: "model" | "build" = "model"): Promise<void> {
  const { limitUsd, spentUsd, reservedUsd } = await dailyBudget(db);
  if (spentUsd >= limitUsd) {
    throw new UserError(`Claude is paused until midnight Central time: today's $${limitUsd} spending limit is reached. Nothing was started, so please try again tomorrow.`);
  }
  if (work === "build" && spentUsd + reservedUsd >= limitUsd) {
    throw new UserError(`Claude can't start another build yet: the builds running now could use up today's $${limitUsd} spending limit. Try again when one finishes.`);
  }
}
