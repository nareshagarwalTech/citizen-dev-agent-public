"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/db/client";
import { requireActor } from "@/lib/auth";
import {
  UserError,
  acceptPreview,
  approvePlan,
  deleteRequest,
  restoreRequest,
  giveSignoff,
  mergeRequest,
  rerunChecks,
  requestCodeChanges,
  requestSignoff,
  passCodeReview,
  qaSignoff,
  rejectStory,
  reportBug,
  requestChanges,
  retryBuild,
  answerBuildQuestions,
  sendBack,
  trackExistingPr,
  uatAccept,
} from "@/server/requests";

export type FormState = { error?: string };

function message(error: unknown): string {
  if (error instanceof UserError) return error.message;
  if (error instanceof z.ZodError) return error.issues[0]?.message ?? "Please check your input.";
  console.error(JSON.stringify({ level: "error", message: String(error) }));
  return error instanceof Error ? error.message : "Something went wrong.";
}

const field = (formData: FormData, name: string) => String(formData.get(name) ?? "");

/** Runs a stage decision for the current persona, then refreshes the request (or goes to the run it started). */
async function decide(formData: FormData, work: (id: string, note: string) => Promise<unknown>): Promise<FormState> {
  const id = field(formData, "id");
  let result: unknown;
  try {
    result = await work(id, field(formData, "note").trim());
  } catch (error) {
    revalidatePath(`/requests/${id}`);
    return { error: message(error) };
  }
  revalidatePath("/", "layout");
  if (typeof result === "string") redirect(`/runs/${result}`);
  return {};
}

export async function sendBackAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const { persona } = await requireActor();
  return decide(formData, async (id, note) => void (await sendBack(await getDb(), persona, id, note)));
}

export async function rejectAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const { persona } = await requireActor();
  return decide(formData, async (id, note) => void (await rejectStory(await getDb(), persona, id, note || undefined)));
}

export async function approvePlanAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const { persona } = await requireActor();
  return decide(formData, async (id, note) => approvePlan(await getDb(), persona, id, note || undefined));
}

export async function requestChangesAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const { persona } = await requireActor();
  return decide(formData, async (id, note) => void (await requestChanges(await getDb(), persona, id, note)));
}

/** Answers to Claude's build questions: question_<i> / answer_<i> pairs. Starts the build again. */
export async function answerBuildAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const { persona } = await requireActor();
  const answers: Array<{ question: string; answer: string }> = [];
  for (let i = 0; formData.has(`question_${i}`); i++) answers.push({ question: field(formData, `question_${i}`), answer: field(formData, `answer_${i}`) });
  return decide(formData, async (id) => answerBuildQuestions(await getDb(), persona, id, answers));
}

export async function retryBuildAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const { persona } = await requireActor();
  return decide(formData, async (id, note) => retryBuild(await getDb(), persona, id, note || undefined));
}

export async function passCodeReviewAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const { persona } = await requireActor();
  return decide(formData, async (id, note) => void (await passCodeReview(await getDb(), persona, id, note || undefined)));
}

export async function qaSignoffAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const { persona } = await requireActor();
  return decide(formData, async (id, note) => void (await qaSignoff(await getDb(), persona, id, note || undefined)));
}

export async function uatAcceptAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const { persona } = await requireActor();
  return decide(formData, async (id, note) => void (await uatAccept(await getDb(), persona, id, note || undefined)));
}

export async function mergeAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const { persona } = await requireActor();
  return decide(formData, async (id, note) => void (await mergeRequest(await getDb(), persona, id, note || undefined)));
}

export async function rerunChecksAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const { persona } = await requireActor();
  return decide(formData, async (id) => void (await rerunChecks(await getDb(), persona, id)));
}

export async function requestSignoffAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const { persona } = await requireActor();
  return decide(formData, async (id, note) => void (await requestSignoff(await getDb(), persona, id, field(formData, "to"), note)));
}

export async function giveSignoffAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const { persona } = await requireActor();
  const decision = field(formData, "decision") === "declined" ? "declined" : "approved";
  return decide(formData, async (id, note) => giveSignoff(await getDb(), persona, id, decision, note));
}

export async function requestCodeChangesAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const { persona } = await requireActor();
  return decide(formData, async (id, note) => requestCodeChanges(await getDb(), persona, id, note));
}

export async function reportBugAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const { persona } = await requireActor();
  return decide(formData, async (id) =>
    reportBug(await getDb(), persona, id, { title: field(formData, "title"), details: field(formData, "details") }),
  );
}

export async function trackPrAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const { persona } = await requireActor();
  let id: string;
  try {
    id = (
      await trackExistingPr(await getDb(), persona, {
        storyKey: field(formData, "storyKey").trim(),
        title: field(formData, "title"),
        prUrl: field(formData, "prUrl").trim(),
        branch: field(formData, "branch").trim(),
      })
    ).id;
  } catch (error) {
    return { error: message(error) };
  }
  redirect(`/requests/${id}`);
}

export async function acceptPreviewAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const { persona } = await requireActor();
  return decide(formData, async (id, note) => void (await acceptPreview(await getDb(), persona, id, note || undefined)));
}

/** Restore a deleted story: it opens at the stage it was in. */
export async function restoreAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const { persona } = await requireActor();
  const id = field(formData, "id");
  const result = await decide(formData, async () => restoreRequest(await getDb(), persona, id));
  if (result.error) return result;
  redirect(`/requests/${id}`);
}

/** Delete a story at any stage, then go back to the board. */
export async function deleteAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const { persona } = await requireActor();
  try {
    await deleteRequest(await getDb(), persona, field(formData, "id"), field(formData, "note"));
  } catch (error) {
    return { error: message(error) };
  }
  revalidatePath("/", "layout");
  redirect("/");
}

