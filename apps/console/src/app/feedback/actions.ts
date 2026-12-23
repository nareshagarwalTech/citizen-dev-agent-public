"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db/client";
import { requireActor } from "@/lib/auth";
import { dismissGroup } from "@/server/feedback";

export type FeedbackActionState = { error?: string };

const field = (formData: FormData, name: string) => String(formData.get(name) ?? "");

/** Product owner: close a feedback group without a request, with a reason. */
export async function dismissGroupAction(_prev: FeedbackActionState, formData: FormData): Promise<FeedbackActionState> {
  const { persona } = await requireActor();
  try {
    await dismissGroup(await getDb(), persona, field(formData, "group"), field(formData, "note"));
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
  revalidatePath("/feedback");
  return {};
}
