import { z } from "zod";

/** A unit of work handed to the build agent: an approved story or a bug. Text fields are untrusted. */
export const workItemSchema = z.object({
  key: z.string().regex(/^[A-Z][A-Z0-9]+-\d+$/, "Jira-style key, e.g. ABC-12"),
  type: z.enum(["story", "bug"]),
  title: z.string().min(3).max(200),
  description: z.string().max(20_000).default(""),
  acceptanceCriteria: z.array(z.string().min(3)).default([]),
  riskTier: z.enum(["low", "medium", "high"]).default("low"),
  kbRefs: z.array(z.string()).default([]),
  /** Bugs on an open agent PR are fixed on that branch. */
  branch: z.string().regex(/^agent\/[A-Za-z0-9._/-]+$/).optional(),
  linkedStoryKey: z.string().optional(),
  /** Set by a person in the console when the plan was approved (required for high risk). */
  planApprovedBy: z.string().optional(),
});
export type WorkItem = z.infer<typeof workItemSchema>;

/** The agent's final structured report. Becomes the PR description. */
export const agentReportSchema = z.object({
  outcome: z.enum(["completed", "blocked", "needs_clarification"]),
  summary: z.string(),
  acceptanceCriteria: z
    .array(z.object({ id: z.string(), text: z.string(), tests: z.array(z.string()), status: z.enum(["met", "not_met"]) }))
    .default([]),
  kbFilesChanged: z.array(z.string()).default([]),
  riskTier: z.enum(["low", "medium", "high"]),
  checksRun: z.array(z.object({ command: z.string(), passed: z.boolean() })).default([]),
  concerns: z.array(z.string()).default([]),
  blockerReason: z.string().optional(),
  /** With needs_clarification: each question a person must answer, one per item, answerable on its own. */
  questions: z.array(z.string()).default([]),
  rootCause: z.string().optional(),
});
export type AgentReport = z.infer<typeof agentReportSchema>;

/** JSON Schema for the SDK's structured output (kept in sync with agentReportSchema). */
// Draft-07 without a $schema header: the Claude Code CLI validator rejects the 2020-12 meta-schema reference.
export const agentReportJsonSchema = (() => {
  const { $schema: _ignored, ...schema } = z.toJSONSchema(agentReportSchema, { io: "input", target: "draft-7" }) as Record<
    string,
    unknown
  >;
  return schema;
})();

export type RunEvent =
  | { type: "run_started"; key: string; at: string; model: string }
  | { type: "phase"; phase: Phase; at: string; detail?: string }
  | { type: "tool"; at: string; tool: string; target: string | null; subagent: boolean }
  | { type: "message"; at: string; text: string }
  | { type: "gate"; at: string; name: string; passed: boolean; detail: string }
  | { type: "run_finished"; at: string; status: RunStatus; costUsd: number; turns: number; prUrl?: string; branch?: string; timing?: RunTiming };

/** Where a build's time went: Claude working (all turns), the independent checks (all attempts), and the whole run. */
export type RunTiming = { startedAt: string; agentMs: number; gatesMs: number; totalMs: number; attempts: number; model: string };

export type Phase = "agent" | "fix_attempt" | "gates" | "commit" | "pull_request" | "escalated";
export type RunStatus = "pr_opened" | "escalated" | "blocked" | "needs_clarification" | "failed" | "dry_run";
