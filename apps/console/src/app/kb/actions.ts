"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db/client";
import { requireActor, requireUser } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { audit } from "@/server/audit";
import { dismissGap } from "@/server/chat-gaps";
import { reindexKb } from "@/server/kb-index";

export async function reindexAction(): Promise<{ message?: string }> {
  const user = await requireUser();
  const env = getEnv();
  const db = await getDb();
  try {
    const result = await reindexKb(db, env.VOYAGE_API_KEY);
    await audit(db, user.name, "kb.reindex", undefined, result);
    revalidatePath("/kb");
    return { message: `Indexed ${result.docs} documents (${result.chunks} sections)${result.embedded ? " with embeddings" : ""}.` };
  } catch (error) {
    return { message: `Indexing failed: ${error instanceof Error ? error.message : String(error)}` };
  }
}

/** Close an unanswered question without a request (off-topic, a test, or already covered). */
export async function dismissGapAction(formData: FormData): Promise<void> {
  const { persona } = await requireActor();
  await dismissGap(await getDb(), persona, String(formData.get("key") ?? ""));
  revalidatePath("/kb");
}
