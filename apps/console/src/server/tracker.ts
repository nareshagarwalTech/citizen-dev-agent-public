import { getEnv } from "@/lib/env";
import { STATUS_LABEL as WORKFLOW_LABEL } from "@/lib/workflow";
import * as jira from "./jira";

/**
 * Where stories and bugs live. One interface, three adapters:
 * - github: GitHub Issues in the app repo (labels are the board columns), keys like GH-12
 * - jira:   Jira Cloud (statuses are the columns), keys like ABC-12
 * - local:  the console only, keys like ABC-501
 * Credentials stay in the console; the build agent never sees them.
 */

export type Section = { heading?: string; paragraphs?: string[]; bullets?: string[] };
/** Board columns after the issue exists (it is created when the product owner approves the story). */
export type TrackerStatus = "tech_review" | "ready" | "building" | "code_review" | "qa" | "uat" | "ready_to_merge";

export type TrackerIssue = {
  key: string;
  url: string;
  title: string;
  description: string;
  labels: string[];
  /** Keys of issues or pull requests this one refers to (e.g. the story or PR a bug was found on). */
  linkedKeys: string[];
  /** Pull request numbers referenced in the issue (GitHub only). */
  linkedPrNumbers: number[];
};

export interface Tracker {
  readonly kind: "github" | "jira" | "local";
  createStory(input: { title: string; sections: Section[]; labels: string[] }): Promise<{ key: string; url: string | null }>;
  createBug(input: { title: string; sections: Section[]; linkedKey: string; prUrl?: string | null }): Promise<{ key: string; url: string | null }>;
  setStatus(key: string, status: TrackerStatus): Promise<void>;
  comment(key: string, text: string): Promise<void>;
  /** Stories people moved to "ready for agent" that the agent hasn't started. */
  findReadyStories(): Promise<TrackerIssue[]>;
  /** Bugs people tagged for the agent that it hasn't started. */
  findNewBugs(): Promise<TrackerIssue[]>;
  markStarted(key: string): Promise<void>;
}

export function getTracker(): Tracker {
  const env = getEnv();
  if (env.TRACKER === "github") return githubTracker();
  if (env.TRACKER === "jira") return jiraTracker();
  return localTracker;
}

// ---------------------------------------------------------------------------- local

const localTracker: Tracker = {
  kind: "local",
  createStory: async () => {
    throw new Error("local tracker: keys are allocated by the console");
  },
  createBug: async () => {
    throw new Error("local tracker: keys are allocated by the console");
  },
  setStatus: async () => undefined,
  comment: async () => undefined,
  findReadyStories: async () => [],
  findNewBugs: async () => [],
  markStarted: async () => undefined,
};

// ---------------------------------------------------------------------------- jira

function jiraTracker(): Tracker {
  const statusName: Record<TrackerStatus, string> = {
    tech_review: "Tech Review",
    ready: "Ready for Agent",
    building: "In Progress",
    code_review: "In Review",
    qa: "QA",
    uat: "UAT",
    ready_to_merge: "Ready to Merge",
  };
  const notStarted = `(labels is EMPTY OR labels not in (agent-started))`;
  const project = getEnv().JIRA_PROJECT_KEY;
  const toIssue = (i: jira.JiraIssue): TrackerIssue => ({
    key: i.key,
    url: i.url,
    title: i.summary,
    description: i.description,
    labels: i.labels,
    linkedKeys: i.linkedKeys,
    linkedPrNumbers: [],
  });
  return {
    kind: "jira",
    createStory: (input) => jira.createIssue({ issueType: "Story", summary: input.title, sections: input.sections, labels: input.labels }),
    async createBug(input) {
      const issue = await jira.createIssue({ issueType: "Bug", summary: input.title, sections: input.sections, labels: ["agent-fix", "agent-started"] });
      await jira.linkIssues(issue.key, input.linkedKey).catch(() => undefined);
      return issue;
    },
    setStatus: async (key, status) => void (await jira.transitionTo(key, statusName[status]).catch(() => false)),
    comment: (key, text) => jira.addComment(key, text),
    findReadyStories: async () =>
      (await jira.searchIssues(`project = ${project} AND issuetype = Story AND status = "Ready for Agent" AND ${notStarted} ORDER BY created ASC`)).map(toIssue),
    findNewBugs: async () =>
      (await jira.searchIssues(`project = ${project} AND issuetype = Bug AND labels = agent-fix AND ${notStarted} ORDER BY created ASC`)).map(toIssue),
    markStarted: (key) => jira.addLabels(key, ["agent-started"]),
  };
}

// ---------------------------------------------------------------------------- github

export const GH_LABELS = {
  story: { name: "story", color: "3b3fd8", description: "A user story for the build agent" },
  bug: { name: "bug", color: "d73a4a", description: "Something isn't working" },
  agentFix: { name: "agent-fix", color: "c2571a", description: "Ask the build agent to fix this bug" },
  started: { name: "agent-started", color: "bfd4f2", description: "The build agent has picked this up" },
  techReview: { name: "status:tech-review", color: "1d76db", description: "Waiting for the tech lead to approve Claude's plan" },
  ready: { name: "status:ready-for-agent", color: "0e8a16", description: "Approved: the agent may build it" },
  inProgress: { name: "status:in-progress", color: "fbca04", description: "The agent is working on it" },
  inReview: { name: "status:in-review", color: "5319e7", description: "Pull request open for code review" },
  qa: { name: "status:qa", color: "d4c5f9", description: "In QA on the preview" },
  uat: { name: "status:uat", color: "c5def5", description: "The requester is testing it" },
  readyToMerge: { name: "status:ready-to-merge", color: "0b6e2d", description: "Accepted: a developer may merge" },
} as const;

const STATUS_LABEL = WORKFLOW_LABEL as Record<TrackerStatus, string>;

export function ghKey(issueNumber: number): string {
  return `GH-${issueNumber}`;
}
export function ghNumber(key: string): number {
  const match = key.match(/^GH-(\d+)$/);
  if (!match) throw new Error(`Not a GitHub issue key: ${key}`);
  return Number(match[1]);
}

export function sectionsToMarkdown(sections: Section[]): string {
  return sections
    .map((s) =>
      [s.heading ? `### ${s.heading}` : "", ...(s.paragraphs ?? []).filter((p) => p.trim()), (s.bullets ?? []).map((b) => `- ${b}`).join("\n")]
        .filter(Boolean)
        .join("\n\n"),
    )
    .filter(Boolean)
    .join("\n\n");
}

/** `#12` references in an issue body (stories it relates to, or the PR a bug was found on). */
export function referencedNumbers(text: string): number[] {
  return [...new Set([...text.matchAll(/(?:^|[\s(])#(\d+)\b/g)].map((m) => Number(m[1])))];
}

function githubTracker(): Tracker {
  const env = getEnv();
  const token = env.AGENT_GH_TOKEN;
  if (!token) throw new Error("TRACKER=github needs AGENT_GH_TOKEN (issues read/write on the app repo).");
  const api = `https://api.github.com/repos/${env.GITHUB_REPO}`;
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "citizen-dev-agent-console",
    "Content-Type": "application/json",
  };

  async function gh<T>(path: string, init: RequestInit = {}, okStatuses: number[] = []): Promise<T> {
    const res = await fetch(`${api}${path}`, { ...init, headers: { ...headers, ...init.headers }, signal: AbortSignal.timeout(20_000) });
    if (!res.ok && !okStatuses.includes(res.status)) throw new Error(`GitHub ${init.method ?? "GET"} ${path} failed: ${res.status} ${await res.text()}`);
    return res.status === 204 ? (undefined as T) : ((await res.json().catch(() => undefined)) as T);
  }

  let labelsEnsured = false;
  async function ensureLabels() {
    if (labelsEnsured) return;
    for (const label of Object.values(GH_LABELS)) {
      await gh("/labels", { method: "POST", body: JSON.stringify(label) }, [422]); // 422 = already exists
    }
    labelsEnsured = true;
  }

  type GhIssue = { number: number; html_url: string; title: string; body: string | null; labels: Array<{ name: string }>; pull_request?: unknown };
  const toIssue = (i: GhIssue): TrackerIssue => {
    const refs = referencedNumbers(i.body ?? "");
    return {
      key: ghKey(i.number),
      url: i.html_url,
      title: i.title,
      description: i.body ?? "",
      labels: i.labels.map((l) => l.name),
      linkedKeys: refs.map(ghKey),
      linkedPrNumbers: refs,
    };
  };
  async function search(labels: string[]): Promise<TrackerIssue[]> {
    const issues = await gh<GhIssue[]>(`/issues?state=open&labels=${encodeURIComponent(labels.join(","))}&per_page=30&sort=created&direction=asc`);
    return issues.filter((i) => !i.pull_request && !i.labels.some((l) => l.name === GH_LABELS.started.name)).map(toIssue);
  }

  return {
    kind: "github",
    async createStory(input) {
      await ensureLabels();
      const created = await gh<GhIssue>("/issues", {
        method: "POST",
        body: JSON.stringify({ title: input.title, body: sectionsToMarkdown(input.sections), labels: [GH_LABELS.story.name, ...input.labels] }),
      });
      return { key: ghKey(created.number), url: created.html_url };
    },
    async createBug(input) {
      await ensureLabels();
      const pr = input.prUrl?.match(/\/pull\/(\d+)/)?.[1];
      const body = sectionsToMarkdown([
        ...input.sections,
        { paragraphs: [`Story: #${ghNumberOrNull(input.linkedKey) ?? input.linkedKey}${pr ? ` · found on pull request #${pr}` : ""}`] },
      ]);
      const created = await gh<GhIssue>("/issues", {
        method: "POST",
        body: JSON.stringify({ title: input.title, body, labels: [GH_LABELS.bug.name, GH_LABELS.agentFix.name, GH_LABELS.started.name] }),
      });
      return { key: ghKey(created.number), url: created.html_url };
    },
    async setStatus(key, status) {
      await ensureLabels();
      const n = ghNumber(key);
      for (const other of Object.values(STATUS_LABEL)) {
        if (other !== STATUS_LABEL[status]) await gh(`/issues/${n}/labels/${encodeURIComponent(other)}`, { method: "DELETE" }, [404]);
      }
      await gh(`/issues/${n}/labels`, { method: "POST", body: JSON.stringify({ labels: [STATUS_LABEL[status]] }) });
    },
    comment: async (key, text) => void (await gh(`/issues/${ghNumber(key)}/comments`, { method: "POST", body: JSON.stringify({ body: text }) })),
    findReadyStories: () => search([GH_LABELS.story.name, GH_LABELS.ready.name]),
    findNewBugs: () => search([GH_LABELS.agentFix.name]),
    markStarted: async (key) =>
      void (await gh(`/issues/${ghNumber(key)}/labels`, { method: "POST", body: JSON.stringify({ labels: [GH_LABELS.started.name] }) })),
  };
}

function ghNumberOrNull(key: string): number | null {
  const m = key.match(/^GH-(\d+)$/);
  return m ? Number(m[1]) : null;
}
