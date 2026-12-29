import { getEnv } from "@/lib/env";
import { parsePreviewBuild, safePreviewUrl, type PreviewBuild } from "@/lib/live-preview";

/** Read-only GitHub lookups for the console: preview deployments and agent runs in Actions. */

async function gh<T>(path: string): Promise<T | null> {
  const env = getEnv();
  if (!env.AGENT_GH_TOKEN) return null;
  const res = await fetch(`https://api.github.com/repos/${env.GITHUB_REPO}${path}`, {
    headers: {
      Authorization: `Bearer ${env.AGENT_GH_TOKEN}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "citizen-dev-agent-console",
    },
    signal: AbortSignal.timeout(15_000),
    cache: "no-store",
  });
  return res.ok ? ((await res.json()) as T) : null;
}

/**
 * Latest successful preview deployment for a branch (Vercel records deployments on GitHub).
 * Null until Vercel is connected and has built the branch.
 */
export async function previewUrlForBranch(branch: string): Promise<{ url: string; state: string } | null> {
  const deployments = await gh<Array<{ id: number; environment: string }>>(`/deployments?ref=${encodeURIComponent(branch)}&per_page=5`);
  for (const d of deployments ?? []) {
    const statuses = await gh<Array<{ state: string; environment_url?: string; target_url?: string }>>(`/deployments/${d.id}/statuses?per_page=1`);
    const latest = statuses?.[0];
    if (latest) return { url: latest.environment_url || latest.target_url || "", state: latest.state };
  }
  // The Vercel GitHub app may not record GitHub deployments; it keeps a status comment on the PR instead.
  const owner = getEnv().GITHUB_REPO.split("/")[0];
  const prs = await gh<Array<{ number: number }>>(`/pulls?head=${owner}:${encodeURIComponent(branch)}&state=open`);
  if (!prs?.[0]) return null;
  const comments = await gh<Array<{ user: { login: string }; body: string }>>(`/issues/${prs[0].number}/comments?per_page=50`);
  const vercel = comments?.filter((c) => c.user.login === "vercel[bot]").at(-1);
  return vercel ? parseVercelComment(vercel.body) : null;
}

/** The preview build of a branch with the version it serves, also while it is still building. Null when there is none yet. */
export async function previewBuild(branch: string): Promise<PreviewBuild | null> {
  const owner = getEnv().GITHUB_REPO.split("/")[0];
  const prs = await gh<Array<{ number: number }>>(`/pulls?head=${owner}:${encodeURIComponent(branch)}&state=open`);
  if (prs?.[0]) {
    const comments = await gh<Array<{ user: { login: string }; body: string }>>(`/issues/${prs[0].number}/comments?per_page=100`);
    const vercel = comments?.filter((c) => c.user.login === "vercel[bot]").at(-1);
    const build = vercel ? parsePreviewBuild(vercel.body) : null;
    if (build) return build;
  }
  // Without the comment, the deployments GitHub records say the same.
  const [d] = (await gh<Array<{ id: number }>>(`/deployments?ref=${encodeURIComponent(branch)}&per_page=1`)) ?? [];
  if (!d) return null;
  const [latest] = (await gh<Array<{ state: string; environment_url?: string; log_url?: string }>>(`/deployments/${d.id}/statuses?per_page=1`)) ?? [];
  const url = safePreviewUrl(latest?.environment_url);
  const state = latest?.state === "success" ? "ready" : /error|failure/.test(latest?.state ?? "") ? "failed" : "building";
  return state === "ready" && !url ? null : { state, url, version: String(d.id), logUrl: latest?.log_url || null };
}

/** The paths a pull request changes. Empty when GitHub can't be read. */
export async function prPaths(prUrl: string): Promise<string[]> {
  const n = prUrl.match(/\/pull\/(\d+)/)?.[1];
  const files = n ? await gh<Array<{ filename: string }>>(`/pulls/${n}/files?per_page=100`) : null;
  return (files ?? []).map((f) => f.filename);
}

/** Reads the preview link and state from the Vercel bot's PR comment table. */
export function parseVercelComment(body: string): { url: string; state: string } | null {
  const state = body.match(/status\/([a-z]+)\.svg/i)?.[1]?.toLowerCase() ?? "unknown";
  const url = body.match(/\[Preview\]\((https:\/\/[a-z0-9.-]+\.vercel\.app[^)\s]*)\)/i)?.[1];
  if (url) return { url, state };
  // A failed build has no preview link: point at its Vercel log instead.
  if (state === "error" || state === "canceled") {
    const log = body.match(/\]\((https:\/\/vercel\.com\/[^)\s]+)\)\s*\|[^|]*\|\s*<relative-time/i)?.[1] ?? body.match(/\[(?:Error|Canceled)\]\((https:\/\/vercel\.com\/[^)\s]+)\)/i)?.[1];
    return { url: log ?? "", state };
  }
  return null;
}

/**
 * The build agent writes "turns: N · attempts: N · cost: $X" into the PR description (story builds) or a PR comment
 * (bug fixes on an existing PR). Runs in GitHub Actions can't report to a console without a callback token, so the
 * console reads the real cost back from there.
 */
export function parseRunMeta(text: string): { turns: number; costUsd: number } | null {
  const m = text.match(/turns: (\d+) · attempts: \d+ · cost: \$([\d.]+)/);
  return m ? { turns: Number(m[1]), costUsd: Number(m[2]) } : null;
}

export async function runMetaFromPr(prUrl: string, kind: "story" | "bug"): Promise<{ turns: number; costUsd: number } | null> {
  const n = prUrl.match(/\/pull\/(\d+)/)?.[1];
  if (!n) return null;
  if (kind === "story") {
    const pr = await gh<{ body: string | null }>(`/pulls/${n}`);
    return pr?.body ? parseRunMeta(pr.body) : null;
  }
  const comments = await gh<Array<{ body: string }>>(`/issues/${n}/comments?per_page=100`);
  const last = comments?.map((c) => parseRunMeta(c.body)).filter(Boolean).at(-1);
  return last ?? null;
}

/** Whether a PR was merged, and by whom. Null when it can't be read. */
export async function prState(prUrl: string): Promise<{ merged: boolean; mergedAt: string | null; mergedBy: string | null; state: string } | null> {
  const n = prUrl.match(/\/pull\/(\d+)/)?.[1];
  if (!n) return null;
  const pr = await gh<{ merged: boolean; merged_at: string | null; merged_by: { login: string } | null; state: string }>(`/pulls/${n}`);
  return pr ? { merged: pr.merged, mergedAt: pr.merged_at, mergedBy: pr.merged_by?.login ?? null, state: pr.state } : null;
}

/** Same slug rule as the runner, so the console can find the branch an Actions run pushed. */
export function agentBranch(key: string, title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return `agent/${key}-${slug}`;
}

export type ActionsRunState = {
  status: "queued" | "in_progress" | "completed" | "unknown";
  conclusion: string | null;
  htmlUrl: string | null;
  /** The workflow run's id, to read its annotations. */
  id: number | null;
  /** Wall time of the finished workflow, queue excluded. */
  workflowMs: number | null;
  pr: { url: string; draft: boolean; updatedAt?: string | null } | null;
};

type WorkflowRun = { id: number; status: string; conclusion: string | null; html_url: string; created_at: string; display_title?: string; run_started_at?: string; updated_at?: string };

/** Console run ids (see newRunId), e.g. GH-12-20261227034912. */
const RUN_ID = /(?<![\w-])[A-Z][A-Z0-9]+-\d+-\d{14}(?![\w-])/;

/** The console run id a job log names: GitHub prints each step's environment, and the agent step has RUN_ID. */
export function runIdFromLog(text: string): string | null {
  const line = text.split(/\r?\n/).find((l) => /^(?:\S+Z )?\s*RUN_ID: /.test(l));
  return line?.match(RUN_ID)?.[0] ?? null;
}

/** Console run id by finished workflow run (null: its log names none). A finished run's log doesn't change. */
const workflowRunIds = new Map<number, string | null>();

/** Undefined when the log can't be read (yet). */
async function runIdOfFinished(workflowRunId: number): Promise<string | null | undefined> {
  const known = workflowRunIds.get(workflowRunId);
  if (known !== undefined) return known;
  const jobs = await gh<{ jobs: Array<{ id: number }> }>(`/actions/runs/${workflowRunId}/jobs?per_page=10`);
  if (!jobs?.jobs.length) return undefined;
  let found: string | null = null;
  for (const job of jobs.jobs) {
    const text = await jobLog(job.id);
    if (text === null) return undefined;
    found ??= runIdFromLog(text);
  }
  workflowRunIds.set(workflowRunId, found);
  return found;
}

/** GitHub can take a moment to publish a finished run's log; after this long, stop waiting for it. */
const LOG_GRACE_MS = 15 * 60_000;

/**
 * The workflow run that belongs to a console run. Time alone can't tell builds started close together apart, so a run
 * counts only when it names this run id: in its title (when the workflow sets `run-name`) or, once finished, in its log.
 * `alone`: no other build started around the same time, so a run that names nobody can only be this one.
 */
async function findWorkflowRun(build: { id: string; startedAt: Date; alone: boolean }): Promise<WorkflowRun | "pending" | null> {
  const list = await gh<{ workflow_runs: WorkflowRun[] }>(`/actions/runs?event=repository_dispatch&per_page=50`);
  const candidates = (list?.workflow_runs ?? [])
    .filter((r) => Date.parse(r.created_at) >= build.startedAt.getTime() - 60_000)
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  const titled = (r: WorkflowRun) => r.display_title?.match(RUN_ID)?.[0];
  const exact = candidates.find((r) => titled(r) === build.id);
  if (exact) return exact;

  const unnamed: WorkflowRun[] = [];
  let pending = false;
  for (const r of candidates.filter((c) => !titled(c))) {
    if (r.status !== "completed") {
      unnamed.push(r);
      pending = true;
      continue;
    }
    const id = await runIdOfFinished(r.id);
    if (id === build.id) return r;
    if (id) continue; // another build's
    if (id === undefined && Date.now() - Date.parse(r.updated_at ?? r.created_at) < LOG_GRACE_MS) pending = true;
    else unnamed.push(r);
  }
  if (build.alone && unnamed.length) return unnamed[0];
  return pending ? "pending" : null;
}

/** The state of the agent workflow run for this console run, and the PR open on its branch. */
export async function actionsRunState(build: { id: string; startedAt: Date; alone: boolean }, branch: string): Promise<ActionsRunState> {
  const found = await findWorkflowRun(build);
  const run = found === "pending" ? null : found;
  const owner = getEnv().GITHUB_REPO.split("/")[0];
  const prs = await gh<Array<{ html_url: string; draft: boolean; updated_at?: string }>>(`/pulls?head=${owner}:${encodeURIComponent(branch)}&state=open`);
  return {
    // "pending": this build's run is one of several still going, and nothing says which yet.
    status: found === "pending" ? "in_progress" : run ? (["queued", "in_progress", "completed"].includes(run.status) ? (run.status as ActionsRunState["status"]) : "in_progress") : "unknown",
    conclusion: run?.conclusion ?? null,
    htmlUrl: run?.html_url ?? null,
    id: run?.id ?? null,
    workflowMs: run?.run_started_at && run.updated_at && run.status === "completed" ? Date.parse(run.updated_at) - Date.parse(run.run_started_at) : null,
    pr: prs?.[0] ? { url: prs[0].html_url, draft: prs[0].draft, updatedAt: prs[0].updated_at ?? null } : null,
  };
}

export type ActionsReport = {
  /** Why Claude stopped (failed checks, its question or blocker, its concerns), when it opened no ready PR. */
  stopReason: string | null;
  metrics: {
    status?: string;
    costUsd?: number;
    turns?: number;
    timing?: { agentMs: number; gatesMs: number; totalMs: number; attempts: number; model: string } | null;
    /** The orchestrator's independent checks, with the last lines of each one's output. */
    gates?: Array<{ name: string; passed: boolean; detail: string }>;
    prUrl?: string | null;
    branch?: string | null;
  } | null;
};

/** What the agent workflow reported in its annotations: "Claude run metrics" (always) and "Claude stopped (…)". */
export async function actionsReport(workflowRunId: number): Promise<ActionsReport> {
  const out: ActionsReport = { stopReason: null, metrics: null };
  const jobs = await gh<{ jobs: Array<{ id: number }> }>(`/actions/runs/${workflowRunId}/jobs?per_page=10`);
  for (const job of jobs?.jobs ?? []) {
    const notes = await gh<Array<{ title: string | null; message: string }>>(`/check-runs/${job.id}/annotations?per_page=50`);
    for (const n of notes ?? []) {
      if (n.title?.startsWith("Claude stopped")) out.stopReason ??= n.message;
      if (n.title === "Claude run metrics") {
        try {
          out.metrics ??= JSON.parse(n.message);
        } catch {
          // A malformed annotation leaves the metrics unknown.
        }
      }
    }
  }
  // The console's token may not read check-run annotations (Checks: read): the same lines are in the job's log.
  if (!out.metrics || !out.stopReason) {
    for (const job of jobs?.jobs ?? []) {
      const text = await jobLog(job.id);
      if (!text) continue;
      const fromLog = reportFromLog(text);
      out.metrics ??= fromLog.metrics;
      out.stopReason ??= fromLog.stopReason;
    }
  }
  return out;
}

/**
 * The run report from a job log: the metrics notice (`##[notice]{"status":…}`) and the "Claude stopped" warning. A
 * multi-line warning continues on the following lines, which GitHub writes without a timestamp.
 */
export function reportFromLog(text: string): ActionsReport {
  const out: ActionsReport = { stopReason: null, metrics: null };
  const raw = text.split(/\r?\n/);
  const STAMP = /^\d{4}-\d\d-\d\dT[\d:.]+Z ?/;
  for (let i = 0; i < raw.length; i++) {
    const line = raw[i].replace(STAMP, "");
    if (line.startsWith('##[notice]{"status"') && !out.metrics) {
      try {
        out.metrics = JSON.parse(line.slice("##[notice]".length));
      } catch {
        // A malformed line leaves the metrics unknown.
      }
    }
    if (line.startsWith("##[warning]") && !out.stopReason) {
      const parts = [line.slice("##[warning]".length)];
      for (let j = i + 1; j < raw.length && !STAMP.test(raw[j]); j++) parts.push(raw[j]);
      out.stopReason = parts.join("\n").trim() || null;
    }
  }
  return out;
}

export type PrFile = { path: string; status: string; additions: number; deletions: number; patch?: string };
export type PrCheck = { name: string; status: string; conclusion: string | null; url: string | null };
export type PrFacts = { number: number; additions: number; deletions: number; changedFiles: number; files: PrFile[]; checks: PrCheck[] };

/** What a code reviewer looks at: the PR's size, its files and the CI checks on its latest commit. Null when GitHub can't be read. */
export async function prFacts(prUrl: string): Promise<PrFacts | null> {
  const n = prUrl.match(/\/pull\/(\d+)/)?.[1];
  if (!n) return null;
  const pr = await gh<{ number: number; additions: number; deletions: number; changed_files: number; head: { sha: string } }>(`/pulls/${n}`);
  if (!pr) return null;
  const [files, checks] = await Promise.all([
    gh<Array<{ filename: string; status: string; additions: number; deletions: number; patch?: string }>>(`/pulls/${n}/files?per_page=100`),
    gh<{ check_runs: Array<{ name: string; status: string; conclusion: string | null; html_url: string | null }> }>(`/commits/${pr.head.sha}/check-runs?per_page=50`),
  ]);
  // A token without Checks access gets nothing here; the workflow runs for the commit say the same through Actions.
  if (!checks?.check_runs?.length) {
    const wf = await gh<{ workflow_runs: Array<{ name: string; status: string; conclusion: string | null; html_url: string; event: string }> }>(
      `/actions/runs?head_sha=${pr.head.sha}&per_page=20`,
    );
    const ci = (wf?.workflow_runs ?? []).filter((w) => w.event === "pull_request");
    if (ci.length) return { ...base(pr, files), checks: ci.map((w) => ({ name: w.name, status: w.status, conclusion: w.conclusion, url: w.html_url })) };
  }
  return { ...base(pr, files), checks: (checks?.check_runs ?? []).map((c) => ({ name: c.name, status: c.status, conclusion: c.conclusion, url: c.html_url })) };
}

function base(
  pr: { number: number; additions: number; deletions: number; changed_files: number },
  files: Array<{ filename: string; status: string; additions: number; deletions: number; patch?: string }> | null,
): Omit<PrFacts, "checks"> {
  return {
    number: pr.number,
    additions: pr.additions,
    deletions: pr.deletions,
    changedFiles: pr.changed_files,
    files: (files ?? []).map((f) => ({ path: f.filename, status: f.status, additions: f.additions, deletions: f.deletions, patch: f.patch })),
  };
}

// ---------------------------------------------------------------------------- acting on the pull request from the console

type WriteResult = { ok: true; data: unknown } | { ok: false; status: number; message: string };

/** A GitHub write with the console's token. Never throws for an HTTP error: callers turn it into a plain message. */
async function ghWrite(method: "PUT" | "POST", path: string, body?: unknown): Promise<WriteResult> {
  const env = getEnv();
  if (!env.AGENT_GH_TOKEN) return { ok: false, status: 0, message: "The console has no GitHub token (AGENT_GH_TOKEN)." };
  const res = await fetch(`https://api.github.com/repos/${env.GITHUB_REPO}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${env.AGENT_GH_TOKEN}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "citizen-dev-agent-console",
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
    cache: "no-store",
  });
  const data = (await res.json().catch(() => ({}))) as { message?: string };
  return res.ok ? { ok: true, data } : { ok: false, status: res.status, message: data.message ?? res.statusText };
}

const prNumber = (prUrl: string) => prUrl.match(/\/pull\/(\d+)/)?.[1] ?? null;

/** Squash-merges the pull request. The error says, in plain words, why GitHub refused. */
export async function mergePullRequest(prUrl: string, title: string): Promise<{ ok: true; sha: string } | { ok: false; reason: string }> {
  const n = prNumber(prUrl);
  if (!n) return { ok: false, reason: "This request has no pull request number." };
  const res = await ghWrite("PUT", `/pulls/${n}/merge`, { merge_method: "squash", commit_title: `${title} (#${n})` });
  if (res.ok) return { ok: true, sha: (res.data as { sha: string }).sha };
  return { ok: false, reason: mergeRefusal(res.status, res.message) };
}

export function mergeRefusal(status: number, message: string): string {
  if (status === 0) return message;
  if (status === 403 || status === 404)
    return `GitHub refused the merge (${status}: ${message}). The console's token needs "Contents: read and write" and "Pull requests: read and write" on the repository; until then, merge in GitHub.`;
  if (status === 405) return `GitHub won't merge it yet: ${message}. Usually a required check is still running or failed.`;
  if (status === 409) return `The branch changed or conflicts with main (${message}). Ask Claude to update it, or resolve it in GitHub.`;
  if (status === 422) return `GitHub refused the merge: ${message}.`;
  return `GitHub refused the merge (${status}: ${message}).`;
}

export type CiFailure = {
  workflow: string;
  job: string;
  url: string;
  /** Names of the steps that failed. */
  steps: string[];
  /** The failing step's own output, last lines, timestamps removed. */
  log: string[];
};

/** Why CI failed on the pull request's latest commit: each failed job, its failed step and that step's output. */
export async function ciFailures(prUrl: string): Promise<{ sha: string; failures: CiFailure[]; runIds: number[] } | null> {
  const n = prNumber(prUrl);
  if (!n) return null;
  const pr = await gh<{ head: { sha: string } }>(`/pulls/${n}`);
  if (!pr) return null;
  const wf = await gh<{ workflow_runs: Array<{ id: number; name: string; conclusion: string | null; event: string }> }>(`/actions/runs?head_sha=${pr.head.sha}&per_page=20`);
  const failed = (wf?.workflow_runs ?? []).filter((w) => w.event === "pull_request" && ["failure", "timed_out", "startup_failure"].includes(w.conclusion ?? ""));
  const failures: CiFailure[] = [];
  for (const run of failed) {
    const jobs = await gh<{ jobs: Array<{ id: number; name: string; conclusion: string | null; html_url: string; steps?: Array<{ name: string; conclusion: string | null }> }> }>(
      `/actions/runs/${run.id}/jobs?per_page=20`,
    );
    for (const job of (jobs?.jobs ?? []).filter((j) => j.conclusion === "failure" || j.conclusion === "timed_out")) {
      const text = await jobLog(job.id);
      failures.push({
        workflow: run.name,
        job: job.name,
        url: job.html_url,
        steps: (job.steps ?? []).filter((s) => s.conclusion === "failure").map((s) => s.name),
        log: text ? failedStepLog(text) : [],
      });
    }
  }
  return { sha: pr.head.sha, failures, runIds: failed.map((r) => r.id) };
}

/** A job's raw log (GitHub redirects to a short-lived signed URL). */
async function jobLog(jobId: number): Promise<string | null> {
  const env = getEnv();
  if (!env.AGENT_GH_TOKEN) return null;
  const res = await fetch(`https://api.github.com/repos/${env.GITHUB_REPO}/actions/jobs/${jobId}/logs`, {
    headers: { Authorization: `Bearer ${env.AGENT_GH_TOKEN}`, Accept: "application/vnd.github+json", "User-Agent": "citizen-dev-agent-console" },
    signal: AbortSignal.timeout(20_000),
    cache: "no-store",
  }).catch(() => null);
  return res?.ok ? res.text() : null;
}

/**
 * The output of the step that failed: from its "Run …" header to GitHub's first error line, timestamps and colour
 * codes removed, last `max` lines. Setup and cleanup noise around it is dropped.
 */
export function failedStepLog(text: string, max = 40): string[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.replace(/\x1b\[[0-9;]*m/g, "").replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z ?/, ""));
  const errorAt = lines.findIndex((l) => l.startsWith("##[error]"));
  const end = errorAt >= 0 ? errorAt : lines.length - 1;
  let start = 0;
  for (let i = end; i >= 0; i--) {
    if (lines[i].startsWith("##[group]Run ")) {
      start = i;
      break;
    }
  }
  // Skip the step's header block (the command and its shell) down to its end marker.
  const headerEnd = lines.findIndex((l, i) => i > start && l.startsWith("##[endgroup]"));
  const from = headerEnd > start && headerEnd < end ? headerEnd + 1 : start;
  const body = lines.slice(from, end + 1).filter((l) => l.trim() && !l.startsWith("##[group]") && !l.startsWith("##[endgroup]"));
  return body.slice(-max).map((l) => l.replace(/^##\[error\]/, "Error: "));
}

/** Re-runs the failed jobs of every failed CI run on the PR's latest commit. */
export async function rerunFailedChecks(prUrl: string): Promise<{ ok: true; count: number } | { ok: false; reason: string }> {
  const found = await ciFailures(prUrl);
  if (!found) return { ok: false, reason: "GitHub can't be read, so the failed checks are unknown." };
  if (!found.runIds.length) return { ok: false, reason: "No CI run failed on the latest commit: nothing to re-run." };
  for (const id of found.runIds) {
    const res = await ghWrite("POST", `/actions/runs/${id}/rerun-failed-jobs`);
    if (!res.ok) {
      return {
        ok: false,
        reason:
          res.status === 403 || res.status === 404
            ? `GitHub refused the re-run (${res.status}: ${res.message}). The console's token needs "Actions: read and write"; until then, re-run it in GitHub.`
            : `GitHub refused the re-run (${res.status}: ${res.message}).`,
      };
    }
  }
  return { ok: true, count: found.runIds.length };
}

export type ProductionDeploy = {
  state: "live" | "deploying" | "failed" | "unknown";
  url: string | null;
  sha: string;
  at: string | null;
  /** The merge commit on GitHub, where its checks and deploy show. */
  commitUrl: string;
  /** False when the token may not read commit statuses (fine-grained token without "Commit statuses: read"). */
  readable: boolean;
};

/** The production deploy of the merge commit, from the status Vercel posts on it. Null before the merge or when unreadable. */
export async function productionDeploy(prUrl: string): Promise<ProductionDeploy | null> {
  const n = prNumber(prUrl);
  if (!n) return null;
  const pr = await gh<{ merged: boolean; merge_commit_sha: string | null }>(`/pulls/${n}`);
  if (!pr?.merged || !pr.merge_commit_sha) return null;
  const status = await gh<{ statuses: Array<{ context: string; state: string; target_url: string | null; updated_at: string }> }>(`/commits/${pr.merge_commit_sha}/status`);
  const vercel = status?.statuses.find((s) => /vercel/i.test(s.context));
  return {
    ...deployState(vercel?.state),
    url: vercel?.target_url ?? null,
    sha: pr.merge_commit_sha,
    at: vercel?.updated_at ?? null,
    commitUrl: `https://github.com/${getEnv().GITHUB_REPO}/commit/${pr.merge_commit_sha}`,
    // A token without "Commit statuses: read" gets an empty list, not an error: after a merge Vercel always reports.
    readable: !!status?.statuses.length,
  };
}

export function deployState(state: string | undefined): { state: ProductionDeploy["state"] } {
  if (state === "success") return { state: "live" };
  if (state === "pending") return { state: "deploying" };
  if (state === "failure" || state === "error") return { state: "failed" };
  return { state: "unknown" };
}

/**
 * The error lines of a failed Vercel build. Needs VERCEL_TOKEN (read access to the project); without it the console
 * links to the Vercel log instead. `logUrl` is the vercel.com link from the PR comment: …/<team>/<project>/<id>.
 */
export async function vercelBuildErrors(logUrl: string): Promise<string[] | null> {
  const token = process.env.VERCEL_TOKEN;
  const m = logUrl.match(/^https:\/\/vercel\.com\/([^/]+)\/[^/]+\/([A-Za-z0-9]+)/);
  if (!token || !m) return null;
  const res = await fetch(`https://api.vercel.com/v3/deployments/dpl_${m[2]}/events?slug=${encodeURIComponent(m[1])}&builds=1&limit=-1`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(15_000),
    cache: "no-store",
  }).catch(() => null);
  if (!res?.ok) return null;
  const events = (await res.json().catch(() => [])) as Array<{ type?: string; text?: string; payload?: { text?: string } }>;
  const lines = events.map((e) => ({ type: e.type ?? "", text: (e.text ?? e.payload?.text ?? "").replace(/\x1b\[[0-9;]*m/g, "") })).filter((e) => e.text.trim());
  const firstError = lines.findIndex((e) => e.type === "stderr" || /error/i.test(e.text));
  return (firstError >= 0 ? lines.slice(Math.max(0, firstError - 5)) : lines).slice(-40).map((e) => e.text);
}
