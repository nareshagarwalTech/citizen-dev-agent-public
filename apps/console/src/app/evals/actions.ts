"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db/client";
import { requireActor } from "@/lib/auth";
import { actorLabel } from "@/lib/personas";
import { assertDailyBudget } from "@/server/daily-budget";
import { runAndSaveAgentEvals, runAndSaveJudgeEval, runAndSaveRedTeamEval, runAndSaveRetrievalEval } from "@/server/evals";

export type EvalActionState = { error?: string; done?: string };

export async function runEvalAction(_prev: EvalActionState, formData: FormData): Promise<EvalActionState> {
  const { persona } = await requireActor();
  const suite = String(formData.get("suite"));
  try {
    const db = await getDb();
    if (suite !== "retrieval") await assertDailyBudget(db); // retrieval calls no Claude model
    const row =
      suite === "retrieval"
        ? await runAndSaveRetrievalEval(db, actorLabel(persona))
        : suite === "agents"
          ? await runAndSaveAgentEvals(db, actorLabel(persona))
          : suite === "judge"
            ? await runAndSaveJudgeEval(db, actorLabel(persona))
            : suite === "redteam"
              ? await runAndSaveRedTeamEval(db, actorLabel(persona))
              : null;
    if (!row) return { error: "Unknown eval suite." };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
  revalidatePath("/evals");
  return { done: suite };
}
