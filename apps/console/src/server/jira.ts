import { getEnv } from "@/lib/env";

/** Minimal Jira Cloud REST v3 client. Credentials stay in the console; the build agent never sees them. */

export type JiraIssue = {
  key: string;
  url: string;
  summary: string;
  description: string;
  issueType: string;
  status: string;
  labels: string[];
  linkedKeys: string[];
};

type AdfNode = { type: string; text?: string; content?: AdfNode[]; attrs?: Record<string, unknown> };

function config() {
  const env = getEnv();
  if (!env.jiraEnabled) throw new Error("Jira is not configured (JIRA_BASE_URL, JIRA_EMAIL, JIRA_API_TOKEN).");
  return {
    base: env.JIRA_BASE_URL!.replace(/\/$/, ""),
    project: env.JIRA_PROJECT_KEY,
    auth: `Basic ${Buffer.from(`${env.JIRA_EMAIL}:${env.JIRA_API_TOKEN}`).toString("base64")}`,
  };
}

async function jira<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { base, auth } = config();
  const response = await fetch(`${base}/rest/api/3${path}`, {
    ...init,
    headers: { Authorization: auth, Accept: "application/json", "Content-Type": "application/json", ...init.headers },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`Jira ${init.method ?? "GET"} ${path} failed: ${response.status} ${await response.text()}`);
  return response.status === 204 ? (undefined as T) : ((await response.json()) as T);
}

export function issueUrl(key: string): string {
  return `${config().base}/browse/${key}`;
}

export async function createIssue(input: {
  issueType: "Story" | "Bug";
  summary: string;
  sections: Array<{ heading?: string; paragraphs?: string[]; bullets?: string[] }>;
  labels?: string[];
}): Promise<{ key: string; url: string }> {
  const { project } = config();
  const created = await jira<{ key: string }>("/issue", {
    method: "POST",
    body: JSON.stringify({
      fields: {
        project: { key: project },
        issuetype: { name: input.issueType },
        summary: input.summary.slice(0, 250),
        description: toAdf(input.sections),
        labels: input.labels ?? [],
      },
    }),
  });
  return { key: created.key, url: issueUrl(created.key) };
}

/** Moves an issue to the status with this name (case-insensitive), if the workflow allows it. */
export async function transitionTo(key: string, statusName: string): Promise<boolean> {
  const { transitions } = await jira<{ transitions: Array<{ id: string; name: string; to: { name: string } }> }>(
    `/issue/${key}/transitions`,
  );
  const target = transitions.find(
    (t) => t.to.name.toLowerCase() === statusName.toLowerCase() || t.name.toLowerCase() === statusName.toLowerCase(),
  );
  if (!target) return false;
  await jira(`/issue/${key}/transitions`, { method: "POST", body: JSON.stringify({ transition: { id: target.id } }) });
  return true;
}

export async function addComment(key: string, text: string): Promise<void> {
  await jira(`/issue/${key}/comment`, { method: "POST", body: JSON.stringify({ body: toAdf([{ paragraphs: text.split("\n\n") }]) }) });
}

export async function addLabels(key: string, labels: string[]): Promise<void> {
  await jira(`/issue/${key}`, {
    method: "PUT",
    body: JSON.stringify({ update: { labels: labels.map((l) => ({ add: l })) } }),
  });
}

export async function linkIssues(bugKey: string, storyKey: string): Promise<void> {
  await jira("/issueLink", {
    method: "POST",
    body: JSON.stringify({ type: { name: "Relates" }, inwardIssue: { key: bugKey }, outwardIssue: { key: storyKey } }),
  });
}

export async function searchIssues(jql: string): Promise<JiraIssue[]> {
  const result = await jira<{
    issues: Array<{
      key: string;
      fields: {
        summary: string;
        description: AdfNode | null;
        issuetype: { name: string };
        status: { name: string };
        labels: string[];
        issuelinks?: Array<{ inwardIssue?: { key: string }; outwardIssue?: { key: string } }>;
      };
    }>;
  }>("/search/jql", {
    method: "POST",
    body: JSON.stringify({ jql, maxResults: 20, fields: ["summary", "description", "issuetype", "status", "labels", "issuelinks"] }),
  });
  return result.issues.map((i) => ({
    key: i.key,
    url: issueUrl(i.key),
    summary: i.fields.summary,
    description: adfToText(i.fields.description),
    issueType: i.fields.issuetype.name,
    status: i.fields.status.name,
    labels: i.fields.labels,
    linkedKeys: (i.fields.issuelinks ?? []).flatMap((l) => [l.inwardIssue?.key, l.outwardIssue?.key].filter(Boolean) as string[]),
  }));
}

export function toAdf(sections: Array<{ heading?: string; paragraphs?: string[]; bullets?: string[] }>): AdfNode {
  const content: AdfNode[] = [];
  for (const s of sections) {
    if (s.heading) content.push({ type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: s.heading }] });
    for (const p of s.paragraphs ?? []) if (p.trim()) content.push({ type: "paragraph", content: [{ type: "text", text: p }] });
    if (s.bullets?.length) {
      content.push({
        type: "bulletList",
        content: s.bullets.map((b) => ({ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: b }] }] })),
      });
    }
  }
  return { type: "doc", attrs: { version: 1 }, content } as AdfNode;
}

/** Flattens Atlassian Document Format to text, keeping headings and bullets readable. */
export function adfToText(node: AdfNode | null | undefined): string {
  if (!node) return "";
  if (node.type === "text") return node.text ?? "";
  const inner = (node.content ?? []).map(adfToText);
  switch (node.type) {
    case "heading":
      return `\n## ${inner.join("")}\n`;
    case "paragraph":
      return `${inner.join("")}\n`;
    case "listItem":
      return `- ${inner.join("").trim()}\n`;
    case "hardBreak":
      return "\n";
    default:
      return inner.join("");
  }
}
