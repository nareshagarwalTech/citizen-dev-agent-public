import { z } from "zod";

const flag = z.object({
  changed: z.boolean(),
  detail: z.string().describe("What changes and why it matters, or why nothing changes. One or two sentences."),
});

/** Every technical aspect a tech lead weighs before letting Claude build. */
export const techImpactSchema = z.object({
  areas: z
    .array(
      z.object({
        area: z.enum(["frontend", "backend_api", "database", "infrastructure", "security_auth", "integrations", "background_jobs", "tests_ci", "docs_kb"]),
        what: z.string().describe("What changes in this area, naming the module or folder."),
      }),
    )
    .describe("Each area of the system the change touches."),
  infrastructure: flag.describe("Hosting, environment variables, secrets, cron, queues, CDN, cloud resources."),
  security: flag.describe("Authentication, permissions, personal data, input handling, new attack surface."),
  data: flag.describe("Database schema, migrations, backfills, changes to stored data or reports."),
  personalData: flag.describe("Personal data (names, emails, phones, addresses, payment details): newly collected, stored, shown, logged or sent anywhere."),
  apiContract: flag.describe("Public or internal API, server action, webhook or event shapes: breaking for existing callers, or only additive."),
  performance: flag.describe("Database queries, N+1s, payload or page weight, caching, load on external services, rate limits."),
  dependencies: z.array(z.string()).describe("New packages or external services, with a reason each. Empty if none."),
  complexity: z.enum(["low", "medium", "high"]),
  complexityReason: z.string().describe("One sentence: what makes it that complex."),
  effort: z.string().describe("Rough effort, e.g. '1 Claude run + about 30 minutes of review'."),
  rollback: z.string().describe("How to undo it if it goes wrong after release."),
  rollbackEase: z.enum(["easy", "moderate", "hard"]).describe("easy: revert the PR; moderate: revert plus a config or data step; hard: data migration or external side effects that can't be undone."),
  reviewChecklist: z.array(z.string()).describe("3-6 specific things the tech lead should check in the plan and later in the pull request."),
});
export type TechImpact = z.infer<typeof techImpactSchema>;

/** Claude's technical plan for a story, reviewed by the tech lead before any code is written. */
export const buildPlanSchema = z.object({
  approach: z.string().describe("Two to four sentences: how the change will be made, in plain words a tech lead can judge."),
  impact: techImpactSchema,
  changes: z
    .array(z.object({ path: z.string().describe("Repo-relative file path, existing or new"), change: z.string().describe("What changes in this file") }))
    .describe("Files to add or change, at most 10."),
  tests: z.array(z.string()).describe("Tests to add or update, each tied to an acceptance criterion where possible."),
  risks: z.array(z.string()).describe("What could go wrong and how the plan guards against it. Empty if none."),
  outOfScope: z.array(z.string()).describe("What the build will deliberately not touch."),
  size: z.enum(["small", "medium", "large"]).describe("small: under ~100 changed lines; large: needs splitting."),
});
export type BuildPlan = z.infer<typeof buildPlanSchema>;
/** Impact fields added later: plans drafted before them don't have them. */
export type LaterImpactFields = "personalData" | "apiContract" | "performance" | "rollbackEase";
export type StoredImpact = Omit<TechImpact, LaterImpactFields> & Partial<Pick<TechImpact, LaterImpactFields>>;
/** A plan as stored: plans drafted before the impact section existed don't have one. */
export type StoredPlan = Omit<BuildPlan, "impact"> & { impact?: StoredImpact };
