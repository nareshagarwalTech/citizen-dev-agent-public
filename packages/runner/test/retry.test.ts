import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { commitAndPush } from "../src/github.js";
import { runWorkItem } from "../src/run.js";

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

function repoWithRemote() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cda-retry-"));
  const remote = path.join(root, "remote.git");
  const work = path.join(root, "work");
  git(root, "init", "-q", "--bare", "-b", "main", remote);
  git(root, "clone", "-q", remote, work);
  git(work, "config", "user.email", "t@example.invalid");
  git(work, "config", "user.name", "t");
  fs.writeFileSync(path.join(work, "a.txt"), "base\n");
  git(work, "add", "-A");
  git(work, "commit", "-qm", "base");
  git(work, "push", "-q", "origin", "main");
  return { root, remote, work };
}

describe("retrying a story", () => {
  it("replaces what an earlier run left on the agent branch", async () => {
    const { work, remote } = repoWithRemote();
    const branch = "agent/GH-1-thing";
    // The earlier run's commit on the agent branch.
    git(work, "checkout", "-qb", branch);
    fs.writeFileSync(path.join(work, "old.txt"), "first run\n");
    git(work, "add", "-A");
    git(work, "commit", "-qm", "first run");
    git(work, "push", "-q", "origin", branch);
    // The retry rebuilds from main.
    git(work, "checkout", "-q", "main");
    fs.writeFileSync(path.join(work, "new.txt"), "retry\n");

    await expect(commitAndPush(work, branch, "retry")).rejects.toThrow(/git push failed/);
    git(work, "checkout", "-q", "main");
    git(work, "branch", "-qD", branch);
    fs.writeFileSync(path.join(work, "new.txt"), "retry\n");
    const { sha, branch: pushed } = await commitAndPush(work, branch, "retry", true);
    expect(pushed).toBe(branch);
    expect(git(remote, "rev-parse", branch)).toBe(sha);
    expect(git(remote, "ls-tree", "--name-only", branch).split("\n").sort()).toEqual(["a.txt", "new.txt"]);
  });

  it("never force-pushes a branch that is not the agent's", async () => {
    const { work } = repoWithRemote();
    git(work, "checkout", "-qb", "feature/x");
    fs.writeFileSync(path.join(work, "x.txt"), "x\n");
    git(work, "add", "-A");
    git(work, "commit", "-qm", "x");
    git(work, "push", "-q", "origin", "feature/x");
    git(work, "checkout", "-q", "main");
    fs.writeFileSync(path.join(work, "y.txt"), "y\n");
    await expect(commitAndPush(work, "feature/x", "y", true)).rejects.toThrow(/git push failed/);
  });
});

describe("a runner error", () => {
  it("still ends as a recorded failed run with the reason", async () => {
    const { root, work } = repoWithRemote();
    fs.writeFileSync(path.join(work, "dirty.txt"), "uncommitted\n");
    const runsDir = path.join(root, "runs");
    const summary = await runWorkItem(
      { key: "GH-1", type: "story", title: "Thing", riskTier: "low", description: "d", acceptanceCriteria: [{ id: "AC1", text: "t" }] } as never,
      { repoDir: work, baseBranch: "main", model: "m", effort: "low", maxBudgetUsd: 1, maxTurns: 1, maxFilesChanged: 5, maxFixAttempts: 0, runE2e: false, push: false, runsDir, runId: "r1" },
    );
    expect(summary.status).toBe("failed");
    const saved = JSON.parse(fs.readFileSync(path.join(runsDir, "r1", "summary.json"), "utf8"));
    expect(saved.status).toBe("failed");
    expect(saved.error).toMatch(/^Runner error: Target repo has uncommitted changes/);
    expect(saved.timing.totalMs).toBeGreaterThanOrEqual(0);
    const events = fs.readFileSync(path.join(runsDir, "r1", "events.jsonl"), "utf8");
    expect(events).toMatch(/Runner error: Target repo has uncommitted changes/);
  });
});

describe("effort by risk", () => {
  it("keeps high effort for high-risk work and uses medium otherwise", async () => {
    const { effortFor } = await import("../src/run.js");
    expect(effortFor("high")).toBe("high");
    expect(effortFor("medium")).toBe("medium");
    expect(effortFor("low")).toBe("medium");
  });
});

describe("a retry the token may not push over", () => {
  it("moves the rebuild to a new branch when replacing would change a workflow", async () => {
    const { work, remote } = repoWithRemote();
    const branch = "agent/GH-2-thing";
    git(work, "push", "-q", "origin", `main:${branch}`);
    // GitHub refuses a token without `workflow` scope; a hook plays that part for the old branch only.
    const hook = path.join(remote, "hooks", "pre-receive");
    fs.writeFileSync(hook, `#!/bin/sh\nwhile read old new ref; do\n  if [ "$ref" = "refs/heads/${branch}" ]; then echo "refusing to allow a Personal Access Token to create or update workflow \\\`.github/workflows/agent.yml\\\` without \\\`workflow\\\` scope" >&2; exit 1; fi\ndone\n`);
    fs.chmodSync(hook, 0o755);
    fs.writeFileSync(path.join(work, "new.txt"), "retry\n");
    const { branch: pushed, sha } = await commitAndPush(work, branch, "retry", true);
    expect(pushed).toBe(`${branch}-r2`);
    expect(git(remote, "rev-parse", pushed)).toBe(sha);
  });
});
