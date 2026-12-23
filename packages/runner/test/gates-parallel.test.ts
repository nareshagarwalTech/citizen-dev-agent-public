import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { runGates, verifyParts } from "../src/gates.js";
import { workItemSchema } from "../src/schemas.js";

function repo(scripts: Record<string, string>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cda-par-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  fs.mkdirSync(path.join(dir, ".claude/hooks"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".claude/hooks/policy.mjs"), "export const PROTECTED_PATHS = [];\n");
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ scripts }));
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "base");
  const base = git("rev-parse", "HEAD");
  fs.mkdirSync(path.join(dir, "kb"), { recursive: true });
  fs.writeFileSync(path.join(dir, "kb/x.md"), "# x\n");
  return { dir, base };
}

describe("verify parts", () => {
  it("splits a chain of npm scripts and marks the ones that use Next.js", async () => {
    const { dir } = repo({ lint: "eslint", typecheck: "next typegen && tsc --noEmit", test: "vitest run", verify: "npm run lint && npm run typecheck && npm run test" });
    expect(await verifyParts(dir)).toEqual([
      { name: "lint", usesNext: false },
      { name: "typecheck", usesNext: true },
      { name: "test", usesNext: false },
    ]);
  });

  it("falls back to one command for anything else", async () => {
    expect(await verifyParts(repo({ verify: "eslint && vitest run" }).dir)).toBeNull();
    expect(await verifyParts(repo({ verify: "npm run missing" }).dir)).toBeNull();
    expect(await verifyParts(repo({}).dir)).toBeNull();
  });

  it("reports each failing part and skips the build and e2e when verify fails", async () => {
    const ok = 'node -e "0"';
    const { dir, base } = repo({ lint: 'node -e "console.log(\'lint broke\');process.exit(1)"', typecheck: `${ok} next`, test: ok, build: 'node -e "require(\'fs\').writeFileSync(\'built\',\'\')"', verify: "npm run lint && npm run typecheck && npm run test" });
    const story = workItemSchema.parse({ key: "ABC-1", type: "story", title: "Thing" });
    const gates = await runGates(story, { repoDir: dir, baseRef: base, maxFilesChanged: 5, runE2e: true });
    const verify = gates.find((g) => g.name === "npm run verify")!;
    expect(verify.passed).toBe(false);
    expect(verify.detail).toMatch(/npm run lint\n[\s\S]*lint broke/);
    expect(verify.detail).not.toMatch(/npm run test/);
    expect(gates.find((g) => g.name === "Build + e2e")).toBeUndefined();
    // The build ran alongside, after the Next.js part.
    expect(fs.existsSync(path.join(dir, "built"))).toBe(true);
  });
});
