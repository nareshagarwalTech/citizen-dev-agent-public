import { asc, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { requestEvents, requests, runEvents, runs, type RequestRow } from "@/db/schema";
import { getEnv } from "@/lib/env";
import { codeReviewScorecard, techScorecard, type Gate, type ScoreItem } from "@/lib/scorecards";
import { stageKpis, type StageKpi, type StageMove } from "@/lib/stage-metrics";
import { BOARD_COLUMNS, type RequestStatus } from "@/lib/workflow";
import { decisionsSoFar } from "./stage-advice-agent";
import { ciFailures, prFacts, previewUrlForBranch, productionDeploy, vercelBuildErrors, type CiFailure, type PrFile, type ProductionDeploy } from "./github";

export type StageEvidence = {
  kpi?: StageKpi;
  /** Hours this request has spent in the stage (to now if it is still there). */
  hoursInStage: number;
  scorecard: ScoreItem[];
  files: PrFile[];
  bugs: string[];
  /** What people decided and answered so far, for Claude's advice. */
  decisions: string[];
  /** A preview to open: only when it built. */
  previewUrl: string | null;
  preview: { url: string; state: string } | null;
  /** Why CI failed on the PR's latest commit (only read when a check failed). */
  ciFailures: CiFailure[];
  /** Whether CI was read for this stage (so an empty ciFailures means "nothing failing", not "not looked"). */
  ciChecked: boolean;
  /** The failed preview build's error lines (needs VERCEL_TOKEN), or null. */
  previewErrors: string[] | null;
  /** At Done: the production deploy of the merge commit. */
  production: ProductionDeploy | null;
};

/** When this request last entered a stage, and when it left (null if still there). */
export function stayIn(r: RequestRow, moves: Array<{ at: Date; fromStatus: string | null; toStatus: string | null }>, stageId: string) {
  const statuses = BOARD_COLUMNS.find((c) => c.id === stageId)?.statuses ?? [];
  const inStage = (s: string | null) => !!s && statuses.includes(s as RequestStatus);
  let from: Date | null = stageId === "intake" ? r.createdAt : null;
  let to: Date | null = null;
  for (const m of moves) {
    if (inStage(m.toStatus) && !inStage(m.fromStatus)) {
      from = m.at;
      to = null;
    } else if (inStage(m.fromStatus) && !inStage(m.toStatus)) to = m.at;
  }
  return { from, to };
}

/** Everything a stage panel and Claude's advice need for one request at one stage. */
export async function stageEvidence(db: Db, r: RequestRow, stageId: string): Promise<StageEvidence> {
  const [all, moves, mine] = await Promise.all([
    db.select({ id: requests.id, status: requests.status, createdAt: requests.createdAt }).from(requests).where(isNull(requests.deletedAt)),
    db
      .select({ requestId: requestEvents.requestId, at: requestEvents.at, toStatus: requestEvents.toStatus })
      .from(requestEvents)
      .where(isNotNull(requestEvents.toStatus)),
    db.select().from(requestEvents).where(eq(requestEvents.requestId, r.id)).orderBy(asc(requestEvents.at)),
  ]);
  const kpi = stageKpis(all, moves as StageMove[], new Date())[stageId];
  const stay = stayIn(r, mine, stageId);
  const hoursInStage = stay.from ? ((stay.to ?? new Date()).getTime() - stay.from.getTime()) / 3_600_000 : 0;
  const bugs = mine.filter((e) => e.action === "reported_bug").map((e) => e.note ?? "bug");
  const criteria = r.story?.acceptanceCriteria.length ?? 0;

  let scorecard: ScoreItem[] = [];
  let files: PrFile[] = [];
  let preview: { url: string; state: string } | null = null;
  if (stageId === "tech_review") scorecard = techScorecard(r.plan, criteria);
  if (r.prBranch && ["code_review", "qa", "uat", "merge"].includes(stageId)) {
    preview = await previewUrlForBranch(r.prBranch).catch(() => null);
  }
  if (stageId === "code_review" && r.prUrl) {
    const requestRuns = await db.select().from(runs).where(eq(runs.requestId, r.id)).orderBy(desc(runs.startedAt));
    const [facts, gateRows] = await Promise.all([
      prFacts(r.prUrl).catch(() => null),
      requestRuns.length
        ? db.select({ runId: runEvents.runId, event: runEvents.event }).from(runEvents).where(inArray(runEvents.runId, requestRuns.map((x) => x.id))).orderBy(asc(runEvents.at))
        : Promise.resolve([]),
    ]);
    // The guardrails that count are the latest run's: a bug fix re-runs every gate.
    const latestWithGates = requestRuns.find((run) => gateRows.some((g) => g.runId === run.id && g.event.type === "gate"));
    const gates: Gate[] = gateRows.flatMap((g) => (g.runId === latestWithGates?.id && g.event.type === "gate" ? [{ name: g.event.name, passed: g.event.passed, detail: g.event.detail }] : []));
    files = facts?.files ?? [];
    scorecard = codeReviewScorecard({
      facts,
      plan: r.plan,
      criteriaCount: criteria,
      gates,
      runs: requestRuns.map((x) => ({ costUsd: x.costUsd, turns: x.turns })),
      budgetUsd: getEnv().RUN_BUDGET_USD,
      bugs: bugs.length,
      preview,
    });
  }
  // QA and UAT: the tests the pull request adds, so the advice can say what is already covered and what to try by hand.
  if ((stageId === "qa" || stageId === "uat") && r.prUrl) files = (await prFacts(r.prUrl).catch(() => null))?.files ?? [];
  const previewFailed = !!preview && /error|fail|cancel/i.test(preview.state);
  const previewUrl = preview?.url && !previewFailed ? preview.url : null;
  const open = ["code_review", "qa", "uat", "merge"].includes(stageId) && !!r.prUrl && !r.mergedAt;
  const ciBad = scorecard.some((i) => i.key === "ci" && i.tone === "bad");
  const [ci, previewErrors, production] = await Promise.all([
    // Code review knows from its scorecard; the later stages look whenever they're open.
    open && (stageId !== "code_review" || ciBad) ? ciFailures(r.prUrl!).catch(() => null) : Promise.resolve(null),
    open && previewFailed && preview?.url ? vercelBuildErrors(preview.url).catch(() => null) : Promise.resolve(null),
    stageId === "done" && r.prUrl && r.mergedAt ? productionDeploy(r.prUrl).catch(() => null) : Promise.resolve(null),
  ]);
  return { kpi, hoursInStage, scorecard, files, bugs, decisions: decisionsSoFar(mine), previewUrl, preview, ciFailures: ci?.failures ?? [], ciChecked: !!ci, previewErrors, production };
}
