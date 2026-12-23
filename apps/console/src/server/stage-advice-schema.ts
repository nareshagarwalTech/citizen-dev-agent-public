import { z } from "zod";

/** Claude's advice to whoever owns a stage: proceed, send back, or get a person to decide, with the evidence. */
export const stageAdviceSchema = z.object({
  verdict: z
    .enum(["proceed", "send_back", "needs_person"])
    .describe("proceed: submit to the next stage; send_back: return it with the fixes listed; needs_person: a decision beyond this stage's owner (e.g. security sign-off)."),
  headline: z.string().describe("One plain sentence the owner reads first: the recommendation and the main reason."),
  reasons: z
    .array(
      z.object({
        point: z.string().describe("One specific reason, naming the flag, score, file or criterion it rests on."),
        basis: z.enum(["positive", "concern", "blocker"]).describe("positive: supports proceeding; concern: worth checking; blocker: must be fixed first."),
      }),
    )
    .describe("Two to four reasons, most important first."),
  checkBeforeSubmit: z.array(z.string()).describe("One to four concrete things the owner should check or do before clicking submit."),
  criteriaCheck: z
    .array(
      z.object({
        criterion: z.string().describe("The acceptance criterion, shortened."),
        status: z.enum(["covered", "partly", "missing", "unclear"]),
        evidence: z.string().describe("The file, test or line in the diff that shows it, or what is missing."),
      }),
    )
    .describe("Code review only: an independent check of the diff against each acceptance criterion. Empty for every other stage."),
});
export type StageAdviceOutput = z.infer<typeof stageAdviceSchema>;
/** Advice as stored on the request: the stage and status it was written for, so a stage change makes it stale. */
export type StageAdvice = StageAdviceOutput & {
  stage: string;
  status: string;
  model: string;
  costUsd: number;
  at: string;
  /** A hash of the evidence it read: when the evidence changes (a redraft, a re-check, CI finishing), it is rewritten. */
  basis?: string;
  /** What it read, in words, for the card. */
  read?: string[];
};
