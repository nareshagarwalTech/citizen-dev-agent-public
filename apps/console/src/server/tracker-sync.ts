import { eq, like } from "drizzle-orm";
import { workItemSchema } from "@cda/runner/schemas";
import type { Db } from "@/db/client";
import { requests, type RequestRow } from "@/db/schema";
import { audit } from "./audit";
import { GITHUB } from "./request-events";
import { startRun } from "./runs";
import { getTracker, type TrackerIssue } from "./tracker";

/**
 * Picks up work people put on the board directly (no console involved):
 * - stories moved to "ready for agent" → build
 * - bugs tagged for the agent and linked to a story/PR with an open agent PR → fix on that branch
 * Idempotent: started issues get the `agent-started` label. Called by webhooks and by a poller for localhost.
 */
// Single flight: a webhook and the poller (or two poller ticks) must never start the same issue twice.
let inFlight: Promise<{ started: string[]; skipped: string[] }> | null = null;

export function syncFromTracker(db: Db): Promise<{ started: string[]; skipped: string[] }> {
  inFlight ??= runSync(db).finally(() => {
    inFlight = null;
  });
  return inFlight;
}

async function runSync(db: Db): Promise<{ started: string[]; skipped: string[] }> {
  const tracker = getTracker();
  if (tracker.kind === "local") return { started: [], skipped: [] };
  const started: string[] = [];
  const skipped: string[] = [];

  for (const issue of await tracker.findReadyStories()) {
    const { acceptanceCriteria, description } = splitCriteria(issue.description);
    const riskTier = issue.labels.some((l) => /risk[-:]high/.test(l)) ? "high" : issue.labels.some((l) => /risk[-:]medium/.test(l)) ? "medium" : "low";
    const [existing] = await db.select().from(requests).where(eq(requests.storyKey, issue.key));
    const request =
      existing ??
      (
        await db
          .insert(requests)
          .values({
            requester: "Board",
            source: tracker.kind,
            text: `${issue.title}\n\n${description}`.trim(),
            status: "ready",
            storyKey: issue.key,
            jiraUrl: issue.url,
            approvedBy: `${tracker.kind === "github" ? "GitHub" : "Jira"}: moved to ready for agent`,
            approvedAt: new Date(),
            story: {
              title: issue.title,
              userStory: description.split("\n")[0] ?? issue.title,
              background: description,
              acceptanceCriteria,
              outOfScope: [],
              impactedModules: [],
              kbReferences: [],
              kbUpdatesNeeded: [],
              riskTier,
              riskReason: "From the issue's labels",
              testNotes: "",
            },
          })
          .returning()
      )[0];
    try {
      await tracker.markStarted(issue.key);
      await startRun(db, {
        request,
        actor: GITHUB,
        workItem: workItemSchema.parse({ key: issue.key, type: "story", title: issue.title, description, acceptanceCriteria, riskTier }),
      });
      started.push(issue.key);
    } catch (error) {
      skipped.push(`${issue.key}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  for (const bug of await tracker.findNewBugs()) {
    const parent = await findRequestWithPr(db, bug);
    if (!parent) {
      skipped.push(`${bug.key}: not linked to a story with an open agent pull request`);
      continue;
    }
    try {
      await tracker.markStarted(bug.key);
      await startRun(db, {
        request: parent,
        actor: GITHUB,
        workItem: workItemSchema.parse({
          key: bug.key,
          type: "bug",
          title: bug.title,
          description: bug.description,
          riskTier: parent.story?.riskTier ?? "low",
          kbRefs: parent.story?.kbReferences ?? [],
          branch: parent.prBranch!,
          linkedStoryKey: parent.storyKey!,
        }),
      });
      await tracker.comment(bug.key, "The build agent picked this up and is fixing it on the story's pull request.");
      started.push(bug.key);
    } catch (error) {
      skipped.push(`${bug.key}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  if (started.length || skipped.length) await audit(db, "board-sync", "tracker.sync", undefined, { tracker: tracker.kind, started, skipped });
  return { started, skipped };
}

/** A bug names its story (`#12` / `ABC-12`) or the PR it was found on (`#8`). */
async function findRequestWithPr(db: Db, bug: TrackerIssue): Promise<RequestRow | null> {
  for (const key of bug.linkedKeys) {
    const [row] = await db.select().from(requests).where(eq(requests.storyKey, key));
    if (row?.prBranch) return row;
  }
  for (const n of bug.linkedPrNumbers) {
    const [row] = await db.select().from(requests).where(like(requests.prUrl, `%/pull/${n}`));
    if (row?.prBranch) return row;
  }
  return null;
}

/** Pulls "AC1: ..." lines or bullets under an "Acceptance criteria" heading out of an issue description. */
export function splitCriteria(text: string): { acceptanceCriteria: string[]; description: string } {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => /acceptance criteria/i.test(l));
  if (start < 0) return { acceptanceCriteria: [], description: text.trim() };
  const criteria: string[] = [];
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^#{1,6}\s/.test(lines[i])) {
      end = i;
      break;
    }
    const m = lines[i].match(/^\s*(?:-|\*|\d+\.)?\s*(?:AC\d+:)?\s*(.+)$/);
    if (m && m[1].trim()) criteria.push(m[1].trim());
  }
  return { acceptanceCriteria: criteria, description: [...lines.slice(0, start), ...lines.slice(end)].join("\n").trim() };
}
