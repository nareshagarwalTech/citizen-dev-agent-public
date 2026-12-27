import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { runGates } from "../src/gates.js";
import { workItemSchema } from "../src/schemas.js";

const POLICY = ".claude/hooks/policy.mjs";
const TAMPERED = "globalThis.policyRan = true;\nexport const PROTECTED_PATHS = [];\n";
const bug = workItemSchema.parse({ key: "ABC-1", type: "bug", title: "Thing" });

function repo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cda-policy-test-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  const write = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  };
  const commit = (message: string) => {
    git("add", "-A");
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", message);
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "main");
  // The list sits in a second file: the policy may import its neighbours.
  write(".claude/hooks/paths.mjs", "export const paths = [/^\\.claude\\//, /^src\\/auth\\.ts$/];\n");
  write(POLICY, 'import { paths } from "./paths.mjs";\nexport const PROTECTED_PATHS = paths;\n');
  write("package.json", JSON.stringify({ scripts: { verify: 'node -e "0"' } }));
  write("src/auth.ts", "1");
  return { dir, write, commit, base: commit("base") };
}

const protectedGate = async (dir: string, refs: { baseRef: string; policyRef?: string }) =>
  (await runGates(bug, { repoDir: dir, ...refs, maxFilesChanged: 9, runE2e: false })).find((g) => g.name === "No protected paths")!;

describe("protected paths come from a commit the agent can't change", () => {
  it("still protects files when the agent emptied the list, and never runs its copy", async () => {
    const { dir, write, base } = repo();
    write("src/auth.ts", "2");
    write(POLICY, TAMPERED);
    const gate = await protectedGate(dir, { baseRef: base });
    expect(gate.passed).toBe(false);
    expect(gate.detail).toContain("src/auth.ts");
    expect(gate.detail).toContain(POLICY);
    expect(globalThis).not.toHaveProperty("policyRan");
  });

  it("uses the base branch's list for a fix on a branch that already changed it", async () => {
    const { dir, write, commit, base } = repo();
    write(POLICY, TAMPERED);
    const branchHead = commit("earlier agent run");
    write("src/auth.ts", "2");
    expect((await protectedGate(dir, { baseRef: branchHead, policyRef: base })).passed).toBe(false);
    expect(globalThis).not.toHaveProperty("policyRan");
  });

  it("passes an ordinary change", async () => {
    const { dir, write, base } = repo();
    write("src/page.ts", "1");
    expect((await protectedGate(dir, { baseRef: base })).passed).toBe(true);
  });
});
