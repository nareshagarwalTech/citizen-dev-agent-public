import { and, desc, eq, gte, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { chatGaps } from "@/db/schema";
import type { Persona } from "@/lib/personas";
import { audit } from "./audit";
import { createRequest, UserError } from "./requests";

/**
 * Knowledge gaps: questions the internal Ask chat could not answer from the knowledge base (it calls note_unanswered).
 * PII is redacted before storing. The Knowledge screen groups repeats so the team can see what the kb/ doesn't cover,
 * and turn a gap into a request to write the missing documentation. Older rows came from the retired customer chat.
 */

export type GapRow = typeof chatGaps.$inferSelect;
type Source = { id: string; title: string; heading: string };

export type GapGroup = {
  key: string;
  /** The most recent wording of the question. */
  question: string;
  /** Other wordings seen, newest first (up to 3). */
  variants: string[];
  count: number;
  firstAt: Date;
  lastAt: Date;
  kind: "no_answer" | "feature";
  featureRequest: string | null;
  answer: string;
  nearest: Source[];
  status: "open" | "sent" | "dismissed";
  requestId: string | null;
  dismissedBy: string | null;
};

/** "Doc › Heading", or just the doc when the section has no heading. */
export function sectionLabel(s: Source): string {
  return s.heading ? `${s.title} › ${s.heading}` : s.title;
}

/** Lower case, words only, so "Do I need to pay for shipping ?" and "do i need to pay for shipping" group together. */
export function questionKey(question: string): string {
  return question
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
}

export async function recordGap(
  db: Db,
  gap: { question: string; answer: string; featureRequest: string | null; nearest: Source[] },
): Promise<void> {
  const question = gap.question.trim().slice(0, 2_000);
  if (!question) return;
  await db.insert(chatGaps).values({
    question,
    questionKey: questionKey(question),
    answer: gap.answer.slice(0, 2_000),
    kind: gap.featureRequest ? "feature" : "no_answer",
    featureRequest: gap.featureRequest,
    nearest: gap.nearest.slice(0, 3),
  });
}

/** Groups rows (newest first) by question and by whether they are still open. Open groups sort by how often they were asked. */
export function groupGaps(rows: GapRow[]): GapGroup[] {
  const groups = new Map<string, GapGroup>();
  for (const r of [...rows].sort((a, b) => b.at.getTime() - a.at.getTime())) {
    const status: GapGroup["status"] = r.requestId ? "sent" : r.closedAt ? "dismissed" : "open";
    const id = `${status}:${status === "sent" ? r.requestId : ""}:${r.questionKey}`;
    const g = groups.get(id);
    if (!g) {
      groups.set(id, {
        key: r.questionKey,
        question: r.question,
        variants: [],
        count: 1,
        firstAt: r.at,
        lastAt: r.at,
        kind: r.kind,
        featureRequest: r.featureRequest,
        answer: r.answer,
        nearest: r.nearest,
        status,
        requestId: r.requestId,
        dismissedBy: r.dismissedBy,
      });
      continue;
    }
    g.count++;
    g.firstAt = r.at;
    if (r.kind === "feature" && g.kind !== "feature") {
      g.kind = "feature";
      g.featureRequest = r.featureRequest;
    }
    if (r.question !== g.question && !g.variants.includes(r.question) && g.variants.length < 3) g.variants.push(r.question);
  }
  const order = { open: 0, sent: 1, dismissed: 2 } as const;
  return [...groups.values()].sort(
    (a, b) => order[a.status] - order[b.status] || b.count - a.count || b.lastAt.getTime() - a.lastAt.getTime(),
  );
}

/** Gaps from the last `days` days, grouped. */
export async function listGapGroups(db: Db, days = 90): Promise<GapGroup[]> {
  const since = new Date(Date.now() - days * 86_400_000);
  const rows = await db.select().from(chatGaps).where(gte(chatGaps.at, since)).orderBy(desc(chatGaps.at)).limit(1_000);
  return groupGaps(rows);
}

async function openRows(db: Db, key: string): Promise<GapRow[]> {
  return db
    .select()
    .from(chatGaps)
    .where(and(eq(chatGaps.questionKey, key), isNull(chatGaps.closedAt)))
    .orderBy(desc(chatGaps.at));
}

/** The request text for a gap: what customers asked, how often, and what to add so the chat can answer next time. */
export function gapRequestText(group: Pick<GapGroup, "question" | "variants" | "count" | "kind" | "featureRequest" | "nearest">): string {
  const asked = [group.question, ...group.variants].map((q) => `- "${q}"`).join("\n");
  const times = group.count === 1 ? "once" : `${group.count} times`;
  const nearest = group.nearest.length
    ? `\n\nThe closest help sections it found, which did not answer it: ${group.nearest.map(sectionLabel).join("; ")}.`
    : "";
  if (group.kind === "feature" && group.featureRequest) {
    return `Customers asked the help chat for something ABC Co doesn't offer yet (${times}): ${group.featureRequest}\n\nWhat they asked:\n${asked}${nearest}`;
  }
  return `The Ask chat could not answer this question from the knowledge base (asked ${times}):\n${asked}\n\nAdd or update the kb/ document that answers it (a feature doc, a business rule in kb/domain/, or a support article if customers need it too), so Ask can answer next time. If the answer is a policy, confirm it with the owner before publishing.${nearest}`;
}

/** Turns an open gap into a board request (the story agent drafts it) and links every open row of the group to it. */
export async function fixGap(db: Db, persona: Persona, key: string): Promise<string> {
  const rows = await openRows(db, key);
  if (!rows.length) throw new UserError("This question is no longer open.");
  const [group] = groupGaps(rows);
  const request = await createRequest(db, persona, gapRequestText(group), "chat-gap");
  await db
    .update(chatGaps)
    .set({ requestId: request.id, closedAt: new Date() })
    .where(and(eq(chatGaps.questionKey, key), isNull(chatGaps.closedAt)));
  await audit(db, persona.name, "chat_gap.request", request.id, { key, count: rows.length });
  return request.id;
}

/** Closes an open gap without a request (off-topic, a test, or already covered). */
export async function dismissGap(db: Db, persona: Persona, key: string): Promise<void> {
  await db
    .update(chatGaps)
    .set({ dismissedBy: persona.name, closedAt: new Date() })
    .where(and(eq(chatGaps.questionKey, key), isNull(chatGaps.closedAt)));
  await audit(db, persona.name, "chat_gap.dismiss", undefined, { key });
}
