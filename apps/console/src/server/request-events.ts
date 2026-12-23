import { asc, eq } from "drizzle-orm";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";
import type { Db } from "@/db/client";
import { requestEvents, requests, type RequestRow } from "@/db/schema";
import { ROLE_LABEL, type Persona } from "@/lib/personas";
import { STATUS_LABEL, stageOf, type RequestStatus } from "@/lib/workflow";
import { audit } from "./audit";
import { getTracker, type TrackerStatus } from "./tracker";

/** Who did something: a persona, Claude, or the board/GitHub. */
export type Actor = { name: string; role: string };

export const CLAUDE: Actor = { name: "Claude", role: "agent" };
export const GITHUB: Actor = { name: "GitHub", role: "system" };

export function personaActor(p: Persona): Actor {
  return { name: p.name, role: p.role };
}

export function actorText(a: Actor): string {
  if (a.role === "agent" || a.role === "system") return a.name;
  return `${a.name} (${ROLE_LABEL[a.role as keyof typeof ROLE_LABEL] ?? a.role})`;
}

/** Records a decision or note on the request's timeline without moving it. */
export async function logEvent(db: Db, requestId: string, actor: Actor, action: string, note?: string) {
  await db.insert(requestEvents).values({ requestId, actor: actor.name, role: actor.role, action, note: note ?? null });
}

/**
 * Moves a request to a new stage: the row, its timeline, the audit log, and the GitHub issue's label and a comment.
 * Board updates are best effort: the console is the record, the board mirrors it.
 */
export async function setStage(
  db: Db,
  row: RequestRow,
  to: RequestStatus,
  actor: Actor,
  action: string,
  opts: { note?: string; set?: PgUpdateSetSource<typeof requests>; comment?: string } = {},
): Promise<RequestRow> {
  const [updated] = await db
    .update(requests)
    .set({ ...opts.set, status: to, updatedAt: new Date() })
    .where(eq(requests.id, row.id))
    .returning();
  await db.insert(requestEvents).values({
    requestId: row.id,
    actor: actor.name,
    role: actor.role,
    action,
    fromStatus: row.status,
    toStatus: to,
    note: opts.note ?? null,
  });
  await audit(db, actorText(actor), `request.${action}`, row.id, { from: row.status, to, note: opts.note });

  const key = updated.storyKey;
  const tracker = getTracker();
  if (key && tracker.kind !== "local") {
    if (STATUS_LABEL[to]) await tracker.setStatus(key, to as TrackerStatus).catch(() => undefined);
    if (to !== row.status || opts.comment) {
      const from = stageOf(row.status)?.label ?? row.status;
      const next = stageOf(to)?.label ?? to;
      const text = [
        `**${from} → ${next}**: ${action.replace(/_/g, " ")} by ${actorText(actor)}.`,
        opts.note ? `> ${opts.note}` : "",
        opts.comment ?? "",
      ]
        .filter(Boolean)
        .join("\n\n");
      await tracker.comment(key, text).catch(() => undefined);
    }
  }
  return updated;
}

export async function listRequestEvents(db: Db, requestId: string) {
  return db.select().from(requestEvents).where(eq(requestEvents.requestId, requestId)).orderBy(asc(requestEvents.id));
}
