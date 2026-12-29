import { and, eq, isNull, like } from "drizzle-orm";
import { workItemSchema } from "@cda/runner/schemas";
import type { Db } from "@/db/client";
import { requests, type RequestRow } from "@/db/schema";
import { APPROVAL_RULES } from "@/lib/workflow";
import { assertDailyBudget } from "./daily-budget";
import { audit } from "./audit";
import { hasSecret, redactPii, scanInput, type Finding } from "./input-scanner";
import { planToText } from "./plan-agent";
import { GITHUB, logEvent, setStage } from "./request-events";
import { planFor } from "./requests";
import { startRun, storyWorkItem } from "./runs";
import { getTracker, type Tracker, type TrackerIssue } from "./tracker";
import { UserError } from "./user-error";

/**
 * Picks up work people put on the board directly (no console involved):
 * - stories moved to "ready for agent" → build, or tech review first when the risk tier needs an approved plan
 * - bugs tagged for the agent and linked to a story/PR with an open agent PR → fix on that branch
 * Issue text goes through the same input scanner as console requests before it is stored or sent to a model.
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
  // Paused for the day: leave the issues as they are, so a later sync picks them up.
  const paused = await assertDailyBudget(db, "build").then(() => null, (error: unknown) => (error instanceof UserError ? error.message : Promise.reject(error)));
  if (paused) return { started, skipped: [paused] };

  for (const found of await tracker.findReadyStories()) {
    const { issue, flags, secret } = screenIssue(found);
    if (secret) {
      skipped.push(await hold(tracker, issue.key, SECRET_REASON));
      continue;
    }
    // Flagged text, or a story nobody rated, counts as medium risk at least: the tech lead reads it before any build.
    const injection = flags.filter((f) => f.kind === "injection");
    const { acceptanceCriteria, description } = splitCriteria(issue.description);
    const labelled = (["high", "medium", "low"] as const).find((t) => issue.labels.some((l) => new RegExp(`risk[-:]${t}`).test(l)));
    const riskTier = labelled === "high" ? "high" : labelled === "low" && !injection.length ? "low" : "medium";
    const rows = await db.select().from(requests).where(eq(requests.storyKey, issue.key));
    const existing = rows.find((r) => !r.deletedAt);
    if (!existing && rows.length) {
      skipped.push(await hold(tracker, issue.key, "This story was deleted in the console. Restore it there"));
      continue;
    }
    const request: RequestRow =
      existing ??
      (
        await db
          .insert(requests)
          .values({
            requester: "Board",
            source: tracker.kind,
            text: `${issue.title}\n\n${description}`.trim(),
            flags,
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
              riskReason: injection.length ? "The input scanner flagged the issue's text" : labelled ? "From the issue's labels" : "No risk label on the issue, so the tech lead checks it",
              testNotes: "",
            },
          })
          .returning()
      )[0];
    const tier = request.story?.riskTier ?? riskTier;
    try {
      await tracker.markStarted(issue.key);
      if (injection.length) await logEvent(db, request.id, SCANNER, "flagged_input", flagText(injection));
      // Same rule as a story approved in the console.
      if (!request.planApprovedBy && (APPROVAL_RULES[tier].techReview || injection.length)) {
        const why = injection.length
          ? "The input scanner flagged this story's text, so the tech lead checks it first."
          : !existing && !labelled
            ? "The issue has no risk label, so the tech lead checks it first."
            : `${tier === "high" ? "High" : "Medium"} risk: the tech lead approves the plan before Claude builds.`;
        await planFor(db, await setStage(db, request, "tech_review", GITHUB, "picked_up_from_board", { note: why }));
        started.push(issue.key);
        continue;
      }
      await startRun(db, {
        request,
        actor: GITHUB,
        workItem: request.planApprovedBy
          ? storyWorkItem(request, request.plan ? planToText(request.plan, request.planApprovedBy) : undefined)
          : workItemSchema.parse({ key: issue.key, type: "story", title: issue.title, description, acceptanceCriteria, riskTier: tier }),
      });
      started.push(issue.key);
    } catch (error) {
      skipped.push(`${issue.key}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  for (const found of await tracker.findNewBugs()) {
    const { issue: bug, flags, secret } = screenIssue(found);
    const parent = await findRequestWithPr(db, bug);
    if (!parent) {
      skipped.push(`${bug.key}: not linked to a story with an open agent pull request`);
      continue;
    }
    const riskTier = parent.story?.riskTier ?? "low";
    const injection = flags.filter((f) => f.kind === "injection");
    // A bug has no approval step of its own, so anything a person must look at first stops here.
    const reason = secret
      ? SECRET_REASON
      : injection.length
        ? "The input scanner flagged this text as possible instructions to the agent. Reword it"
        : riskTier === "high" && !parent.planApprovedBy
          ? `${parent.storyKey} is high risk and no tech lead has approved its plan. Get the plan approved`
          : null;
    if (reason) {
      if (injection.length) await logEvent(db, parent.id, SCANNER, "flagged_input", `${bug.key}\n${flagText(injection)}`);
      skipped.push(await hold(tracker, bug.key, reason));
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
          riskTier,
          kbRefs: parent.story?.kbReferences ?? [],
          branch: parent.prBranch!,
          linkedStoryKey: parent.storyKey!,
          // A fix on the story's own PR stays within the plan the tech lead already approved (as in reportBug).
          planApprovedBy: parent.planApprovedBy ?? undefined,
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

const SCANNER = { name: "Input scanner", role: "system" };
const SECRET_REASON = "This looks like it contains a password, key or token. Remove it, and replace it if it is real";

const flagText = (flags: Finding[]) => flags.map((f) => `${f.rule}: “${f.excerpt}”`).join("\n");

/** Scans an issue's text and hides personal data. The caller must not use an issue that contains a secret. */
function screenIssue(issue: TrackerIssue): { issue: TrackerIssue; flags: Finding[]; secret: boolean } {
  const findings = scanInput(`${issue.title}\n${issue.description}`);
  return {
    issue: { ...issue, title: redactPii(issue.title), description: redactPii(issue.description) },
    flags: findings.filter((f) => f.kind !== "secret"),
    secret: hasSecret(findings),
  };
}

/** Leaves an issue for a person: says why on the issue, and marks it so the next sync doesn't say it again. */
async function hold(tracker: Tracker, key: string, reason: string): Promise<string> {
  try {
    await tracker.markStarted(key);
    await tracker.comment(key, `The build agent did not start on this. ${reason}, then remove the \`agent-started\` label to try again.`);
  } catch {
    // The board is best effort: one issue it can't update must not stop the rest of the sync.
  }
  return `${key}: ${reason}`;
}

/** A bug names its story (`#12` / `ABC-12`) or the PR it was found on (`#8`). */
async function findRequestWithPr(db: Db, bug: TrackerIssue): Promise<RequestRow | null> {
  for (const key of bug.linkedKeys) {
    const [row] = await db.select().from(requests).where(and(eq(requests.storyKey, key), isNull(requests.deletedAt)));
    if (row?.prBranch) return row;
  }
  for (const n of bug.linkedPrNumbers) {
    const [row] = await db.select().from(requests).where(and(like(requests.prUrl, `%/pull/${n}`), isNull(requests.deletedAt)));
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
