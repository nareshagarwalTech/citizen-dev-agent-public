#!/usr/bin/env -S npx tsx
/**
 * cda-run: run the build agent on one story or bug.
 *
 *   npx tsx src/cli.ts --story examples/ABC-1.json --repo ../../../abc-marketplace --no-push
 *
 * Exit codes: 0 PR opened (or dry run), 2 escalated to a person, 3 blocked / needs clarification, 1 error.
 */
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { RUN_LIMITS } from "./limits.js";
import { effortFor, runWorkItem } from "./run.js";
import { workItemSchema } from "./schemas.js";

// Local runs read secrets from packages/runner/.env (gitignored, chmod 600) so keys never appear in commands or logs.
// In CI the variables come from repository secrets and this file does not exist.
const localEnv = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", ".env");
if (fs.existsSync(localEnv)) process.loadEnvFile(localEnv);

const { values } = parseArgs({
  options: {
    story: { type: "string" },
    repo: { type: "string" },
    base: { type: "string", default: "main" },
    model: { type: "string", default: process.env.CDA_MODEL ?? RUN_LIMITS.model },
    // Unset: by risk tier (see effortFor). CDA_EFFORT or --effort pins it for every run.
    effort: { type: "string", default: process.env.CDA_EFFORT || undefined },
    budget: { type: "string", default: process.env.CDA_MAX_BUDGET_USD ?? String(RUN_LIMITS.budgetUsd) },
    "max-turns": { type: "string", default: String(RUN_LIMITS.maxTurns) },
    "max-files": { type: "string", default: String(RUN_LIMITS.maxFilesChanged) },
    "fix-attempts": { type: "string", default: String(RUN_LIMITS.maxFixAttempts) },
    "no-e2e": { type: "boolean", default: false },
    "no-push": { type: "boolean", default: false },
    "runs-dir": { type: "string", default: "runs" },
    "run-id": { type: "string" },
  },
});

async function main() {
  if (!values.story || !values.repo) {
    console.error("Usage: cda-run --story <file.json> --repo <path to app repo> [--no-push] [--no-e2e]");
    process.exit(1);
  }
  const item = workItemSchema.parse(JSON.parse(fs.readFileSync(values.story, "utf8")));
  const effort = (values.effort ?? effortFor(item.riskTier)) as "low" | "medium" | "high" | "xhigh" | "max";
  if (!["low", "medium", "high", "xhigh", "max"].includes(effort)) throw new Error(`Invalid --effort ${effort}`);

  const summary = await runWorkItem(item, {
    repoDir: path.resolve(values.repo),
    baseBranch: values.base!,
    model: values.model!,
    effort,
    maxBudgetUsd: Number(values.budget),
    maxTurns: Number(values["max-turns"]),
    maxFilesChanged: Number(values["max-files"]),
    maxFixAttempts: Number(values["fix-attempts"]),
    runE2e: !values["no-e2e"],
    push: !values["no-push"],
    runsDir: values["runs-dir"]!,
    runId: values["run-id"],
    githubToken: process.env.AGENT_GH_TOKEN ?? process.env.GITHUB_TOKEN,
    consoleUrl: process.env.CDA_CONSOLE_URL,
    consoleToken: process.env.CDA_CONSOLE_TOKEN,
  });

  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `status=${summary.status}\npr_url=${summary.prUrl ?? ""}\nrun_dir=${summary.runDir}\n`);
  }
  const exitCodes: Record<string, number> = { pr_opened: 0, dry_run: 0, escalated: 2, blocked: 3, needs_clarification: 3, failed: 1 };
  process.exit(exitCodes[summary.status] ?? 1);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
