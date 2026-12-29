import os from "node:os";
import path from "node:path";
import { z } from "zod";

const isProduction = process.env.NODE_ENV === "production" && process.env.CDA_ALLOW_DEV_SECRETS !== "1";

const optional = z
  .string()
  .optional()
  .transform((v) => (v ? v : undefined));

const schema = z.object({
  DATABASE_URL: optional,
  /** Local data (embedded DB, run logs). Outside the repo so dev-server file watching ignores it. */
  CDA_DATA_DIR: z.string().default(path.join(os.homedir(), ".citizen-dev-agent")),
  PGLITE_DIR: optional,
  CONSOLE_PASSCODE: z.string().min(8),
  SESSION_SECRET: z.string().min(32),
  ANTHROPIC_API_KEY: optional,
  VOYAGE_API_KEY: optional,
  STORY_MODEL: z.string().default("claude-sonnet-5-5"),
  CHAT_MODEL: z.string().default("claude-haiku-5-5"),
  APP_REPO_DIR: z.string().default("../../../abc-marketplace"),
  /** Branch to read kb/ and skills from when there is no local checkout (deployed). */
  APP_REPO_BRANCH: z.string().default("main"),
  /** Shared key the marketplace sends with customer feedback. Unset in production = the feedback endpoint is off. */
  FEEDBACK_TOKEN: z.preprocess((v) => (v ? v : undefined), z.string().min(24).optional()),
  /** Feedback items accepted per day across all customers (protects the triage model budget). */
  FEEDBACK_DAILY_LIMIT: z.coerce.number().int().positive().default(500),
  RUNNER_DIR: z.string().default("../../packages/runner"),
  RUN_MODE: z.enum(["local", "github"]).default("local"),
  AGENT_GH_TOKEN: optional,
  GITHUB_REPO: z.string().default("nareshagarwalTech/abc-marketplace"),
  CONSOLE_PUBLIC_URL: z.string().default("http://localhost:3300"),
  RUNNER_CALLBACK_TOKEN: z.string().min(16),
  /** Everything Claude may spend in a day, chat, drafting and builds together. At the limit it pauses until midnight Central. */
  DAILY_BUDGET_USD: z.coerce.number().positive().default(25),
  RUN_BUDGET_USD: z.coerce.number().positive().max(50).default(5),
  JIRA_BASE_URL: optional,
  JIRA_EMAIL: optional,
  JIRA_API_TOKEN: optional,
  JIRA_PROJECT_KEY: z.string().default("ABC"),
  JIRA_WEBHOOK_SECRET: optional,
  /** Where stories and bugs live: GitHub Issues in the app repo, Jira, or only the console. */
  TRACKER: z.enum(["github", "jira", "local"]).optional(),
  GITHUB_WEBHOOK_SECRET: optional,
  /**
   * Save what each agent sent and got back (masked, 30 days) for the under-the-hood view. Unset: on in development,
   * off in production, because prompts can hold customer text and anyone signed in to the demo can act as the admin.
   */
  SAVE_PROMPTS: z.enum(["0", "1"]).optional(),
});

export type Env = Omit<z.infer<typeof schema>, "TRACKER"> & {
  TRACKER: "github" | "jira" | "local";
  appRepoDir: string;
  kbDir: string;
  runnerDir: string;
  runsDir: string;
  pgliteDir: string;
  jiraEnabled: boolean;
  savePrompts: boolean;
};

const DEV_DEFAULTS = {
  CONSOLE_PASSCODE: "example-local-passcode",
  SESSION_SECRET: "example-local-session-secret-change-me-000",
  RUNNER_CALLBACK_TOKEN: "example-local-runner-callback-token",
  FEEDBACK_TOKEN: "example-local-feedback-token-change-me",
};

let cached: Env | undefined;

export function getEnv(): Env {
  if (cached) return cached;
  const source = isProduction ? process.env : { ...DEV_DEFAULTS, ...process.env };
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    throw new Error(`Invalid console environment: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  }
  const e = parsed.data;
  const appRepoDir = path.resolve(process.cwd(), e.APP_REPO_DIR);
  cached = {
    ...e,
    appRepoDir,
    kbDir: path.join(appRepoDir, "kb"),
    runnerDir: path.resolve(process.cwd(), e.RUNNER_DIR),
    runsDir: path.join(e.CDA_DATA_DIR, "runs"),
    pgliteDir: e.PGLITE_DIR ?? path.join(e.CDA_DATA_DIR, "console-db"),
    jiraEnabled: Boolean(e.JIRA_BASE_URL && e.JIRA_EMAIL && e.JIRA_API_TOKEN),
    savePrompts: e.SAVE_PROMPTS ? e.SAVE_PROMPTS === "1" : process.env.NODE_ENV !== "production",
    // A deployed console has no runner beside it: builds go to GitHub Actions.
    RUN_MODE: process.env.VERCEL ? "github" : e.RUN_MODE,
    TRACKER: e.TRACKER ?? (e.JIRA_BASE_URL && e.JIRA_EMAIL && e.JIRA_API_TOKEN ? "jira" : "local"),
  };
  return cached;
}
