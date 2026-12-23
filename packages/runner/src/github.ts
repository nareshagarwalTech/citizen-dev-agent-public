import { exec, execOrThrow } from "./exec.js";

export type RepoRef = { owner: string; repo: string };

/**
 * Commits the working tree on the agent branch and pushes it. Git identity is the bot's, not a person's.
 * `replace`: the run rebuilt the work from the base branch (a story retry), so it replaces what an earlier run left on
 * the agent's own branch. The lease is the branch tip seen now, so anything pushed in the meantime is never overwritten.
 */
export async function commitAndPush(repoDir: string, branch: string, message: string, replace = false): Promise<{ sha: string; branch: string }> {
  await execOrThrow("git", ["checkout", "-B", branch], repoDir);
  await execOrThrow("git", ["add", "-A"], repoDir);
  await execOrThrow(
    "git",
    [
      "-c",
      "user.name=citizen-dev-agent[bot]",
      "-c",
      "user.email=citizen-dev-agent@users.noreply.github.com",
      "commit",
      "-m",
      message,
    ],
    repoDir,
  );
  const args = ["push", "-u", "origin", branch];
  if (replace && branch.startsWith("agent/")) {
    const remote = await exec("git", ["ls-remote", "origin", `refs/heads/${branch}`], { cwd: repoDir });
    const tip = remote.output.trim().split(/\s+/)[0];
    if (remote.code === 0 && /^[0-9a-f]{40}$/.test(tip ?? "")) args.splice(1, 0, `--force-with-lease=refs/heads/${branch}:${tip}`);
  }
  let pushed = branch;
  let push = await exec("git", args, { cwd: repoDir });
  // Replacing the branch also replaces any workflow file main changed since it was cut, which the agent's token may not
  // do (no `workflow` scope, on purpose). A new branch from main changes no workflow, so the rebuild goes there.
  if (push.code !== 0 && replace && /without `?workflow`? scope/i.test(push.output)) {
    pushed = await freeBranchName(repoDir, branch);
    await execOrThrow("git", ["branch", "-m", pushed], repoDir);
    push = await exec("git", ["push", "-u", "origin", pushed], { cwd: repoDir });
  }
  if (push.code !== 0) throw new Error(`git push failed:\n${push.output}`);
  return { sha: await execOrThrow("git", ["rev-parse", "HEAD"], repoDir), branch: pushed };
}

/** `<branch>-r2`, `-r3`, ...: the first that doesn't exist on the remote. */
async function freeBranchName(repoDir: string, branch: string): Promise<string> {
  const base = branch.replace(/-r\d+$/, "");
  for (let n = 2; n < 50; n++) {
    const name = `${base}-r${n}`;
    const found = await exec("git", ["ls-remote", "--exit-code", "origin", `refs/heads/${name}`], { cwd: repoDir });
    if (found.code !== 0) return name;
  }
  throw new Error(`No free branch name for ${base}`);
}

/** Closes the open PR left on an older branch, pointing at the one that replaces it. */
export async function closeSupersededPullRequest(ref: RepoRef, token: string, oldBranch: string, replacement: { url: string; number: number }): Promise<void> {
  const api = `https://api.github.com/repos/${ref.owner}/${ref.repo}`;
  const headers = { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "citizen-dev-agent" };
  const res = await fetch(`${api}/pulls?head=${ref.owner}:${encodeURIComponent(oldBranch)}&state=open`, { headers });
  if (!res.ok) return;
  for (const old of (await res.json()) as Array<{ number: number }>) {
    if (old.number === replacement.number) continue;
    await fetch(`${api}/issues/${old.number}/comments`, {
      method: "POST",
      headers,
      body: JSON.stringify({ body: `Superseded by #${replacement.number}: Claude rebuilt this story from main on a new branch (${replacement.url}).` }),
    });
    await fetch(`${api}/pulls/${old.number}`, { method: "PATCH", headers, body: JSON.stringify({ state: "closed" }) });
  }
}

export async function repoFromRemote(repoDir: string): Promise<RepoRef> {
  const url = await execOrThrow("git", ["remote", "get-url", "origin"], repoDir);
  const match = url.match(/github\.com[:/]([^/]+)\/([^/.]+)(\.git)?$/);
  if (!match) throw new Error(`Cannot parse GitHub repo from remote ${url}`);
  return { owner: match[1], repo: match[2] };
}

/** Opens (or finds) the PR for the branch. Uses the REST API with a token scoped to the app repo only. */
export async function openOrUpdatePullRequest(
  ref: RepoRef,
  token: string,
  pr: { branch: string; base: string; title: string; body: string; draft: boolean; labels: string[] },
  /** For a bug fixed on an existing PR: add the report as a comment and keep the story's description. */
  existingPr: "replace-body" | "comment" = "replace-body",
): Promise<{ url: string; number: number }> {
  const api = `https://api.github.com/repos/${ref.owner}/${ref.repo}`;
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "citizen-dev-agent",
  };

  const existing = await fetch(`${api}/pulls?head=${ref.owner}:${encodeURIComponent(pr.branch)}&state=open`, { headers });
  if (!existing.ok) throw new Error(`GitHub list PRs failed: ${existing.status} ${await existing.text()}`);
  const open = (await existing.json()) as Array<{ number: number; html_url: string; node_id: string; draft?: boolean }>;

  let number: number;
  let url: string;
  if (open.length > 0) {
    ({ number, html_url: url } = open[0]);
    if (existingPr === "comment") {
      await fetch(`${api}/issues/${number}/comments`, { method: "POST", headers, body: JSON.stringify({ body: pr.body }) });
    } else {
      await fetch(`${api}/pulls/${number}`, { method: "PATCH", headers, body: JSON.stringify({ title: pr.title, body: pr.body }) });
      // A retry that now passes takes the earlier draft out of draft (REST cannot; GraphQL can).
      if (open[0].draft && !pr.draft) {
        await fetch("https://api.github.com/graphql", {
          method: "POST",
          headers,
          body: JSON.stringify({ query: "mutation($id: ID!) { markPullRequestReadyForReview(input: { pullRequestId: $id }) { clientMutationId } }", variables: { id: open[0].node_id } }),
        });
      }
    }
    // Drop the opposite verdict label left by an earlier run.
    for (const stale of ["ready-for-review", "needs-human"].filter((l) => !pr.labels.includes(l))) {
      await fetch(`${api}/issues/${number}/labels/${stale}`, { method: "DELETE", headers });
    }
  } else {
    const created = await fetch(`${api}/pulls`, {
      method: "POST",
      headers,
      body: JSON.stringify({ title: pr.title, head: pr.branch, base: pr.base, body: pr.body, draft: pr.draft }),
    });
    if (!created.ok) throw new Error(`GitHub create PR failed: ${created.status} ${await created.text()}`);
    ({ number, html_url: url } = (await created.json()) as { number: number; html_url: string });
  }

  if (pr.labels.length) {
    await fetch(`${api}/issues/${number}/labels`, { method: "POST", headers, body: JSON.stringify({ labels: pr.labels }) });
  }
  return { url, number };
}
