import { eq } from "drizzle-orm";
import { connection } from "next/server";
import { getDb } from "@/db/client";
import { runs } from "@/db/schema";
import { currentUser } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { constantTimeEqual } from "@/lib/session";
import { ACTIVE_RUN_STATUSES, listRunEvents, recordEvent, refreshActionsRun } from "@/server/runs";

/** The runner posts each event here (bearer token). */
export async function POST(request: Request, ctx: RouteContext<"/api/runs/[id]/events">) {
  await connection();
  const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!constantTimeEqual(token, getEnv().RUNNER_CALLBACK_TOKEN)) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const event = await request.json().catch(() => null);
  if (!event || typeof event.type !== "string" || typeof event.at !== "string") {
    return Response.json({ error: "invalid event" }, { status: 400 });
  }
  try {
    await recordEvent(await getDb(), id, event);
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "failed" }, { status: 404 });
  }
  return Response.json({ ok: true });
}

/** The live trace polls this (signed-in users). */
export async function GET(request: Request, ctx: RouteContext<"/api/runs/[id]/events">) {
  await connection();
  if (!(await currentUser())) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const after = Number(new URL(request.url).searchParams.get("after") ?? 0) || 0;
  const db = await getDb();
  let [run] = await db.select().from(runs).where(eq(runs.id, id));
  if (!run) return Response.json({ error: "not found" }, { status: 404 });
  if (run.mode === "github" && ACTIVE_RUN_STATUSES.includes(run.status)) {
    await refreshActionsRun(db, id).catch(() => undefined);
    [run] = await db.select().from(runs).where(eq(runs.id, id));
  }
  const events = await listRunEvents(db, id, after);
  return Response.json({
    run: { status: run.status, costUsd: run.costUsd, turns: run.turns, prUrl: run.prUrl },
    events: events.map((e) => ({ id: e.id, ...e.event })),
  });
}
