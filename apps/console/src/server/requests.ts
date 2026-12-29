import { and, desc, eq, isNotNull, isNull, like, notExists, sql } from "drizzle-orm";
import { assertDailyBudget } from "./daily-budget";
import { note, step, withPrefix } from "./live";
import { z } from "zod";
import { workItemSchema } from "@cda/runner/schemas";
import type { Db } from "@/db/client";
import { requests, runs, type RequestRow } from "@/db/schema";
import { PERSONAS, type Persona } from "@/lib/personas";
import { APPROVAL_RULES, afterStoryApproval, check, pendingSignoff, type Action } from "@/lib/workflow";
import { mergePullRequest, prState, rerunFailedChecks } from "./github";
import { withRequest } from "./llm";
import { critiqueStory } from "./critic-agent";
import { critiqueIssues, issueText } from "./critic-schema";
import { draftMockup } from "./mockup-agent";
import { draftPlan, planToText } from "./plan-agent";
import { hasSecret, redactPii, scanInput, type Finding } from "./input-scanner";
import { CLAUDE, GITHUB, actorText, logEvent, personaActor, setStage } from "./request-events";

const SCANNER = { name: "Input scanner", role: "system" };
import { audit } from "./audit";
import { PO_NOTE, buildInProgress, startRun, storyWorkItem } from "./runs";
import { answersForClaude, assertPrebuild, claudeAnswers } from "./prebuild";
import { prebuildQuestions, questionsNote } from "@/lib/build-questions";
import { listRequestEvents } from "./request-events";
import { draftStory } from "./story-agent";
import { getTracker } from "./tracker";
import { searchKb } from "./kb-index";
import { getEnv } from "@/lib/env";

export { UserError } from "./user-error";
import { UserError } from "./user-error";

export const newRequestInput = z.object({
  text: z.string().trim().min(15, { error: "Describe the change in a sentence or two." }).max(4_000),
});

export async function getRequest(db: Db, id: string): Promise<RequestRow | null> {
  if (!z.uuid().safeParse(id).success) return null;
  const [row] = await db.select().from(requests).where(eq(requests.id, id));
  return row ?? null;
}

/** The requests a request was split into (for the original), in part order, without deleted ones. */
export async function splitParts(db: Db, originalId: string): Promise<RequestRow[]> {
  const rows = await db.select().from(requests).where(and(eq(requests.splitFrom, originalId), isNull(requests.deletedAt)));
  return rows.toSorted((a, b) => (a.splitPart?.index ?? 0) - (b.splitPart?.index ?? 0));
}

/** The latest requests. Deleted ones are only in listDeleted. */
export async function listRequests(db: Db) {
  return db.select().from(requests).where(isNull(requests.deletedAt)).orderBy(desc(requests.updatedAt)).limit(100);
}

export async function listDeleted(db: Db) {
  return db.select().from(requests).where(isNotNull(requests.deletedAt)).orderBy(desc(requests.deletedAt)).limit(100);
}

export function subject(r: RequestRow) {
  return {
    status: r.status,
    requester: r.requester,
    storyKey: r.storyKey,
    hasStory: !!r.story,
    hasPr: !!r.prUrl,
    signoffPending: pendingSignoff(r.signoff),
    deleted: !!r.deletedAt,
  };
}

/** Loads the request and enforces the workflow rule for this persona and action. */
async function guarded(db: Db, persona: Persona, action: Action, id: string): Promise<RequestRow> {
  const row = await getRequest(db, id);
  if (!row) throw new UserError("Request not found.");
  const verdict = check(persona, action, subject(row));
  if (!verdict.ok) throw new UserError(verdict.reason);
  return row;
}

// ---------------------------------------------------------------------------- intake

/** Creates the request and runs the story agent on it. */
/** Scans text before any model or the database sees it: refuses secrets, redacts personal data, flags injection. */
function screen(text: string): { text: string; flags: Finding[] } {
  const findings = scanInput(text);
  if (hasSecret(findings)) {
    throw new UserError("This looks like it contains a password, key or token. Remove it and try again; nothing was saved.");
  }
  return { text: redactPii(text), flags: findings.filter((f) => f.kind !== "secret") };
}

/**
 * Screens what people write after the request itself: notes, answers, bug reports and change requests. They reach the
 * agents too, in the evidence or the build's work item. Secrets are refused, personal data is hidden, and text that
 * looks like instructions to an agent is flagged on the request, as it is when a request is created.
 */
async function screenNote<T extends string | undefined>(db: Db, row: RequestRow, text: T): Promise<T> {
  if (!text?.trim()) return text;
  const { text: clean, flags } = screen(text);
  const injection = flags.filter((f) => f.kind === "injection");
  if (injection.length) {
    row.flags = [...row.flags, ...injection];
    await db.update(requests).set({ flags: row.flags }).where(eq(requests.id, row.id));
    await logEvent(db, row.id, SCANNER, "flagged_input", injection.map((f) => `${f.rule}: “${f.excerpt}”`).join("\n"));
  }
  return clean as T;
}

/** What the input scanner did, for the live steps: "clean", or what it hid or flagged. */
function scanDetail(original: string, r: { text: string; flags: Array<{ kind: string }> }): string {
  const hidden = original === r.text ? 0 : (r.text.match(/\[[\w -]+ removed\]/g)?.length ?? 1);
  const injection = r.flags.filter((f) => f.kind === "injection").length;
  const parts = [hidden ? `${hidden} personal detail${hidden === 1 ? "" : "s"} hidden` : "", injection ? `${injection} injection pattern${injection === 1 ? "" : "s"} flagged for review` : ""].filter(Boolean);
  return parts.length ? parts.join(" · ") : "Clean: no secrets, personal data or injection";
}

export async function createRequest(
  db: Db,
  persona: Persona,
  text: string,
  source = "console",
  split?: { from: string; index: number; of: number; title: string },
): Promise<RequestRow> {
  const { text: parsed } = newRequestInput.parse({ text });
  const { text: clean, flags } = await step(
    "Scanning the request for secrets, personal data and prompt injection",
    async () => screen(parsed),
    (r) => scanDetail(parsed, r),
  );
  const [row] = await step("Saving the request to the board", () => db
      .insert(requests)
      .values({ requester: persona.name, text: clean, source, flags, ...(split ? { splitFrom: split.from, splitPart: { index: split.index, of: split.of, title: split.title } } : {}) })
      .returning(),
  );
  await logEvent(db, row.id, personaActor(persona), "submitted");
  const injection = flags.filter((f) => f.kind === "injection");
  if (injection.length) {
    await logEvent(db, row.id, SCANNER, "flagged_input", injection.map((f) => `${f.rule}: “${f.excerpt}”`).join("\n"));
  }
  return redraft(db, row);
}

export async function answerQuestions(db: Db, persona: Persona, id: string, answers: Array<{ question: string; answer: string }>) {
  const row = await guarded(db, persona, "answer", id);
  const screened = answers.filter((a) => a.answer.trim()).map((a) => ({ question: screen(a.question).text, ...screen(a.answer) }));
  const given = screened.map((a) => ({ question: a.question, answer: a.text }));
  const newFlags = screened.flatMap((a) => a.flags.filter((f) => f.kind === "injection"));
  if (newFlags.length) {
    await db.update(requests).set({ flags: [...row.flags, ...newFlags] }).where(eq(requests.id, row.id));
    await logEvent(db, row.id, SCANNER, "flagged_input", newFlags.map((f) => `${f.rule}: “${f.excerpt}”`).join("\n"));
  }
  const updated = await setStage(db, row, "drafting", personaActor(persona), "answered", {
    set: { answers: [...row.answers, ...given] },
    note: given.map((a) => `${a.question} → ${a.answer}`).join("\n"),
  });
  return redraft(db, updated);
}

export async function regenerate(db: Db, persona: Persona, id: string) {
  const row = await guarded(db, persona, "redraft", id);
  await logEvent(db, id, personaActor(persona), "asked_for_redraft");
  return redraft(db, row);
}

/** Story review: Claude redrafts the story applying the reviewer agent's fixes, and the reviewer checks it again. */
export async function redraftWithFixes(db: Db, persona: Persona, id: string) {
  const row = await guarded(db, persona, "redraft", id);
  const fixes = row.critique ? critiqueIssues(row.critique).map(issueText) : [];
  if (!fixes.length) throw new UserError("The reviewer agent listed nothing to fix.");
  await logEvent(db, id, personaActor(persona), "asked_for_redraft", `Apply the reviewer's ${fixes.length} fix${fixes.length === 1 ? "" : "es"}`);
  return redraft(db, row, undefined, fixes);
}

/** Runs the reviewer agent again on the current story (the story itself is unchanged), e.g. to get its reasons per score. */
export async function recheckStory(db: Db, persona: Persona, id: string) {
  const row = await guarded(db, persona, "redraft", id);
  if (!row.story) throw new UserError("There is no story to review yet.");
  const story = row.story;
  const env = getEnv();
  const knowledge = await step("Finding the knowledge sections the story relies on", () =>
    searchKb(db, `${story.title} ${story.userStory}`, { reader: "internal", limit: 8, voyageKey: env.VOYAGE_API_KEY }),
  );
  const critique = await critiqueStory(db, story, knowledge, requestWords(row));
  await step("Saving the review", () => db.update(requests).set({ critique }).where(eq(requests.id, id)));
  await logEvent(
    db,
    id,
    { name: "Reviewer agent", role: "agent" },
    "reviewed_story",
    `${critique.verdict === "ready" ? "Ready" : "Needs work"} · testable ${critique.scores.testable}/5, scoped ${critique.scores.scoped}/5, grounded ${critique.scores.grounded}/5, risk ${critique.scores.risk}/5`,
  );
}

/** The requester's own words for the reviewer agent: the request and their answers to Claude's questions. */
function requestWords(row: RequestRow): string {
  return [row.text, ...row.answers.filter((a) => a.question !== PO_NOTE).map((a) => `Q: ${a.question}\nA: ${a.answer}`)].join("\n");
}

function redraft(db: Db, row: RequestRow, feedback?: string, fixes?: string[]): Promise<RequestRow> {
  return withRequest(row.id, () => redraftFor(db, row, feedback, fixes));
}

async function redraftFor(db: Db, row: RequestRow, feedback?: string, fixes?: string[]): Promise<RequestRow> {
  try {
    const result = await draftStory(db, { text: row.text, answers: row.answers, revise: fixes?.length && row.story ? { story: row.story, fixes } : undefined });
    const concerns = [
      ...result.output.concerns,
      ...(result.unknownKbRefs.length ? [`Removed references to unknown KB documents: ${result.unknownKbRefs.join(", ")}`] : []),
    ];
    const asks = result.output.kind === "questions";
    // In parallel, best effort: the reviewer agent critiques the draft (generator → critic) and the mockup agent
    // shows the requester what the changed screen could look like before anyone approves it.
    const story = result.output.story;
    const [critique, mockup] =
      !asks && story
        ? await Promise.all([
            critiqueStory(db, story, result.kbContext, requestWords(row)).catch(() => null),
            draftMockup(db, { story, requestText: row.text, revision: (row.mockup?.revision ?? 0) + 1, feedback }).catch(() => null),
          ])
        : [null, null];
    if (critique) {
      await logEvent(
        db,
        row.id,
        { name: "Reviewer agent", role: "agent" },
        "reviewed_story",
        `${critique.verdict === "ready" ? "Ready" : "Needs work"} · testable ${critique.scores.testable}/5, scoped ${critique.scores.scoped}/5, grounded ${critique.scores.grounded}/5, risk ${critique.scores.risk}/5`,
      );
    }
    if (mockup) {
      await logEvent(db, row.id, { name: "Mockup agent", role: "agent" }, "drafted_preview", `${mockup.screenTitle} (revision ${mockup.revision})`);
    } else if (story) {
      concerns.push("A preview of the screen couldn't be generated; the story goes straight to review.");
    }
    const next = asks ? "questions" : mockup ? "preview" : "story_review";
    note(`Moving the request to ${asks ? "Questions for you" : mockup ? "Preview" : "Story review"}`);
    return setStage(db, row, next, CLAUDE, asks ? "asked_questions" : "drafted_story", {
      note: asks ? result.output.questions.map((q) => q.question).join("\n") : `Risk ${result.output.story?.riskTier}: ${result.output.story?.riskReason}`,
      set: {
        story: result.output.story,
        questions: result.output.questions,
        assessment: result.output.assessment,
        concerns,
        kbContext: result.kbContext.map((h) => h.id),
        retrieval: result.retrieval,
        critique,
        ...(mockup ? { mockup } : {}),
        storyCostUsd: sql`${requests.storyCostUsd} + ${result.costUsd + (critique?.costUsd ?? 0) + (mockup?.costUsd ?? 0)}`,
      },
    });
  } catch (error) {
    return setStage(db, row, "failed", CLAUDE, "drafting_failed", { set: { concerns: [errorText(error)] }, note: errorText(error) });
  }
}

/**
 * Deletes a story at any stage: it leaves every list and nothing more can happen to it until it is restored. Its
 * status, history, builds and costs stay, so restoring puts it back where it was and spending totals don't drop.
 * The board's issue, the pull request and merged code are left alone.
 */
export async function deleteRequest(db: Db, persona: Persona, id: string, note?: string): Promise<void> {
  const row = await guarded(db, persona, "delete", id);
  const reason = (await screenNote(db, row, note))?.trim() || undefined;
  // One statement, so a second click can't delete it twice and a build that has just started is seen.
  const [deleted] = await db
    .update(requests)
    .set({ deletedAt: new Date(), deletedBy: persona.name })
    .where(and(eq(requests.id, id), isNull(requests.deletedAt), notExists(db.select({ id: runs.id }).from(runs).where(and(eq(runs.requestId, id), buildInProgress)))))
    .returning();
  if (!deleted) {
    if ((await getRequest(db, id))?.deletedAt) return;
    throw new UserError("Claude is building this story right now. Delete it when the build finishes.");
  }
  await recordRemoval(db, row, persona, "deleted", reason);
}

/** Puts a deleted story back at the stage it was in. */
export async function restoreRequest(db: Db, persona: Persona, id: string): Promise<void> {
  const row = await guarded(db, persona, "restore", id);
  await db.update(requests).set({ deletedAt: null, deletedBy: null }).where(eq(requests.id, id));
  await recordRemoval(db, row, persona, "restored");
}

/** Deleting and restoring on the timeline, in the audit log and on the board's issue (best effort, like setStage). */
async function recordRemoval(db: Db, row: RequestRow, persona: Persona, action: "deleted" | "restored", reason?: string) {
  const actor = personaActor(persona);
  await logEvent(db, row.id, actor, action, reason);
  await audit(db, actorText(actor), `request.${action}`, row.id, { status: row.status, note: reason });
  const tracker = getTracker();
  if (!row.storyKey || tracker.kind === "local") return;
  const what =
    action === "deleted"
      ? `**Deleted in the console** by ${actorText(actor)}. This issue and any pull request were left as they are.`
      : `**Restored in the console** by ${actorText(actor)}.`;
  await tracker.comment(row.storyKey, reason ? `${what}\n\n> ${reason}` : what).catch(() => undefined);
}

/**
 * Splits a request into the smaller requests the story agent suggested: each becomes its own request (drafted in
 * parallel, keeping the original requester), and the original is discarded with a note linking them.
 */
export async function splitRequest(db: Db, persona: Persona, id: string): Promise<string[]> {
  const row = await guarded(db, persona, "split", id);
  const parts = row.assessment?.suggestedSplit ?? [];
  if (parts.length < 2) throw new UserError("Claude didn't suggest a split for this request.");
  const asRequester: Persona = { ...persona, name: row.requester };
  const title = row.story?.title ?? row.text.slice(0, 80);
  const created = await Promise.allSettled(
    parts.map((part, i) =>
      withPrefix(`Part ${i + 1} of ${parts.length} · `, () => createRequest(db, asRequester, `${part.request}\n\n(Part ${i + 1} of ${parts.length} of "${title}", split by ${persona.name}: ${part.title}.)`, "split", {
        from: row.id,
        index: i + 1,
        of: parts.length,
        title: part.title,
      }),
    ),
    ),
  );
  const ids = created.flatMap((c) => (c.status === "fulfilled" ? [c.value.id] : []));
  if (!ids.length) throw new UserError("Splitting failed. Try again.");
  await setStage(db, row, "discarded", personaActor(persona), "split", {
    note: `Split into ${ids.length} requests: ${parts.map((p) => p.title).join("; ")}`,
  });
  return ids;
}

// ---------------------------------------------------------------------------- preview

/** "Looks right": the story and its preview go to the product owner. */
export async function acceptPreview(db: Db, persona: Persona, id: string, note?: string) {
  const row = await guarded(db, persona, "accept_preview", id);
  note = await screenNote(db, row, note);
  return setStage(db, row, "story_review", personaActor(persona), "accepted_preview", { note });
}

/** "Not quite": the requester's feedback goes back to Claude, which redrafts the story and the preview. */
export async function revisePreview(db: Db, persona: Persona, id: string, feedback: string) {
  if (feedback.trim().length < 5) throw new UserError("Say what should be different.");
  const row = await guarded(db, persona, "revise_preview", id);
  const clean = await screenNote(db, row, feedback);
  const updated = await setStage(db, row, "drafting", personaActor(persona), "asked_for_changes", {
    note: clean,
    set: { answers: [...row.answers, { question: "Feedback on the preview", answer: clean }] },
  });
  return redraft(db, updated, clean);
}

const PORTAL_NOTE = /\s*\(Asked from the staff portal screen \/admin[a-z0-9/-]*\.\)\s*$/;

/** The request text without the "(Asked from the staff portal screen …)" note the console adds, for editing. */
export function editableText(text: string): string {
  return text.replace(PORTAL_NOTE, "");
}

/**
 * "Edit my request": the requester rewrites what they asked for (while Claude is asking questions or showing the
 * preview) and resends it. Earlier answers and the old story are dropped: it is drafted fresh from the new text.
 */
export async function editRequest(db: Db, persona: Persona, id: string, text: string) {
  const { text: parsed } = newRequestInput.parse({ text });
  const current = await getRequest(db, id);
  if (!current) throw new UserError("Request not found.");
  if (current.status !== "questions" && current.status !== "preview") {
    throw new UserError("The request can only be edited while Claude is asking questions or showing the preview.");
  }
  const row = await guarded(db, persona, current.status === "questions" ? "answer" : "revise_preview", id);
  // Keep where it was asked from (the mockup agent uses it to pick the screen); the requester only edits their words.
  const note = row.text.match(PORTAL_NOTE)?.[0].trim();
  const screened = screen(editableText(parsed).trim());
  const clean = note ? `${screened.text}\n\n${note}` : screened.text;
  const flags = screened.flags;
  const injection = flags.filter((f) => f.kind === "injection");
  if (injection.length) {
    await logEvent(db, row.id, SCANNER, "flagged_input", injection.map((f) => `${f.rule}: “${f.excerpt}”`).join("\n"));
  }
  const updated = await setStage(db, row, "drafting", personaActor(persona), "edited_request", {
    note: clean,
    set: { text: clean, flags: [...row.flags, ...injection], answers: [], questions: [], story: null, critique: null },
  });
  return redraft(db, updated, "The requester rewrote the request; draw the screen for the new story.");
}

/** "Redraw the preview": same story, a fresh mockup (optionally with a hint), for when only the picture is off. */
export async function redrawPreview(db: Db, persona: Persona, id: string, hint?: string) {
  const row = await guarded(db, persona, "revise_preview", id);
  if (!row.story) throw new UserError("There is no story to draw yet.");
  const screened = (await screenNote(db, row, hint?.trim())) || undefined;
  const mockup = await draftMockup(db, {
    story: row.story,
    requestText: row.text,
    revision: (row.mockup?.revision ?? 0) + 1,
    feedback: screened,
  });
  await db
    .update(requests)
    .set({ mockup, storyCostUsd: sql`${requests.storyCostUsd} + ${mockup.costUsd}`, updatedAt: new Date() })
    .where(eq(requests.id, row.id));
  await logEvent(db, row.id, personaActor(persona), "asked_for_new_preview", screened);
  await logEvent(db, row.id, { name: "Mockup agent", role: "agent" }, "drafted_preview", `${mockup.screenTitle} (revision ${mockup.revision})`);
  return mockup;
}

// ---------------------------------------------------------------------------- product owner

/**
 * Product-owner approval: the story goes on the board (a GitHub issue), then to tech review (Claude drafts a plan
 * for the tech lead) or straight to Claude, depending on the risk tier.
 */
export async function approveStory(db: Db, persona: Persona, id: string, note?: string): Promise<{ row: RequestRow; runId?: string }> {
  const row = await guarded(db, persona, "approve_story", id);
  note = await screenNote(db, row, note);
  const story = row.story!;
  const actor = personaActor(persona);
  // Low risk goes straight to a build: check it can start before filing the story or moving the stage. The approval
  // note counts as an answer: a product owner who settles an open point while approving isn't asked it again.
  const checks = afterStoryApproval(story.riskTier) !== "tech_review" ? await assertPrebuild(db, row, "approve_story", note?.trim() || undefined) : [];

  let storyKey = row.storyKey;
  let jiraUrl = row.jiraUrl;
  if (!storyKey) {
    const tracker = getTracker();
    if (tracker.kind !== "local") {
      const issue = await step(`Filing the story in ${tracker.kind === "jira" ? "Jira" : "GitHub"}`, () => tracker.createStory({
        title: story.title,
        labels: ["agent-started", `risk:${story.riskTier}`],
        sections: [
          { paragraphs: [story.userStory, story.background] },
          { heading: "Acceptance criteria", bullets: story.acceptanceCriteria.map((c, i) => `AC${i + 1}: ${c}`) },
          { heading: "Out of scope", bullets: story.outOfScope },
          { heading: "Knowledge base", bullets: story.kbReferences },
          { heading: "Risk", paragraphs: [`${story.riskTier}: ${story.riskReason}`] },
          { paragraphs: [`Requested by ${row.requester}. Story approved by ${persona.name} (Product owner) in the Citizen Development console.`] },
        ],
      }), (i) => i.key);
      storyKey = issue.key;
      jiraUrl = issue.url;
    } else {
      storyKey = await nextLocalKey(db);
    }
  }

  const to = afterStoryApproval(story.riskTier);
  let updated = await setStage(db, row, to, actor, "approved_story", {
    note,
    set: {
      storyKey,
      jiraUrl,
      approvedBy: persona.name,
      approvedAt: new Date(),
      ...(note?.trim() ? { answers: [...row.answers.filter((a) => a.question !== PO_NOTE), { question: PO_NOTE, answer: note.trim() }] } : {}),
    },
  });
  if (to === "tech_review") {
    updated = await planFor(db, updated);
    return { row: updated };
  }
  const asks = prebuildQuestions(checks);
  if (asks.length) return { row: await askBeforeBuilding(db, updated, asks) };
  const runId = await step("Low risk: starting Claude's build run", () => startRun(db, { request: updated, workItem: storyWorkItem(updated), actor }));
  return { row: updated, runId };
}

/** Back to the requester with the product owner's question. */
export async function sendBack(db: Db, persona: Persona, id: string, note: string) {
  if (note.trim().length < 5) throw new UserError("Say what the requester should clarify.");
  const row = await guarded(db, persona, "send_back", id);
  note = await screenNote(db, row, note);
  return setStage(db, row, "questions", personaActor(persona), "sent_back", {
    note,
    set: { questions: [{ question: note.trim(), suggestedDefault: "" }] },
  });
}

export async function rejectStory(db: Db, persona: Persona, id: string, note?: string) {
  const row = await guarded(db, persona, "reject", id);
  note = await screenNote(db, row, note);
  return setStage(db, row, "rejected", personaActor(persona), "rejected", { note });
}

// ---------------------------------------------------------------------------- tech lead

/** Claude drafts the technical plan the tech lead reviews. Failure leaves the story in tech review with a note. */
export function planFor(db: Db, row: RequestRow): Promise<RequestRow> {
  return withRequest(row.id, () => planForRequest(db, row));
}

async function planForRequest(db: Db, row: RequestRow): Promise<RequestRow> {
  try {
    const { plan, costUsd } = await draftPlan(db, row.story!);
    const [updated] = await db
      .update(requests)
      // A new plan makes the tech lead's advice stale.
      .set({ plan, advice: null, planCostUsd: sql`${requests.planCostUsd} + ${costUsd}`, updatedAt: new Date() })
      .where(eq(requests.id, row.id))
      .returning();
    await logEvent(db, row.id, CLAUDE, "drafted_plan", `${plan.size} change, ${plan.changes.length} files, ${plan.tests.length} tests`);
    return updated;
  } catch (error) {
    await logEvent(db, row.id, CLAUDE, "plan_failed", errorText(error));
    return row;
  }
}

export async function redraftPlan(db: Db, persona: Persona, id: string) {
  const row = await guarded(db, persona, "approve_plan", id);
  await logEvent(db, id, personaActor(persona), "asked_for_new_plan");
  return planFor(db, row);
}

/** Tech-lead approval of Claude's plan: Claude picks the story up straight away. */
export async function approvePlan(db: Db, persona: Persona, id: string, note?: string): Promise<string | undefined> {
  const row = await guarded(db, persona, "approve_plan", id);
  note = await screenNote(db, row, note);
  if (!row.plan) throw new UserError("Ask Claude for a plan first.");
  if (APPROVAL_RULES[row.story!.riskTier].planNoteRequired && !note?.trim()) {
    throw new UserError("High risk: add a note on what you checked before approving.");
  }
  const asks = prebuildQuestions(await assertPrebuild(db, row, "approve_plan"));
  const actor = personaActor(persona);
  const updated = await setStage(db, row, "ready", actor, "approved_plan", { note, set: { planApprovedBy: persona.name } });
  if (asks.length) {
    // No build yet: the page shows the questions (no run to open).
    await askBeforeBuilding(db, updated, asks);
    return undefined;
  }
  return startRun(db, { request: updated, workItem: storyWorkItem(updated, planToText(row.plan, persona.name)), actor });
}

/** The tech lead sends the story back to the product owner (e.g. split it, or change scope). */
export async function requestChanges(db: Db, persona: Persona, id: string, note: string) {
  if (note.trim().length < 5) throw new UserError("Say what should change.");
  const row = await guarded(db, persona, "request_changes", id);
  note = await screenNote(db, row, note);
  return setStage(db, row, "story_review", personaActor(persona), "requested_changes", {
    note,
    set: { concerns: [...row.concerns, `Tech lead: ${note.trim()}`], plan: null, signoff: null },
  });
}

/** Tech review: the tech lead asks another person to sign off before approving (e.g. a privacy or data decision). */
export async function requestSignoff(db: Db, persona: Persona, id: string, to: string, question: string) {
  const row = await guarded(db, persona, "request_signoff", id);
  question = await screenNote(db, row, question);
  const target = PERSONAS.find((p) => p.name === to);
  if (!target || target.name === persona.name) throw new UserError("Choose who should sign off.");
  if (question.trim().length < 10) throw new UserError("Say what they are signing off.");
  const signoff = { askedBy: persona.name, to: target.name, question: question.trim(), at: new Date().toISOString() };
  await db.update(requests).set({ signoff, updatedAt: new Date() }).where(eq(requests.id, id));
  await logEvent(db, id, personaActor(persona), "asked_for_signoff", `${target.name}: ${signoff.question}`);
  return row;
}

/** The person asked signs off the plan (or declines with a reason); the tech lead then decides. */
export async function giveSignoff(db: Db, persona: Persona, id: string, decision: "approved" | "declined", note: string) {
  const row = await guarded(db, persona, "give_signoff", id);
  note = await screenNote(db, row, note);
  if (decision === "declined" && note.trim().length < 5) throw new UserError("Say why you can't sign it off.");
  const answer = { decision, note: note.trim(), at: new Date().toISOString() };
  await db.update(requests).set({ signoff: { ...row.signoff!, answer }, updatedAt: new Date() }).where(eq(requests.id, id));
  await logEvent(db, id, personaActor(persona), decision === "approved" ? "signed_off" : "declined_signoff", note.trim() || undefined);
}

/** Code review: the developer asks Claude to change the pull request; Claude fixes it on the same branch and it comes back here. */
export async function requestCodeChanges(db: Db, persona: Persona, id: string, note: string): Promise<string> {
  const row = await guarded(db, persona, "request_code_changes", id);
  const what = (await screenNote(db, row, note)).trim();
  if (what.length < 10) throw new UserError("Say what Claude should change.");
  if (!row.prBranch) throw new UserError("This pull request's branch is unknown, so Claude can't change it here.");
  await assertDailyBudget(db, "build"); // before anything is filed on the board
  const title = `Code review: ${what.split("\n")[0].slice(0, 80)}`;
  const tracker = getTracker();
  const key =
    tracker.kind === "local"
      ? await nextLocalKey(db)
      : (
          await tracker.createBug({
            title,
            linkedKey: row.storyKey!,
            prUrl: row.prUrl,
            sections: [{ paragraphs: what.split("\n\n") }, { paragraphs: [`Requested by ${persona.name} in code review in the Citizen Development console.`] }],
          })
        ).key;
  await logEvent(db, id, personaActor(persona), "requested_code_changes", what);
  return startRun(db, {
    request: row,
    actor: personaActor(persona),
    workItem: workItemSchema.parse({
      key,
      type: "bug",
      title,
      description: `Changes requested in code review by ${persona.name}:\n\n${what}`,
      riskTier: row.story?.riskTier ?? "low",
      kbRefs: row.story?.kbReferences ?? [],
      branch: row.prBranch,
      linkedStoryKey: row.storyKey,
      planApprovedBy: row.planApprovedBy ?? undefined,
    }),
  });
}

/**
 * Retries a stopped build. The note answers what stopped Claude (a missing fact, a decision). It is kept with the
 * request and every answer so far goes into the work item, so no later build stops on a question already answered.
 * Without a note the same story is sent again (a flaky failure, a fix outside the story), unless the last build
 * stopped to ask a question: then the pre-build checks ask for the answer first.
 */
export async function retryBuild(db: Db, persona: Persona, id: string, note?: string): Promise<string> {
  const row = await guarded(db, persona, "retry_build", id);
  const answer = (await screenNote(db, row, note))?.trim();
  await assertPrebuild(db, row, "retry", answer);
  if (answer) await logEvent(db, row.id, personaActor(persona), "answered_claude", answer);
  const plan = row.plan && row.planApprovedBy ? planToText(row.plan, row.planApprovedBy) : undefined;
  const answers = answersForClaude(claudeAnswers(await listRequestEvents(db, row.id)));
  return startRun(db, { request: row, workItem: storyWorkItem(row, plan, answers), actor: personaActor(persona) });
}

/** Before the first build: the story has open points Claude would stop on, so ask them first, in the flow. */
async function askBeforeBuilding(db: Db, row: RequestRow, questions: string[]): Promise<RequestRow> {
  const intro = "The checks before building found points the story leaves open. Answer them and Claude starts building with your answers.";
  return setStage(db, row, "build_questions", CLAUDE, "asked_build_questions", { note: questionsNote(intro, questions) });
}

/**
 * Answers Claude's questions on a build (asked when a build stopped, or before the first one) and starts the build
 * again. Every answer is kept with the request and sent with this build and every later one.
 */
export async function answerBuildQuestions(db: Db, persona: Persona, id: string, answers: Array<{ question: string; answer: string }>): Promise<string> {
  const row = await guarded(db, persona, "answer_build", id);
  const given: typeof answers = [];
  for (const a of answers) given.push({ question: (await screenNote(db, row, a.question)).trim(), answer: (await screenNote(db, row, a.answer)).trim() });
  if (!given.length || given.some((a) => !a.answer)) throw new UserError("Answer every question: Claude builds with your answers.");
  const text = given.map((a) => `${a.question}\n→ ${a.answer}`).join("\n\n");
  await assertPrebuild(db, row, "retry", text);
  for (const a of given) await logEvent(db, row.id, personaActor(persona), "answered_claude", `${a.question}\n→ ${a.answer}`);
  const plan = row.plan && row.planApprovedBy ? planToText(row.plan, row.planApprovedBy) : undefined;
  const all = answersForClaude(claudeAnswers(await listRequestEvents(db, row.id)));
  return startRun(db, { request: row, workItem: storyWorkItem(row, plan, all), actor: personaActor(persona) });
}

// ---------------------------------------------------------------------------- review, QA, UAT

export async function passCodeReview(db: Db, persona: Persona, id: string, note?: string) {
  const row = await guarded(db, persona, "pass_code_review", id);
  note = await screenNote(db, row, note);
  return setStage(db, row, "qa", personaActor(persona), "passed_code_review", { note, comment: row.prUrl ? `Pull request: ${row.prUrl}` : undefined });
}

export async function qaSignoff(db: Db, persona: Persona, id: string, note?: string) {
  const row = await guarded(db, persona, "qa_signoff", id);
  note = await screenNote(db, row, note);
  return setStage(db, row, "uat", personaActor(persona), "qa_signed_off", { note });
}

export async function uatAccept(db: Db, persona: Persona, id: string, note?: string) {
  const row = await guarded(db, persona, "uat_accept", id);
  note = await screenNote(db, row, note);
  return setStage(db, row, "ready_to_merge", personaActor(persona), "accepted", { note });
}

/** A bug from QA or UAT: recorded on the board and fixed by Claude on the same branch; the story returns to QA. */
export async function reportBug(db: Db, persona: Persona, id: string, bug: { title: string; details: string }): Promise<string> {
  const row = await guarded(db, persona, "report_bug", id);
  const title = (await screenNote(db, row, bug.title)).trim();
  const details = await screenNote(db, row, bug.details);
  if (title.length < 5) throw new UserError("Give the bug a short title.");
  if (!row.prBranch) throw new UserError("This pull request's branch is unknown, so Claude can't fix it here.");
  await assertDailyBudget(db, "build"); // before anything is filed on the board

  let key: string;
  const tracker = getTracker();
  if (tracker.kind !== "local") {
    const issue = await tracker.createBug({
      title,
      linkedKey: row.storyKey!,
      prUrl: row.prUrl,
      sections: [{ paragraphs: details.split("\n\n") }, { paragraphs: [`Reported by ${persona.name} during ${row.status.toUpperCase()} in the Citizen Development console.`] }],
    });
    key = issue.key;
  } else {
    key = await nextLocalKey(db);
  }
  await logEvent(db, id, personaActor(persona), "reported_bug", `${key}: ${title}`);

  return startRun(db, {
    request: row,
    actor: personaActor(persona),
    workItem: workItemSchema.parse({
      key,
      type: "bug",
      title,
      description: details,
      riskTier: row.story?.riskTier ?? "low",
      kbRefs: row.story?.kbReferences ?? [],
      branch: row.prBranch,
      linkedStoryKey: row.storyKey,
      // A fix on the story's own PR stays within the plan the tech lead already approved.
      planApprovedBy: row.planApprovedBy ?? undefined,
    }),
  });
}

/** Merges the pull request from the console (squash), then marks the request done. */
export async function mergeRequest(db: Db, persona: Persona, id: string, note?: string) {
  const row = await guarded(db, persona, "merge", id);
  note = await screenNote(db, row, note);
  const already = await prState(row.prUrl!).catch(() => null);
  if (!already?.merged) {
    if (already && already.state !== "open") throw new UserError("The pull request is closed in GitHub, so it can't be merged. Reopen it there first.");
    const res = await mergePullRequest(row.prUrl!, row.story?.title ?? row.storyKey ?? "Change");
    if (!res.ok) throw new UserError(res.reason);
  }
  return setStage(db, row, "done", personaActor(persona), "merged", {
    note,
    comment: `Merged from the Citizen Development console by ${persona.name}.`,
    set: { mergedAt: already?.mergedAt ? new Date(already.mergedAt) : new Date() },
  });
}

/** Re-runs the failed CI jobs on the pull request (for a flaky failure, or after a fix outside the branch). */
export async function rerunChecks(db: Db, persona: Persona, id: string) {
  const row = await guarded(db, persona, "rerun_checks", id);
  const res = await rerunFailedChecks(row.prUrl!);
  if (!res.ok) throw new UserError(res.reason);
  await logEvent(db, row.id, personaActor(persona), "reran_checks", `Re-ran the failed jobs of ${res.count} CI run${res.count === 1 ? "" : "s"}.`);
}

const lastMergeCheck = new Map<string, number>();

/** Merging stays in GitHub; the console notices it (at most every 20 s per request) and closes the loop. */
export async function refreshMerge(db: Db, row: RequestRow): Promise<RequestRow> {
  if (row.deletedAt || !row.prUrl || !["code_review", "qa", "uat", "ready_to_merge"].includes(row.status)) return row;
  const now = Date.now();
  if (now - (lastMergeCheck.get(row.id) ?? 0) < 20_000) return row;
  lastMergeCheck.set(row.id, now);
  const state = await prState(row.prUrl).catch(() => null);
  if (!state?.merged) return row;
  const early = row.status !== "ready_to_merge";
  return setStage(db, row, "done", { name: state.mergedBy ?? GITHUB.name, role: "developer" }, "merged", {
    note: early ? `Merged before ${row.status.replace(/_/g, " ")} finished.` : undefined,
    set: { mergedAt: state.mergedAt ? new Date(state.mergedAt) : new Date() },
  });
}

// ---------------------------------------------------------------------------- existing PRs

export const trackPrInput = z.object({
  storyKey: z.string().regex(/^[A-Z][A-Z0-9]+-\d+$/, { error: "Use a key like ABC-101 or GH-14." }),
  title: z.string().trim().min(5).max(200),
  prUrl: z.url({ error: "Paste the pull request URL." }).refine((u) => u.startsWith("https://github.com/"), { error: "Must be a GitHub pull request URL." }),
  branch: z.string().regex(/^agent\/[A-Za-z0-9._/-]+$/, { error: "Agent branches start with agent/." }),
});

/** Registers an agent PR opened outside the console (e.g. a CLI run) so it can go through review, QA and UAT here. */
export async function trackExistingPr(db: Db, persona: Persona, input: z.input<typeof trackPrInput>) {
  const parsed = trackPrInput.parse(input);
  const { text: title, flags } = screen(parsed.title);
  const data = { ...parsed, title };
  const [row] = await db
    .insert(requests)
    .values({
      requester: persona.name,
      source: "existing-pr",
      flags,
      text: data.title,
      status: "code_review",
      storyKey: data.storyKey,
      prUrl: data.prUrl,
      prBranch: data.branch,
      approvedBy: persona.name,
      approvedAt: new Date(),
      story: {
        title: data.title,
        userStory: data.title,
        background: `Tracked from ${data.prUrl}.`,
        acceptanceCriteria: [],
        outOfScope: [],
        impactedModules: [],
        kbReferences: [],
        kbUpdatesNeeded: [],
        riskTier: "low",
        riskReason: "Existing pull request",
        testNotes: "",
      },
    })
    .returning();
  await logEvent(db, row.id, personaActor(persona), "tracked_existing_pr", data.prUrl);
  return row;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Without a board, keys are ABC-501, ABC-502, ... so they never collide with real keys in the demo. */
async function nextLocalKey(db: Db): Promise<string> {
  const rows = await db.select({ key: requests.storyKey }).from(requests).where(like(requests.storyKey, "ABC-5%"));
  const max = rows.reduce((m, r) => Math.max(m, Number(r.key?.split("-")[1] ?? 0)), 500);
  return `ABC-${max + 1}`;
}
