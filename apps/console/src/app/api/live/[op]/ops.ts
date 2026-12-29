import "server-only";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db/client";
import type { Persona } from "@/lib/personas";
import { ask, markProposalCreated, openProposal } from "@/server/ask-agent";
import { fixGap } from "@/server/chat-gaps";
import { turnIntoRequest } from "@/server/feedback";
import { adviceStage, writeAdvice } from "@/server/stage-advice-agent";
import { withRequest } from "@/server/llm";
import { stageEvidence } from "@/server/stage-evidence";
import {
  UserError,
  answerQuestions,
  approveStory,
  getRequest,
  recheckStory,
  redraftWithFixes,
  createRequest,
  editRequest,
  redraftPlan,
  redrawPreview,
  regenerate,
  revisePreview,
  splitRequest,
} from "@/server/requests";

/**
 * The operations that make people wait on Claude. Each runs inside a live stream (see ./route.ts), so every step the
 * agents take reaches the browser as it happens. Each returns where to go next, or data for the page.
 */
export type LiveResult = { redirect?: string; data?: unknown };
type Ctx = { form: FormData; user: { name: string }; persona: Persona };
type Op = (ctx: Ctx) => Promise<LiveResult>;

const field = (form: FormData, name: string) => String(form.get(name) ?? "");

/** Ops on one request: run, refresh the board, go back to the request. */
const onRequest =
  (work: (ctx: Ctx, id: string, note: string) => Promise<unknown>): Op =>
  async (ctx) => {
    const id = field(ctx.form, "id");
    await withRequest(id, () => work(ctx, id, field(ctx.form, "note").trim()));
    revalidatePath("/", "layout");
    return { redirect: `/requests/${id}` };
  };

export const LIVE_OPS: Record<string, Op> = {
  "create-request": async ({ form, persona }) => {
    const screen = field(form, "screen");
    const fromPortal = /^\/admin(\/[a-z0-9-]+)*$/.test(screen);
    // The screen is context for the story agent; the requester's words stay first.
    const text = fromPortal ? `${field(form, "text").trim()}\n\n(Asked from the staff portal screen ${screen}.)` : field(form, "text");
    const row = await createRequest(await getDb(), persona, text, fromPortal ? "staff-portal" : "console");
    revalidatePath("/", "layout");
    return { redirect: `/requests/${row.id}` };
  },
  answer: onRequest(async ({ form, persona }, id) => {
    const questions = form.getAll("question").map(String);
    const answers = form.getAll("answer").map(String);
    await answerQuestions(await getDb(), persona, id, questions.map((question, i) => ({ question, answer: answers[i] ?? "" })));
  }),
  "redraft-with-fixes": onRequest(async ({ persona }, id) => redraftWithFixes(await getDb(), persona, id)),
  "recheck-story": onRequest(async ({ persona }, id) => recheckStory(await getDb(), persona, id)),
  regenerate: onRequest(async ({ persona }, id) => regenerate(await getDb(), persona, id)),
  "revise-preview": onRequest(async ({ persona }, id, note) => revisePreview(await getDb(), persona, id, note)),
  "edit-request": onRequest(async ({ form, persona }, id) => editRequest(await getDb(), persona, id, field(form, "text"))),
  "redraw-preview": onRequest(async ({ persona }, id, note) => redrawPreview(await getDb(), persona, id, note || undefined)),
  // Product owner approves: low risk goes straight to Claude (open the run), otherwise Claude drafts the tech plan.
  "approve-story": async ({ form, persona }) => {
    const id = field(form, "id");
    const { runId } = await approveStory(await getDb(), persona, id, field(form, "note").trim() || undefined);
    revalidatePath("/", "layout");
    return { redirect: runId ? `/runs/${runId}` : `/requests/${id}` };
  },
  "refresh-advice": onRequest(async (_ctx, id) => {
    const db = await getDb();
    const r = await getRequest(db, id);
    if (!r) throw new UserError("Request not found.");
    if (r.deletedAt) throw new UserError("This story was deleted. Restore it first.");
    const stage = adviceStage(r);
    if (!stage) throw new UserError("Claude doesn't advise on this stage.");
    const advice = await writeAdvice(db, r, await stageEvidence(db, r, stage));
    if (!advice) throw new UserError("Claude's advice isn't available (no API key or no answer). The stage actions still work.");
  }),
  "redraft-plan": onRequest(async ({ persona }, id) => redraftPlan(await getDb(), persona, id)),
  split: async ({ form, persona }) => {
    const id = field(form, "id");
    await splitRequest(await getDb(), persona, id);
    revalidatePath("/", "layout");
    // Back to the original, which now lists its parts and what each one needs next.
    return { redirect: `/requests/${id}` };
  },
  "feedback-to-request": async ({ form, persona }) => {
    const id = await turnIntoRequest(await getDb(), persona, field(form, "group"));
    revalidatePath("/", "layout");
    return { redirect: `/requests/${id}` };
  },
  "fix-gap": async ({ form, persona }) => {
    const id = await fixGap(await getDb(), persona, field(form, "key"));
    revalidatePath("/", "layout");
    return { redirect: `/requests/${id}` };
  },
  ask: async ({ form, user }) => {
    const reply = await ask(await getDb(), user.name, field(form, "thread") || null, field(form, "question"));
    return { data: reply };
  },
  // "Create request" on an Ask proposal: the person, not the model, creates it (the story agent drafts it).
  "ask-create": async ({ form, user, persona }) => {
    const db = await getDb();
    const messageId = Number(field(form, "message"));
    const { proposal } = await openProposal(db, user.name, messageId);
    const row = await createRequest(db, persona, proposal.text, "ask");
    await markProposalCreated(db, user.name, messageId, row.id);
    revalidatePath("/", "layout");
    return { redirect: `/requests/${row.id}` };
  },
};
