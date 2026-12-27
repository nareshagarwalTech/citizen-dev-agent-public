import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { exec, execOrThrow } from "./exec.js";
import type { WorkItem } from "./schemas.js";

export type Gate = { name: string; passed: boolean; detail: string };

/**
 * Checks run with the environment a CI job would have: no NODE_ENV or Next.js internals inherited from whatever
 * started the runner (e.g. the console's `next dev`), which would otherwise break `next build`.
 */
export function checkEnv(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(source)) {
    if (key === "NODE_ENV" || key.startsWith("__NEXT") || key.startsWith("NEXT_") || key === "TURBOPACK") continue;
    if (/TOKEN|SECRET|API_KEY|PASSCODE/.test(key)) continue; // checks never need credentials
    env[key] = value;
  }
  env.NEXT_TELEMETRY_DISABLED = "1";
  return env;
}

export type GateOptions = {
  repoDir: string;
  baseRef: string;
  /**
   * Commit to read the protected-path policy from: the base branch as it was before the agent started. A bug fix starts
   * from an agent branch, which an earlier run may have changed, so baseRef is not enough there. Defaults to baseRef.
   */
  policyRef?: string;
  maxFilesChanged: number;
  runE2e: boolean;
  /** Playwright workers for the e2e suite (the CI runner has 2 CPUs; the suite is written to run in parallel). */
  e2eWorkers?: number;
};

/**
 * Independent checks after the agent finishes. The orchestrator trusts these, not the agent's own report.
 * The protected-path list comes from the target repo's hook policy so there is one source of truth, read from a commit
 * the agent can't change rather than from the files it just edited.
 */
export async function runGates(item: WorkItem, options: GateOptions): Promise<Gate[]> {
  const files = await changedFiles(options.repoDir, options.baseRef);
  const gates: Gate[] = [];

  gates.push({
    name: "Has changes",
    passed: files.length > 0,
    detail: files.length ? `${files.length} files changed` : "The agent changed no files.",
  });

  const protectedPaths = await protectedPathsAt(options.repoDir, options.policyRef ?? options.baseRef);
  // drizzle-kit writes its journal and a snapshot with every new migration; the migrator only runs migrations listed
  // in the journal. Those generated files pass when they belong to a migration added in this change.
  const generated = allowedMigrationMeta({
    added: await addedFiles(options.repoDir, options.baseRef),
    baseJournal: await fileAt(options.repoDir, options.baseRef, JOURNAL),
    newJournal: await readText(path.join(options.repoDir, JOURNAL)),
  });
  const touchedProtected = files.filter((f) => !generated.has(f) && protectedPaths.some((p) => p.test(f)));
  gates.push({
    name: "No protected paths",
    passed: touchedProtected.length === 0,
    detail: touchedProtected.length
      ? `Protected files changed: ${touchedProtected.join(", ")}`
      : generated.size
        ? `None touched (drizzle-kit's journal and snapshot for the new migration are allowed: ${[...generated].join(", ")}).`
        : "None touched.",
  });

  gates.push({
    name: "Change size",
    passed: files.length <= options.maxFilesChanged,
    detail: `${files.length} of max ${options.maxFilesChanged} files.`,
  });

  const kbChanged = files.some((f) => f.startsWith("kb/"));
  gates.push({
    name: "Knowledge base updated",
    passed: item.type === "bug" || kbChanged,
    detail: kbChanged ? "kb/ updated in the same change." : item.type === "bug" ? "Not required for bug fixes." : "Stories must update kb/.",
  });

  const deletedTests = await deletedTestFiles(options.repoDir, options.baseRef);
  const skipped = await addedSkips(options.repoDir, options.baseRef);
  gates.push({
    name: "Tests not weakened",
    passed: deletedTests.length === 0 && skipped.length === 0,
    detail:
      deletedTests.length || skipped.length
        ? `Deleted: ${deletedTests.join(", ") || "none"}; new skip/only: ${skipped.join(", ") || "none"}`
        : "No tests deleted or skipped.",
  });

  gates.push({
    name: "High-risk plan approved",
    passed: item.riskTier !== "high" || Boolean(item.planApprovedBy),
    detail: item.riskTier === "high" ? `Plan approved by: ${item.planApprovedBy ?? "nobody"}` : "Not high risk.",
  });

  const env = checkEnv();
  const run = (args: string[], timeoutMs = 600_000) => exec(args[0], args.slice(1), { cwd: options.repoDir, env, timeoutMs });
  const parts = options.runE2e ? await verifyParts(options.repoDir) : null;

  if (!parts) {
    const verify = await run(["npm", "run", "verify"]);
    gates.push({ name: "npm run verify", passed: verify.code === 0, detail: tail(verify.output) });
    if (options.runE2e && verify.code === 0) {
      const build = await run(["npm", "run", "build"]);
      const e2e = build.code === 0 ? await run(e2eCommand(options.e2eWorkers), 900_000) : build;
      gates.push({ name: "Build + e2e", passed: e2e.code === 0, detail: tail(e2e.output) });
    }
    return gates;
  }

  // Verify's parts run alongside the build. Parts that use Next.js (typegen writes into .next, as the build does) run
  // first in the build's lane; lint, unit tests and the KB check run in parallel with it.
  const nextLane = (async () => {
    const done: Array<[string, Awaited<ReturnType<typeof run>>]> = [];
    for (const part of parts.filter((p) => p.usesNext)) {
      const result = await run(["npm", "run", part.name]);
      done.push([part.name, result]);
      if (result.code !== 0) return { done, build: null };
    }
    return { done, build: await run(["npm", "run", "build"]) };
  })();
  const others = Promise.all(parts.filter((p) => !p.usesNext).map(async (p) => [p.name, await run(["npm", "run", p.name])] as const));
  const [lane, rest] = await Promise.all([nextLane, others]);
  const results = new Map([...lane.done, ...rest]);
  const failed = parts.filter((p) => results.get(p.name)?.code !== 0);
  gates.push({
    name: "npm run verify",
    passed: failed.length === 0,
    detail: failed.length
      ? failed.map((p) => `npm run ${p.name}${results.has(p.name) ? "" : " (not run: an earlier step failed)"}\n${tail(results.get(p.name)?.output ?? "")}`).join("\n\n")
      : `Passed: ${parts.map((p) => p.name).join(", ")}.\n${tail(results.get(parts[parts.length - 1].name)?.output ?? "")}`,
  });
  if (failed.length === 0) {
    const build = lane.build!;
    const e2e = build.code === 0 ? await run(e2eCommand(options.e2eWorkers), 900_000) : build;
    gates.push({ name: "Build + e2e", passed: e2e.code === 0, detail: tail(e2e.output) });
  }

  return gates;
}

const HOOKS_DIR = ".claude/hooks";

/**
 * The protected paths as committed at `ref`. The working tree's copy is never imported: the agent could have emptied the
 * list, and importing it would run its code in this process, which holds the GitHub token.
 */
export async function protectedPathsAt(repoDir: string, ref: string): Promise<RegExp[]> {
  const files = (await execOrThrow("git", ["ls-tree", "-r", "--name-only", ref, "--", HOOKS_DIR], repoDir)).split("\n").filter(Boolean);
  const dir = await mkdtemp(path.join(os.tmpdir(), "cda-policy-"));
  try {
    // The whole folder, so the policy may import a file next to it.
    for (const file of files) {
      const target = path.join(dir, file);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, (await fileAt(repoDir, ref, file)) ?? "");
    }
    const policy = (await import(pathToFileURL(path.join(dir, HOOKS_DIR, "policy.mjs")).href)) as { PROTECTED_PATHS?: RegExp[] };
    if (!Array.isArray(policy.PROTECTED_PATHS)) throw new Error(`${HOOKS_DIR}/policy.mjs at ${ref} has no PROTECTED_PATHS list.`);
    return policy.PROTECTED_PATHS;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function e2eCommand(workers = Number(process.env.CDA_E2E_WORKERS) || 2): string[] {
  return ["npx", "playwright", "test", `--workers=${workers}`];
}

/**
 * The parts of the app's `npm run verify` when it is a plain chain of npm scripts (`npm run a && npm run b`), with
 * whether each uses Next.js. Null when it is anything else: then verify runs as one command, as before.
 */
export async function verifyParts(repoDir: string): Promise<Array<{ name: string; usesNext: boolean }> | null> {
  const scripts = (JSON.parse(await readFile(path.join(repoDir, "package.json"), "utf8")) as { scripts?: Record<string, string> }).scripts ?? {};
  const steps = scripts.verify?.split("&&").map((x) => x.trim());
  if (!steps?.length) return null;
  const names = steps.map((x) => x.match(/^npm run ([\w:.-]+)$/)?.[1]);
  if (names.some((n) => !n || !scripts[n!])) return null;
  return names.map((n) => ({ name: n!, usesNext: /\bnext\b/.test(scripts[n!]) }));
}

const JOURNAL = "drizzle/meta/_journal.json";
const NEW_MIGRATION = /^drizzle\/(\d{4})_[a-z0-9_]+\.sql$/;

/**
 * The generated drizzle meta files a change may include: for each migration file it adds, the new snapshot of the same
 * number, and the journal when the change only appends entries for those migrations. Editing an existing snapshot,
 * rewriting journal history or a journal entry without a migration file is still a protected-path change.
 */
export function allowedMigrationMeta(input: { added: string[]; baseJournal: string | null; newJournal: string | null }): Set<string> {
  const allowed = new Set<string>();
  const migrations = input.added.flatMap((f) => {
    const m = NEW_MIGRATION.exec(f);
    return m ? [{ number: m[1], tag: path.basename(f, ".sql") }] : [];
  });
  if (!migrations.length) return allowed;
  for (const m of migrations) {
    const snapshot = `drizzle/meta/${m.number}_snapshot.json`;
    if (input.added.includes(snapshot)) allowed.add(snapshot);
  }
  try {
    const before = (input.baseJournal ? JSON.parse(input.baseJournal).entries : []) as Array<{ tag: string }>;
    const after = JSON.parse(input.newJournal ?? "").entries as Array<{ tag: string }>;
    const prefixKept = before.every((e, i) => JSON.stringify(e) === JSON.stringify(after[i]));
    const appended = after.slice(before.length).map((e) => e.tag);
    const tags = new Set(migrations.map((m) => m.tag));
    if (prefixKept && appended.length > 0 && appended.every((t) => tags.has(t))) allowed.add(JOURNAL);
  } catch {
    // An unreadable journal is not allowed through.
  }
  return allowed;
}

async function addedFiles(repoDir: string, baseRef: string): Promise<string[]> {
  const tracked = await execOrThrow("git", ["diff", "--name-only", "--diff-filter=A", baseRef], repoDir);
  const untracked = await execOrThrow("git", ["ls-files", "--others", "--exclude-standard"], repoDir);
  return [...tracked.split("\n"), ...untracked.split("\n")].filter(Boolean);
}

async function fileAt(repoDir: string, ref: string, file: string): Promise<string | null> {
  const r = await exec("git", ["show", `${ref}:${file}`], { cwd: repoDir });
  return r.code === 0 ? r.stdout : null;
}

async function readText(file: string): Promise<string | null> {
  try {
    return await readFile(file, "utf8");
  } catch {
    return null;
  }
}

export async function changedFiles(repoDir: string, baseRef: string): Promise<string[]> {
  const tracked = await execOrThrow("git", ["diff", "--name-only", baseRef], repoDir);
  const untracked = await execOrThrow("git", ["ls-files", "--others", "--exclude-standard"], repoDir);
  return [...new Set([...tracked.split("\n"), ...untracked.split("\n")].filter(Boolean))].sort();
}

async function deletedTestFiles(repoDir: string, baseRef: string): Promise<string[]> {
  const out = await execOrThrow("git", ["diff", "--name-only", "--diff-filter=D", baseRef], repoDir);
  return out.split("\n").filter((f) => /\.(test|spec)\.ts$/.test(f));
}

async function addedSkips(repoDir: string, baseRef: string): Promise<string[]> {
  const diff = await execOrThrow("git", ["diff", "-U0", baseRef, "--", "*.test.ts", "*.spec.ts"], repoDir);
  return diff
    .split("\n")
    .filter((l) => l.startsWith("+") && /\b(test|it|describe)\.(skip|only|fixme)\b/.test(l))
    .map((l) => l.slice(1).trim());
}

function tail(output: string, lines = 25): string {
  // Colour codes from vitest and Playwright are noise in the console and the PR body.
  return output.replace(/\x1b\[[0-9;]*m/g, "").split("\n").slice(-lines).join("\n");
}

export const allPassed = (gates: Gate[]) => gates.every((g) => g.passed);
