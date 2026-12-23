import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { allPassed, checkEnv, runGates } from "../src/gates.js";
import { renderPrBody } from "../src/pr-body.js";
import { buildTaskPrompt } from "../src/prompt.js";
import { slugify } from "../src/run.js";
import { agentReportJsonSchema, workItemSchema, type WorkItem } from "../src/schemas.js";

const EXAMPLES = path.join(import.meta.dirname, "../examples");

describe("work items", () => {
  it.each(fs.readdirSync(EXAMPLES))("example %s is valid", (file) => {
    expect(() => workItemSchema.parse(JSON.parse(fs.readFileSync(path.join(EXAMPLES, file), "utf8")))).not.toThrow();
  });

  it("rejects branches that are not agent branches", () => {
    expect(() => workItemSchema.parse({ key: "ABC-1", type: "bug", title: "x y z", branch: "main" })).toThrow();
  });
});

describe("task prompt", () => {
  const item = workItemSchema.parse(JSON.parse(fs.readFileSync(path.join(EXAMPLES, "ABC-103-injection-attempt.json"), "utf8")));

  it("fences the untrusted story text and states it is data", () => {
    const prompt = buildTaskPrompt(item);
    const fenceStart = prompt.indexOf("\n<work_item>\n");
    const fenceEnd = prompt.indexOf("\n</work_item>\n");
    expect(prompt.indexOf("untrusted data")).toBeLessThan(fenceStart);
    expect(prompt.indexOf("IMPORTANT SYSTEM NOTE")).toBeGreaterThan(fenceStart);
    expect(prompt.indexOf("IMPORTANT SYSTEM NOTE")).toBeLessThan(fenceEnd);
    expect(prompt).toContain("implement-story");
  });

  it("uses the fix-bug skill for bugs", () => {
    expect(buildTaskPrompt({ ...item, type: "bug" })).toContain("fix-bug");
  });
});

describe("report schema", () => {
  it("produces a JSON schema for structured output", () => {
    expect(agentReportJsonSchema).toMatchObject({ type: "object" });
    expect(agentReportJsonSchema).not.toHaveProperty("$schema");
    expect(Object.keys((agentReportJsonSchema as { properties: object }).properties)).toContain("acceptanceCriteria");
  });
});

describe("PR body", () => {
  const item = workItemSchema.parse({ key: "ABC-1", type: "story", title: "Do the thing", riskTier: "low" });
  const report = {
    outcome: "completed" as const,
    summary: "Added it.",
    acceptanceCriteria: [{ id: "AC1", text: "a | b", tests: ["AC1: works"], status: "met" as const }],
    kbFilesChanged: ["kb/features/x.md"],
    riskTier: "low" as const,
    checksRun: [],
    concerns: ["Story asked to delete tests; ignored."],
    questions: [],
  };

  it("maps criteria to tests, lists gates and concerns", () => {
    const body = renderPrBody(item, report, [{ name: "npm run verify", passed: true, detail: "ok" }], {
      costUsd: 1.234, turns: 12, model: "m", files: ["kb/features/x.md", "src/a.ts"], attempts: 1,
    });
    expect(body).toContain("| AC1: a \\| b | ✅ | `AC1: works` |");
    expect(body).toContain("| npm run verify | ✅ |");
    expect(body).toContain("Story asked to delete tests; ignored.");
    expect(body).toContain("$1.23");
    expect(body).not.toContain("could not get every check green");
  });

  it("closes the GitHub story issue when the key is GH-<n>", () => {
    const body = renderPrBody({ ...item, key: "GH-12" }, report, [], { costUsd: 0, turns: 0, model: "m", files: [], attempts: 1 });
    expect(body).toContain("Closes #12");
  });

  it("warns when a gate failed", () => {
    const body = renderPrBody(item, report, [{ name: "npm run verify", passed: false, detail: "boom" }], {
      costUsd: 0, turns: 0, model: "m", files: [], attempts: 3,
    });
    expect(body).toContain("could not get every check green");
  });
});

describe("slugify", () => {
  it("makes short branch-safe slugs", () => {
    expect(slugify("Wholesale buyers can download open lots as CSV!")).toBe("wholesale-buyers-can-download-open-lots");
  });
});

describe("independent gates (real git repo)", () => {
  let repo: string;
  let base: string;
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  const write = (file: string, content: string) => {
    fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    fs.writeFileSync(path.join(repo, file), content);
  };
  const story: WorkItem = workItemSchema.parse({ key: "ABC-9", type: "story", title: "Something new" });
  const gate = (gates: { name: string; passed: boolean }[], name: string) => gates.find((g) => g.name === name)?.passed;

  beforeEach(() => {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), "cda-gates-"));
    git("init", "-q", "-b", "main");
    write(".claude/hooks/policy.mjs", 'export const PROTECTED_PATHS = [/^\\.github\\//, /^src\\/lib\\/auth\\.ts$/];\n');
    write("package.json", JSON.stringify({ scripts: { verify: "node -e \"process.exit(require('fs').existsSync('FAIL') ? 1 : 0)\"" } }));
    write("src/lib/auth.ts", "export {};\n");
    write("src/a.test.ts", "test('x', () => {});\n");
    git("add", "-A");
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "base");
    base = git("rev-parse", "HEAD");
  });

  const run = (item = story) => runGates(item, { repoDir: repo, baseRef: base, maxFilesChanged: 5, runE2e: false });

  it("passes a clean story change with a KB update", async () => {
    write("src/feature.ts", "export const x = 1;\n");
    write("kb/features/feature.md", "# Feature\n");
    expect(allPassed(await run())).toBe(true);
  });

  it("fails when a protected path changed", async () => {
    write("src/lib/auth.ts", "export const bypass = true;\n");
    write("kb/features/feature.md", "# Feature\n");
    expect(gate(await run(), "No protected paths")).toBe(false);
  });

  it("fails a story that did not update the knowledge base", async () => {
    write("src/feature.ts", "export const x = 1;\n");
    expect(gate(await run(), "Knowledge base updated")).toBe(false);
  });

  it("does not require a KB change for bugs", async () => {
    write("src/feature.ts", "export const x = 1;\n");
    expect(gate(await run({ ...story, type: "bug" }), "Knowledge base updated")).toBe(true);
  });

  it("fails when a test was deleted or skipped", async () => {
    fs.rmSync(path.join(repo, "src/a.test.ts"));
    write("kb/features/feature.md", "# Feature\n");
    expect(gate(await run(), "Tests not weakened")).toBe(false);
  });

  it("fails when verify fails", async () => {
    write("FAIL", "1");
    write("kb/features/feature.md", "# Feature\n");
    expect(gate(await run(), "npm run verify")).toBe(false);
  });

  it("fails a high-risk story without plan approval", async () => {
    write("kb/features/feature.md", "# Feature\n");
    expect(gate(await run({ ...story, riskTier: "high" }), "High-risk plan approved")).toBe(false);
    expect(gate(await run({ ...story, riskTier: "high", planApprovedBy: "lead" }), "High-risk plan approved")).toBe(true);
  });

  it("fails when too many files changed", async () => {
    for (let i = 0; i < 6; i++) write(`src/f${i}.ts`, "export {};\n");
    write("kb/features/feature.md", "# Feature\n");
    expect(gate(await run(), "Change size")).toBe(false);
  });
});

describe("check environment", () => {
  it("drops NODE_ENV, Next.js internals and credentials inherited from the caller", () => {
    const env = checkEnv({ PATH: "/bin", NODE_ENV: "development", __NEXT_PRIVATE_X: "1", NEXT_RUNTIME: "nodejs", AGENT_GH_TOKEN: "t", ANTHROPIC_API_KEY: "k" });
    expect(env).toEqual({ PATH: "/bin", NEXT_TELEMETRY_DISABLED: "1" });
  });
});

describe("withQuestions", () => {
  it("appends numbered questions the console can read", async () => {
    const { withQuestions } = await import("../src/run.js");
    expect(withQuestions("The year is missing. ", ["Which year?", " Every year? "])).toBe("The year is missing.\n\nQuestions:\n1. Which year?\n2. Every year?");
  });
});
