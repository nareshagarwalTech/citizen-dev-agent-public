import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db/client";
import { feedback, feedbackGroups, type FeedbackGroupRow, type FeedbackRow } from "@/db/schema";
import type { Persona } from "@/lib/personas";
import { audit } from "./audit";
import { triageFeedback, type OpenGroup } from "./feedback-agent";
import { hasSecret, redactPii, scanInput } from "./input-scanner";
import { createRequest, UserError } from "./requests";

/**
 * Customer feedback, from the marketplace's "Send feedback" button to a request on the board:
 * receive (screen, store) → triage (AI tags + groups similar items) → the product owner turns a group into a request
 * or dismisses it. No model ever talks to the customer.
 */

export const feedbackInput = z.object({
  text: z.string().trim().min(10, { error: "Please write at least a sentence." }).max(2_000),
  page: z
    .string()
    .max(200)
    .regex(/^\/[A-Za-z0-9/_-]*$/)
    .catch("/"),
  kind: z.enum(["idea", "problem", "other"]).catch("other"),
  email: z.email().max(200).optional().catch(undefined),
});
export type FeedbackInput = z.input<typeof feedbackInput>;

/** Screens and stores one item. Secrets are refused (nothing stored); personal data in the text is redacted. */
export async function receiveFeedback(db: Db, input: FeedbackInput): Promise<FeedbackRow> {
  const parsed = feedbackInput.parse(input);
  const findings = scanInput(parsed.text);
  if (hasSecret(findings)) throw new UserError("Please don't include passwords or keys. Nothing was saved.");
  const [row] = await db
    .insert(feedback)
    .values({
      text: redactPii(parsed.text),
      page: parsed.page,
      kind: parsed.kind,
      contactEmail: parsed.email ?? null,
      flags: findings.filter((f) => f.kind !== "secret"),
    })
    .returning();
  return row;
}

/** Feedback items accepted today (UTC), for the daily cap. */
export async function feedbackToday(db: Db): Promise<number> {
  const start = new Date();
  start.setUTCHours(0, 0, 0, 0);
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(feedback).where(gte(feedback.at, start));
  return n;
}

/** Open groups with their item counts, most recently active first (what the triage agent may file into). */
export async function openGroups(db: Db, limit = 60): Promise<OpenGroup[]> {
  const rows = await db
    .select({ id: feedbackGroups.id, title: feedbackGroups.title, summary: feedbackGroups.summary, count: sql<number>`count(${feedback.id})::int` })
    .from(feedbackGroups)
    .leftJoin(feedback, eq(feedback.groupId, feedbackGroups.id))
    .where(eq(feedbackGroups.status, "open"))
    .groupBy(feedbackGroups.id)
    .orderBy(desc(feedbackGroups.updatedAt))
    .limit(limit);
  return rows;
}

/** A title from the customer's own words, for when there is no model to write one. */
export function fallbackTitle(text: string): string {
  const first = text.split(/(?<=[.!?])\s/)[0].trim();
  return first.length > 70 ? `${first.slice(0, 67)}…` : first;
}

/**
 * Tags the item and files it: into the open group the agent picked, or a new group. Without a model (or if the call
 * fails) the item gets a group of its own, so the product owner still sees it.
 */
export async function fileFeedback(db: Db, item: FeedbackRow): Promise<string> {
  let triage: Awaited<ReturnType<typeof triageFeedback>> = null;
  try {
    triage = await triageFeedback(db, item, await openGroups(db));
  } catch (error) {
    console.error(JSON.stringify({ level: "error", context: "feedback.triage", message: String(error) }));
  }
  let groupId = triage?.groupId ?? null;
  if (groupId) {
    await db.update(feedbackGroups).set({ updatedAt: new Date() }).where(eq(feedbackGroups.id, groupId));
  } else {
    const [g] = await db
      .insert(feedbackGroups)
      .values({ title: triage?.newGroupTitle || fallbackTitle(item.text), summary: triage?.tags.summary ?? "" })
      .returning({ id: feedbackGroups.id });
    groupId = g.id;
  }
  await db.update(feedback).set({ tags: triage?.tags ?? null, groupId }).where(eq(feedback.id, item.id));
  return groupId;
}

export type GroupView = FeedbackGroupRow & { items: FeedbackRow[]; lastAt: Date };

/** Groups with their items, filtered by status. Open groups sort by size, then by latest feedback. */
export async function listGroups(db: Db, status: FeedbackGroupRow["status"], limit = 100): Promise<GroupView[]> {
  const groups = await db.select().from(feedbackGroups).where(eq(feedbackGroups.status, status)).orderBy(desc(feedbackGroups.updatedAt)).limit(limit);
  if (!groups.length) return [];
  const items = await db
    .select()
    .from(feedback)
    .where(inArray(feedback.groupId, groups.map((g) => g.id)))
    .orderBy(desc(feedback.at));
  const views = groups.map((g) => {
    const mine = items.filter((i) => i.groupId === g.id);
    return { ...g, items: mine, lastAt: mine[0]?.at ?? g.updatedAt };
  });
  return status === "open" ? views.sort((a, b) => b.items.length - a.items.length || b.lastAt.getTime() - a.lastAt.getTime()) : views;
}

export async function groupCounts(db: Db): Promise<Record<FeedbackGroupRow["status"], number>> {
  const rows = await db.select({ status: feedbackGroups.status, n: sql<number>`count(*)::int` }).from(feedbackGroups).groupBy(feedbackGroups.status);
  const out = { open: 0, in_request: 0, dismissed: 0 };
  for (const r of rows) out[r.status] = r.n;
  return out;
}

/** The request text for a group: the need, how many customers raised it, and their words (personal data already removed). */
export function groupRequestText(group: Pick<FeedbackGroupRow, "title" | "summary">, items: Array<Pick<FeedbackRow, "text" | "page" | "kind">>): string {
  const n = items.length;
  const quotes = items
    .slice(0, 10)
    .map((i) => `- "${i.text.replace(/\s+/g, " ").slice(0, 400)}" (on ${i.page}, sent as ${i.kind})`)
    .join("\n");
  const more = n > 10 ? `\n…and ${n - 10} more.` : "";
  return `Customer feedback: ${group.title}\n\n${n} customer${n === 1 ? "" : "s"} sent feedback about this.${group.summary ? ` ${group.summary}` : ""}\n\nWhat they said:\n${quotes}${more}`;
}

async function openGroup(db: Db, id: string): Promise<GroupView> {
  const [g] = (await listGroups(db, "open", 500)).filter((x) => x.id === id);
  if (!g) throw new UserError("This feedback group is no longer open.");
  return g;
}

/** Product owner only: turns an open group into a board request (the story agent drafts it). */
export async function turnIntoRequest(db: Db, persona: Persona, groupId: string): Promise<string> {
  if (persona.role !== "product_owner") throw new UserError("Only the product owner turns customer feedback into requests.");
  const group = await openGroup(db, groupId);
  const request = await createRequest(db, persona, groupRequestText(group, group.items), "feedback");
  await db
    .update(feedbackGroups)
    .set({ status: "in_request", requestId: request.id, closedBy: persona.name, closedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(feedbackGroups.id, groupId), eq(feedbackGroups.status, "open")));
  await audit(db, persona.name, "feedback.request", request.id, { groupId, items: group.items.length });
  return request.id;
}

/** Product owner only: closes a group without a request, with a reason. */
export async function dismissGroup(db: Db, persona: Persona, groupId: string, note: string): Promise<void> {
  if (persona.role !== "product_owner") throw new UserError("Only the product owner dismisses customer feedback.");
  const reason = note.trim();
  if (reason.length < 3) throw new UserError("Say briefly why it's dismissed.");
  await openGroup(db, groupId);
  await db
    .update(feedbackGroups)
    .set({ status: "dismissed", closedBy: persona.name, closedNote: reason.slice(0, 500), closedAt: new Date(), updatedAt: new Date() })
    .where(eq(feedbackGroups.id, groupId));
  await audit(db, persona.name, "feedback.dismiss", undefined, { groupId, reason });
}

/** For the Ask chat: groups whose title, summary or feedback text mention the query, from the last `days` days. */
export async function searchFeedback(db: Db, query: string, days = 90, limit = 8) {
  const since = new Date(Date.now() - days * 86_400_000);
  const words = query.toLowerCase().split(/\W+/).filter((w) => w.length > 2);
  const groups = (await Promise.all((["open", "in_request", "dismissed"] as const).map((s) => listGroups(db, s, 200)))).flat();
  const scored = groups
    .map((g) => ({ g, items: g.items.filter((i) => i.at >= since) }))
    .filter(({ items }) => items.length)
    .map(({ g, items }) => {
      const hay = `${g.title} ${g.summary} ${items.map((i) => `${i.text} ${i.tags?.summary ?? ""} ${i.tags?.module ?? ""}`).join(" ")}`.toLowerCase();
      const score = words.length ? words.filter((w) => hay.includes(w)).length : 1;
      return { g, items, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || b.items.length - a.items.length);
  return scored.slice(0, limit).map(({ g, items }) => ({
    id: g.id,
    title: g.title,
    status: g.status,
    requestId: g.requestId,
    count: items.length,
    modules: [...new Set(items.map((i) => i.tags?.module).filter(Boolean))],
    types: [...new Set(items.map((i) => i.tags?.type).filter(Boolean))],
    lastAt: items[0].at.toISOString(),
    // Contact emails are never included: the agent only sees what customers wrote (already redacted).
    samples: items.slice(0, 3).map((i) => i.text.slice(0, 300)),
  }));
}
