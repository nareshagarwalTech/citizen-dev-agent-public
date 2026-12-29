import { ChangeTip } from "@/components/change-tip";
import { Fold } from "@/components/fold";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { ArrowDown, ArrowRight, ChevronLeft, CircleCheck, CircleSlash, CircleX, Split, Trash2 } from "lucide-react";
import { Suspense, type CSSProperties } from "react";
import { SwitchToButton } from "@/components/acting-as-select";
import { BUSY_STATUSES, STAGE_ICON, StageIcon, StatusIcon } from "@/components/stage-icon";
import { InfoTip } from "@/components/info-tip";
import { money, RiskPill, StatusPill, when } from "@/components/status";
import { HELP, reviewerHelp } from "@/lib/metric-help";
import { getDb } from "@/db/client";
import { kbChunks, runs, type RequestEventRow, type RequestRow } from "@/db/schema";
type RunRow = typeof runs.$inferSelect;
import { requireActor } from "@/lib/auth";
import { PERSONAS, ROLE_LABEL, ownerOf, type Persona, type Role } from "@/lib/personas";
import { APPROVAL_RULES, can, check, nextStep, stageOf, stagesFor, type Action, type RequestStatus } from "@/lib/workflow";
import { previewUrlForBranch } from "@/server/github";
import { actorText, listRequestEvents } from "@/server/request-events";
import { requestCallCosts } from "@/server/llm";
import { CostCard } from "./cost-card";
import { editableText, getRequest, refreshMerge, splitParts, subject } from "@/server/requests";
import { CRITIQUE_AREAS, CRITIQUE_RUBRIC, critiqueIssues, verdictReason } from "@/server/critic-schema";
import { ACTIVE_RUN_STATUSES, buildInProgress, refreshActionsRun, repairStoppedReport } from "@/server/runs";
import {
  approvePlanAction,
  mergeAction,
  passCodeReviewAction,
  qaSignoffAction,
  rejectAction,
  requestChangesAction,
  requestCodeChangesAction,
  retryBuildAction,
  sendBackAction,
  uatAcceptAction,
} from "../actions";
import { AssessmentCard } from "./assessment";
import { AnswerForm, BugForm, BuildQuestionsForm, DecisionForm, DeleteButton, QaChecklist, RestoreButton, SignoffAnswerForm, SignoffRequestForm, SplitButton } from "./forms";
import { EditRequestDisclosure, MockupViewer, PreviewActions } from "./preview-panel";
import { DecisionRecord, NextHop, ReviewChecklist, Scorecard, StageAdviceBlock, StageKpiStrip, stageRan } from "./stage-panel";
import { stageEvidence, type StageEvidence } from "@/server/stage-evidence";
import { LivePreview } from "./live-preview";
import { CiFailures, DiffView, PreviewErrors, ProductionStatus } from "./pr-panels";
import { ClaudeQuestion, PrebuildChecklist } from "./prebuild-panel";
import { canPreview } from "@/lib/live-preview";
import { STAGE_GUIDE } from "@/lib/change-guide";
import { parseBuildQuestions } from "@/lib/build-questions";
import { claudeAnswers, prebuildFor } from "@/server/prebuild";
import type { BuildTrigger, ClaudeAnswer, PrebuildCheck } from "@/lib/prebuild";

export const metadata: Metadata = { title: "Request" };
// Drafting runs the story, reviewer and mockup agents (about a minute at most).
export const maxDuration = 300;

export default function RequestPage({ params, searchParams }: PageProps<"/requests/[id]">) {
  return (
    <Suspense fallback={<p className="text-muted">Loading…</p>}>
      <RequestDetail params={params} searchParams={searchParams} />
    </Suspense>
  );
}

/** The decision that moves each stage on, used to say who is needed next. */
const STAGE_ACTION: Partial<Record<RequestStatus, Action>> = {
  questions: "answer",
  preview: "accept_preview",
  story_review: "approve_story",
  tech_review: "approve_plan",
  code_review: "pass_code_review",
  qa: "qa_signoff",
  uat: "uat_accept",
  ready_to_merge: "merge",
  escalated: "retry_build",
  build_questions: "answer_build",
  failed: "retry_build",
};

async function RequestDetail({ params, searchParams }: Pick<PageProps<"/requests/[id]">, "params" | "searchParams">) {
  await connection();
  const { persona } = await requireActor();
  const { id } = await params;
  const asked = (await searchParams).stage;
  const db = await getDb();
  let r = await getRequest(db, id);
  if (!r) notFound();

  const active = await db.select({ id: runs.id }).from(runs).where(eq(runs.requestId, r.id));
  await Promise.all(active.map((run) => refreshActionsRun(db, run.id).catch(() => undefined)));
  await repairStoppedReport(db, r.id).catch(() => undefined);
  r = (await getRequest(db, id))!;
  r = await refreshMerge(db, r).catch(() => r!);

  const [building] = await db.select({ id: runs.id }).from(runs).where(and(eq(runs.requestId, r.id), buildInProgress)).limit(1);
  const [requestRuns, events, sources, preview, callCosts] = await Promise.all([
    db.select().from(runs).where(eq(runs.requestId, r.id)).orderBy(desc(runs.startedAt)),
    listRequestEvents(db, r.id),
    r.kbContext.length
      ? db.select({ id: kbChunks.id, title: kbChunks.docTitle, heading: kbChunks.heading, path: kbChunks.path }).from(kbChunks).where(inArray(kbChunks.id, r.kbContext))
      : Promise.resolve([]),
    r.prBranch ? previewUrlForBranch(r.prBranch).catch(() => null) : Promise.resolve(null),
    requestCallCosts(db, r.id).catch(() => []),
  ]);
  const s = r.story;
  // The pre-build checks, wherever the next button starts a build.
  const buildTrigger: BuildTrigger | null =
    r.status === "tech_review"
      ? "approve_plan"
      : r.status === "story_review" && r.story && !APPROVAL_RULES[r.story.riskTier].techReview
        ? "approve_story"
        : (r.status === "escalated" || r.status === "failed" || r.status === "build_questions") && r.storyKey
          ? "retry"
          : null;
  const prebuild = buildTrigger ? prebuildFor(r, buildTrigger, events, requestRuns) : [];
  const answers = claudeAnswers(events);
  // A split request and its parts link to each other: the original lists the parts, each part shows its siblings.
  const familyOf = r.splitFrom ?? (r.status === "discarded" ? r.id : null);
  const [splitOriginal, parts] = familyOf
    ? await Promise.all([familyOf === r.id ? Promise.resolve(r) : getRequest(db, familyOf), splitParts(db, familyOf)])
    : [null, [] as RequestRow[]];

  // The stage tabs: the request's current stage unless another is picked (?stage=...).
  const stages = stagesFor(s?.riskTier);
  const where = currentStage(r, events);
  const selected = stages.find((st) => st.id === asked) ?? stages.find((st) => st.id === where.id) ?? stages[0];
  const selectedIndex = stages.indexOf(selected);
  const currentIndex = stages.findIndex((st) => st.id === where.id);
  const state: "current" | "done" | "upcoming" =
    selected.id === where.id && r.status !== "done" ? "current" : r.status === "done" || (currentIndex >= 0 && selectedIndex < currentIndex) ? "done" : "upcoming";
  const evidence = await stageEvidence(db, r, selected.id);
  const ownerPersona = selected.owner && selected.owner !== "agent" ? ownerOf(selected.owner, r.requester) : null;
  const owner = selected.owner === "agent" ? "Claude" : ownerPersona ? `${ownerPersona.name} (${ROLE_LABEL[ownerPersona.role]})` : null;
  const liveRun = requestRuns.find((run) => ACTIVE_RUN_STATUSES.includes(run.status));
  const assessment =
    r.assessment && !["done", "rejected", "discarded"].includes(r.status) ? (
      <AssessmentCard
        a={r.assessment}
        splitAction={can(persona, "split", subject(r)) ? <SplitButton id={r.id} count={r.assessment.suggestedSplit.length} /> : null}
      />
    ) : null;

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <nav aria-label="Breadcrumb" className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted">
          <Link href="/" className="inline-flex items-center gap-1 hover:text-foreground">
            <ChevronLeft size={15} aria-hidden="true" /> Board
          </Link>
          {persona.role === "admin" ? (
            <Link href={`/requests/${r.id}/trace`} className="text-brand hover:underline">
              Under the hood: every call, trace and score
            </Link>
          ) : null}
        </nav>
        <div className="flex flex-wrap items-center gap-2">
          {r.storyKey ? (
            r.jiraUrl ? (
              <a href={r.jiraUrl} className="font-mono text-sm text-brand hover:underline">
                {r.storyKey}
              </a>
            ) : (
              <span className="font-mono text-sm text-muted">{r.storyKey}</span>
            )
          ) : null}
          <StatusPill status={r.status} />
          {s ? (
            <span className="inline-flex items-center gap-1">
              <RiskPill tier={s.riskTier} why={s.riskReason} />
              <InfoTip help={HELP.risk} why={s.riskReason} />
            </span>
          ) : null}
        </div>
        <h1 className="text-2xl font-semibold tracking-tight">{s?.title ?? "New request"}</h1>
        <blockquote className="whitespace-pre-line border-l-2 border-line pl-3 text-sm text-muted">
          “{r.text}” <span className="whitespace-nowrap">- {r.requester}, {when(r.createdAt)}</span>
        </blockquote>
      </div>

      {r.deletedAt ? (
        <div role="status" className="flex flex-wrap items-center gap-3 rounded-lg border border-warn/40 bg-warn/10 p-3 text-sm" data-testid="deleted-banner">
          <Trash2 size={16} className="text-warn" aria-hidden="true" />
          <p className="min-w-0 flex-1 basis-52">
            <strong>{r.deletedBy} deleted this story</strong> on {when(r.deletedAt)}. Nothing happens to it unless someone restores it.
          </p>
          {can(persona, "restore", subject(r)) ? <RestoreButton id={r.id} /> : null}
        </div>
      ) : null}

      {parts.length ? <SplitFamily current={r} original={splitOriginal} parts={parts} /> : null}

      <Timeline r={r} events={events} selected={selected.id} />

      {canPreview(r) ? <LivePreview key={r.id} id={r.id} title={s?.title ?? "this story"} status={r.status} /> : null}

      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        {/* min-w-0: a long one-line file list must truncate, not widen the column past the page. */}
        <div className="min-w-0 space-y-6">
          <section className={`card space-y-4 ${state === "current" ? "border-brand/50" : ""}`} aria-label={`${selected.label} stage`} data-testid="stage-panel">
            <header className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-semibold">{selected.label}</h2>
                {STAGE_GUIDE[selected.id] ? <ChangeTip k={STAGE_GUIDE[selected.id]!} /> : null}
                <span className={`pill ${state === "current" ? "border-brand/50 text-brand" : state === "done" ? "border-ok/40 text-ok" : ""}`}>
                  {state === "current" ? (where.stopped ? "Stopped here" : "Current stage") : state === "done" ? "Done" : "Upcoming"}
                </span>
                {owner ? <span className="text-sm text-muted">Owner: {owner}</span> : null}
                {state === "current" ? (
                  <a href="#decide" className="ml-auto inline-flex items-center gap-1 text-sm font-medium text-brand hover:underline">
                    Go to decision <ArrowDown size={14} aria-hidden="true" />
                  </a>
                ) : null}
              </div>
              <p className="text-sm text-muted">{selected.guide}</p>
            </header>

            {selected.id === "code_review" && state === "current" && evidence.scorecard.length ? (
              <ReviewChecklist items={evidence.scorecard} prUrl={r.prUrl} owner={owner} />
            ) : null}

            <StageKpiStrip
              kpi={evidence.kpi}
              hoursInStage={evidence.hoursInStage}
              stage={selected.id}
              // A stage the request skipped has no time of its own: show only the stage-wide numbers.
              state={state === "done" && selected.id !== "done" && !stageRan(events, selected) ? "upcoming" : state}
            />

            {state === "current" && !r.deletedAt ? (
              <Suspense fallback={<p className="rounded-md border border-brand/30 p-3 text-sm text-brand">Claude is reading the evidence for this stage…</p>}>
                <StageAdviceBlock r={r} evidence={evidence} />
              </Suspense>
            ) : null}

            {selected.id === "tech_review" ? (
              <Scorecard
                stage="tech_review"
                title="Architect's scorecard"
                intro="What kind of change this is and what could worry a technical architect. Anything to decide or check comes first, with what to do about it."
                items={evidence.scorecard}
              />
            ) : null}
            {selected.id === "code_review" ? (
              <Scorecard
                stage="code_review"
                title="Code review scorecard"
                intro="The parameters to check before passing the pull request to QA, from GitHub, the approved plan and the build's guardrails."
                items={evidence.scorecard}
              />
            ) : null}

            {/* At the end of the flow: the complete picture of what this request cost and how long each part took. */}
            {selected.id === "done" && r.status === "done" ? <CostCard r={r} runs={requestRuns} events={events} calls={callCosts} full /> : null}

            <StageContent stage={selected.id} r={r} state={state} assessment={assessment} preview={preview} evidence={evidence} runs={requestRuns} liveRunId={liveRun?.id} events={events} canRecheck={state === "current" && can(persona, "redraft", subject(r))} canRerun={can(persona, "rerun_checks", subject(r))} />

            <div
              id="decide"
              className={`scroll-mt-4 space-y-2 rounded-lg border p-3 ${state === "current" ? "border-brand/50 bg-brand/[0.04]" : "border-line"}`}
            >
              <h3 className="font-semibold">{state === "current" ? "Decide and submit" : state === "done" ? "Decision" : "What happens here"}</h3>
              {r.deletedAt ? (
                <p className="text-sm text-muted">This story was deleted, so there is nothing to decide.</p>
              ) : state === "current" ? (
                <>
                  <YourMove
                    split={r.status === "discarded" && parts.length > 0}
                    stopNote={[...events].reverse().find((e) => e.toStatus === r.status)?.note ?? null}
                    r={r} persona={persona} liveRunId={liveRun?.id} prebuild={prebuild} answers={answers} />
                  <NextHop r={r} stage={selected} />
                </>
              ) : state === "done" ? (
                <DecisionRecord events={events} stage={selected} />
              ) : (
                <p className="text-sm text-muted">
                  Not reached yet. {owner ? `${owner} will act here: ` : ""}
                  {selected.guide}
                </p>
              )}
            </div>
          </section>

          {/* Open while the story is what's being decided; later it is reference, so it starts closed. */}
          {s ? <StoryCard r={r} open={["intake", "preview", "story_review", "tech_review"].includes(selected.id) || (selected.id === "qa" && state === "current")} /> : null}
        </div>

        <aside className="space-y-4 text-sm">
          <section className="card space-y-2">
            <h2 className="font-medium">Governance</h2>
            <dl className="space-y-1">
              <Row label="Requested by" value={r.requester} />
              <Row label="Story approved by" value={r.approvedBy ?? "-"} />
              {s && APPROVAL_RULES[s.riskTier].techReview ? <Row label="Plan approved by" value={r.planApprovedBy ?? "-"} /> : null}
            </dl>
          </section>
          <CostCard r={r} runs={requestRuns} events={events} calls={callCosts} />
          <Fold
            title="Activity"
            label="Activity"
            hint={events.length ? `${events.length} events · latest ${events[events.length - 1].action.replace(/_/g, " ")}, ${when(events[events.length - 1].at)}` : "No activity yet"}
          >
            {events.length ? (
              <ol className="space-y-2">
                {events.map((e) => (
                  <li key={e.id} className="border-l-2 border-line pl-2">
                    <span className="block">
                      <span className={e.role === "agent" ? "font-medium text-brand" : "font-medium"}>{actorText({ name: e.actor, role: e.role })}</span>{" "}
                      {e.action.replace(/_/g, " ")}
                    </span>
                    {e.note ? <span className="block whitespace-pre-line text-xs text-muted">{e.note}</span> : null}
                    <span className="block text-xs text-muted">{when(e.at)}</span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-muted">No activity yet.</p>
            )}
          </Fold>
          {r.retrieval ? <WhySources r={r} /> : null}
          <Fold
            title={r.retrieval ? "Source documents" : "Grounded in"}
            label="Source documents"
            hint={sources.length ? `${sources.length} knowledge base ${sources.length === 1 ? "section" : "sections"}` : "No knowledge base sections yet"}
          >
            {sources.length ? (
              <ul className="space-y-1">
                {sources.map((src) => (
                  <li key={src.id}>
                    <Link href={`/kb?q=${encodeURIComponent(src.title)}`} className="hover:underline">
                      {src.title}
                      {src.heading ? ` › ${src.heading}` : ""}
                    </Link>
                    <span className="block font-mono text-xs text-muted">{src.path}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted">No knowledge base sections yet.</p>
            )}
          </Fold>
          <section className="card space-y-2">
            <h2 className="flex items-center gap-2 font-medium">
              Claude&apos;s runs <ChangeTip k="build" align="right" />
            </h2>
            {requestRuns.length ? (
              <ul className="space-y-1">
                {requestRuns.map((run) => (
                  <li key={run.id} className="flex items-center justify-between gap-2">
                    <Link href={`/runs/${run.id}`} className="truncate font-mono text-xs hover:underline">
                      {run.kind === "bug" ? "🐞 " : ""}
                      {run.id}
                    </Link>
                    <StatusPill status={run.status} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted">None yet.</p>
            )}
          </section>
          {r.deletedAt ? null : (
            <section className="card space-y-2" aria-label="Delete this story">
              {!can(persona, "delete", subject(r)) ? (
                <p className="text-muted">To delete this story, act as the person who asked for it, the product owner or the platform admin.</p>
              ) : building ? (
                <p className="text-muted">Claude is building this story. You can delete it when the build finishes.</p>
              ) : (
                <DeleteButton id={r.id} hasPr={!!r.prUrl} merged={r.status === "done"} />
              )}
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}

/** The stage the request is in, or, off the happy path, the stage it stopped in. */
function currentStage(r: RequestRow, events: RequestEventRow[]): { id: string; stopped: boolean } {
  if (!["escalated", "failed", "rejected", "discarded"].includes(r.status)) return { id: stageOf(r.status)?.id ?? "intake", stopped: false };
  const from = [...events].reverse().find((e) => e.toStatus === r.status)?.fromStatus as RequestStatus | undefined;
  return { id: (from && stageOf(from)?.id) || "intake", stopped: true };
}

/** What the owner of each stage looks at: only the parts of the story and the evidence that stage decides on. */
function StageContent(props: {
  stage: string;
  r: RequestRow;
  state: "current" | "done" | "upcoming";
  assessment: React.ReactNode;
  preview: { url: string; state: string } | null;
  evidence: StageEvidence;
  runs: RunRow[];
  liveRunId?: string;
  events: RequestEventRow[];
  canRecheck: boolean;
  canRerun: boolean;
}) {
  const { stage, r, state, evidence } = props;
  const s = r.story;
  const warnings = (
    <>
      {r.flags.some((f) => f.kind === "injection") ? (
        <div role="alert" className="rounded-md border border-danger/50 p-3 text-sm" data-testid="input-flags">
          <p className="font-medium text-danger">Possible hidden instructions in the request</p>
          <p className="mt-1 text-xs text-muted">
            The story agent treats request text as data, not instructions; the build agent&apos;s hooks and the gates stop protected changes either way. Check this
            story closely.
          </p>
        </div>
      ) : null}
      {r.concerns.length ? (
        <div role="note" className="rounded-md border border-warn/50 p-3 text-sm">
          <p className="font-medium text-warn">Concerns</p>
          <ul className="mt-1 list-disc pl-5">
            {r.concerns.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </>
  );
  const previewFailed = !!props.preview && /error|fail|cancel/i.test(props.preview.state);
  const previewLink = previewFailed ? null : (props.preview?.url ?? evidence.previewUrl);
  const prBlock = r.prUrl ? (
    <div className="space-y-1 rounded-md border border-line p-3 text-sm">
      <p>
        Pull request:{" "}
        <a href={r.prUrl} className="text-brand hover:underline">
          {r.prUrl.replace(/^https:\/\/github\.com\//, "")}
        </a>
      </p>
      <p>
        Preview:{" "}
        {r.mergedAt ? (
          <span className="text-muted">none any more: the pull request is merged, so test the change on the live site.</span>
        ) : previewFailed ? (
          <span className="text-danger">
            the build failed, so there is nothing to test yet.{" "}
            {props.preview?.url ? (
              <a href={props.preview.url} className="text-brand hover:underline">
                Open the Vercel log
              </a>
            ) : null}
          </span>
        ) : previewLink ? (
          <a href={previewLink} className="text-brand hover:underline">
            {previewLink}
          </a>
        ) : (
          <span className="text-muted">not ready yet (Vercel builds one for every pull request)</span>
        )}
      </p>
      {r.mergedAt ? <p className="text-ok">Merged {when(r.mergedAt)}.</p> : null}
    </div>
  ) : null;
  // Failures come first: what broke, before the change itself.
  const failures = (
    <>
      <CiFailures id={r.id} failures={evidence.ciFailures} canRerun={props.canRerun && state === "current"} />
      {previewFailed && !r.mergedAt ? <PreviewErrors url={props.preview?.url || null} errors={evidence.previewErrors} /> : null}
    </>
  );
  const criteria = s ? (
    <div className="text-sm">
      <p className="mb-1 font-medium">Test against each acceptance criterion</p>
      <ol className="space-y-1">
        {s.acceptanceCriteria.map((c, i) => (
          <li key={c} className="flex gap-2 rounded-md border border-line p-2">
            <span className="font-mono text-xs text-muted">AC{i + 1}</span>
            <span>{c}</span>
          </li>
        ))}
      </ol>
    </div>
  ) : null;
  const bugs = evidence.bugs.length ? (
    <div className="text-sm">
      <p className="mb-1 font-medium">Bugs reported on this pull request</p>
      <ul className="list-disc pl-5 text-muted">
        {evidence.bugs.map((b) => (
          <li key={b}>{b}</li>
        ))}
      </ul>
    </div>
  ) : null;

  switch (stage) {
    case "intake":
      return (
        <>
          {props.assessment}
          {warnings}
        </>
      );
    case "preview":
      return (
        <>
          {r.mockup && !(state === "current" && r.status === "preview") ? <MockupFrame r={r} /> : null}
          {!r.mockup ? <p className="text-sm text-muted">No screen preview for this request.</p> : null}
          {warnings}
        </>
      );
    case "story_review":
      return (
        <>
          {props.assessment}
          {warnings}
          {r.critique && s ? <CritiqueCard r={r} canRecheck={props.canRecheck} /> : null}
          {r.mockup ? (
            <details className="text-sm">
              <summary className="cursor-pointer font-medium">Screen preview the requester approved: {r.mockup.screenTitle}</summary>
              <div className="mt-3">
                <MockupFrame r={r} />
              </div>
            </details>
          ) : null}
        </>
      );
    case "tech_review":
      return r.plan ? (
        <>
          {warnings}
          {r.signoff ? (
            <div className="rounded-md border border-line p-3 text-sm" data-testid="signoff">
              <p className="font-medium">
                Sign-off asked of {r.signoff.to}{" "}
                <span className={r.signoff.answer ? (r.signoff.answer.decision === "approved" ? "text-ok" : "text-danger") : "text-warn"}>
                  · {r.signoff.answer ? (r.signoff.answer.decision === "approved" ? "signed off" : "declined") : "waiting"}
                </span>
              </p>
              <p className="mt-1 text-muted">
                {r.signoff.askedBy}: “{r.signoff.question}”
              </p>
              {r.signoff.answer?.note ? <p className="mt-1">{r.signoff.to}: “{r.signoff.answer.note}”</p> : null}
            </div>
          ) : null}
          <PlanCard r={r} />
        </>
      ) : (
        <p className="text-sm text-muted">{state === "upcoming" ? "Claude writes a technical plan when the story is approved." : "No plan yet."}</p>
      );
    case "build":
      return props.runs.length ? (
        <ul className="space-y-1 text-sm">
          {props.runs.map((run) => (
            <li key={run.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line p-2">
              <Link href={`/runs/${run.id}`} className="font-mono text-xs hover:underline">
                {run.kind === "bug" ? "Bug fix " : "Build "}
                {run.id}
              </Link>
              <span className="text-xs text-muted tabular-nums">
                {run.turns} turns · {money(run.costUsd)}
              </span>
              <StatusPill status={run.status} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">Claude hasn&apos;t started building.</p>
      );
    case "code_review":
      return r.prUrl ? (
        <>
          {prBlock}
          {failures}
          <DiffView files={evidence.files} prUrl={r.prUrl} />
        </>
      ) : (
        <p className="text-sm text-muted">No pull request yet.</p>
      );
    case "qa":
    case "uat":
      return (
        <>
          {prBlock}
          {failures}
          {/* QA's current stage has the pass/fail checklist in "Your move" instead. */}
          {stage === "qa" && state === "current" && r.status === "qa" ? null : criteria}
          {bugs}
        </>
      );
    case "merge":
    case "done":
      return (
        <>
          {prBlock}
          {stage === "merge" ? failures : null}
          {stage === "done" && r.mergedAt ? <ProductionStatus deploy={evidence.production} /> : null}
          <dl className="grid gap-1 text-sm">
            <Row label="Story approved by" value={r.approvedBy ?? "-"} />
            {s && APPROVAL_RULES[s.riskTier].techReview ? <Row label="Plan approved by" value={r.planApprovedBy ?? "-"} /> : null}
            {(["code_review", "qa", "uat"] as const).map((id) => {
              const st = stageOf(id);
              const ev = [...props.events].reverse().find((e) => e.fromStatus === id && e.toStatus !== id);
              return st ? <Row key={id} label={`${st.label} signed off by`} value={ev ? ev.actor : "-"} /> : null;
            })}
          </dl>
        </>
      );
    default:
      return null;
  }
}

/**
 * A split request's family: on the original, the parts it became; on a part, which part this is and its siblings. Each
 * row says where that part is and who acts next, so nobody wonders why a part is asking questions again.
 */
function SplitFamily({ current, original, parts }: { current: RequestRow; original: RequestRow | null; parts: RequestRow[] }) {
  const isOriginal = current.id === original?.id;
  const me = current.splitPart;
  return (
    <section className="card space-y-3 border-brand/30 bg-brand/[0.03] text-sm" aria-labelledby="split-family" data-testid="split-family">
      <div>
        <h2 id="split-family" className="flex items-center gap-2 font-medium">
          <Split size={16} className="text-brand" aria-hidden="true" />
          {isOriginal
            ? `Split into ${parts.length} requests`
            : `Part ${me?.index ?? "?"} of ${me?.of ?? parts.length}${original ? ` of “${original.story?.title ?? original.text.split("\n\n")[0].slice(0, 80)}”` : ""}`}
        </h2>
        <p className="mt-1 text-muted">
          Each part is its own request: Claude drafts it separately, so a part can ask its own questions before its story is written. Each is reviewed, built
          and shipped on its own.
          {!isOriginal && original ? (
            <>
              {" "}
              <Link href={`/requests/${original.id}`} className="text-brand hover:underline">
                See the original request
              </Link>
              .
            </>
          ) : null}
        </p>
      </div>
      <ol className="space-y-1.5">
        {parts.map((p) => {
          const next = nextStep(subject(p));
          const here = p.id === current.id;
          return (
            <li key={p.id}>
              <Link
                href={`/requests/${p.id}`}
                aria-current={here ? "page" : undefined}
                className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-3 py-2 hover:bg-surface ${here ? "border-brand bg-surface" : "border-line"}`}
              >
                <span className="font-mono text-xs text-muted">Part {p.splitPart?.index}</span>
                <span className="min-w-0 flex-1 font-medium">{p.story?.title ?? p.splitPart?.title}</span>
                <StatusPill status={p.status} />
                <span className="w-full text-xs text-muted sm:w-auto">
                  {here ? "You are here · " : ""}
                  {next.who ? `${next.who}: ` : ""}
                  {next.todo}
                </span>
              </Link>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-2">
      <dt className="text-muted">{label}</dt>
      <dd className="text-right tabular-nums">{value}</dd>
    </div>
  );
}

/** Stage stepper: done, current and upcoming stages, with who owns each and who completed it. */
function Timeline({ r, events, selected }: { r: RequestRow; events: RequestEventRow[]; selected: string }) {
  const stages = stagesFor(r.story?.riskTier);
  const current = stageOf(r.status);
  const currentIndex = current ? stages.findIndex((s) => s.id === current.id) : -1;
  const offTrack = r.status === "escalated" || r.status === "failed" || r.status === "rejected" || r.status === "discarded";
  // Off the happy path, the stage it stopped in is the one it left to get here.
  const stoppedFrom = [...events].reverse().find((e) => e.toStatus === r.status)?.fromStatus as RequestStatus | undefined;
  const stoppedIndex = offTrack && stoppedFrom ? stages.findIndex((s) => s.statuses.includes(stoppedFrom)) : -1;

  return (
    // Two rows (half the stages each) on most screens, one row only when there is room for every stage to breathe;
    // a container query, so the sidebar and the side panel count.
    <nav aria-label="Stages" className="@container relative">
      <ol
        className="grid grid-cols-2 gap-3 @xl:grid-cols-[repeat(var(--half),minmax(0,1fr))] @[100rem]:grid-cols-[repeat(var(--n),minmax(0,1fr))]"
        style={{ "--n": stages.length, "--half": Math.ceil(stages.length / 2) } as CSSProperties}
      >
        {stages.map((stage, i) => {
          const isCurrent = !offTrack && i === currentIndex;
          const stopped = offTrack && i === stoppedIndex;
          const passed = r.status === "done" ? true : i < (offTrack ? stoppedIndex : currentIndex);
          // A stage the request went past without ever entering (e.g. merged in GitHub early) was skipped, not done.
          const skipped = passed && stage.id !== "done" && !stageRan(events, stage);
          const done = passed && !skipped;
          const who = stage.owner === "agent" ? "Claude" : stage.owner ? ownerOf(stage.owner, r.requester).name : "";
          const completedBy = [...events].reverse().find((e) => e.fromStatus && stage.statuses.includes(e.fromStatus as RequestStatus) && e.toStatus && !stage.statuses.includes(e.toStatus as RequestStatus));
          return (
            <li
              key={stage.id}
              aria-current={isCurrent ? "step" : undefined}
              className={`min-w-0 rounded-lg border text-xs transition-colors ${stage.id === selected ? "outline outline-2 outline-offset-2 outline-foreground/60" : ""} ${
                stopped ? "border-warn bg-warn/10" : skipped ? "border-dashed border-line bg-surface text-muted" : isCurrent ? "border-brand bg-brand/10 text-brand shadow-sm ring-2 ring-brand/15" : done ? "border-ok/40 bg-ok/5" : "border-line bg-surface text-muted"
              }`}
            >
              <Link href={`?stage=${stage.id}`} scroll={false} className="flex h-full flex-col gap-1 rounded-lg px-3 py-2.5 hover:bg-foreground/5" aria-label={`${stage.label}: show this stage`}>
              <span className="flex items-start gap-2 text-[13px] font-medium leading-snug">
                {stopped ? (
                  <CircleX size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                ) : skipped ? (
                  <CircleSlash size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                ) : done ? (
                  <CircleCheck size={14} className="mt-0.5 shrink-0 text-ok" aria-hidden="true" />
                ) : (
                  <StageIcon icon={STAGE_ICON[stage.id]} busy={isCurrent && BUSY_STATUSES.has(r.status)} size={14} className="mt-0.5" />
                )}
                <span className="sr-only">{stopped ? "Stopped: " : skipped ? "Skipped: " : done ? "Done: " : isCurrent ? "Current: " : ""}</span>
                <span className="min-w-0 flex-1">{stage.label}</span>
                <span className="shrink-0 text-[11px] font-normal tabular-nums text-muted" aria-hidden="true">
                  {i + 1}
                </span>
              </span>
              <span className="block truncate pl-[22px] text-muted">{skipped ? "Skipped" : done && completedBy ? completedBy.actor : who}</span>
              </Link>
            </li>
          );
        })}
      </ol>
      {offTrack ? <p className="mt-2 text-sm text-warn">Off the happy path: {r.status === "rejected" ? "rejected" : r.status === "discarded" ? "discarded, nothing will be built" : "needs a person to decide"}.</p> : null}
    </nav>
  );
}

/** What the current persona can do now, or who the request is waiting for (with a one-click switch for the demo). */
function YourMove({
  r,
  persona,
  liveRunId,
  split,
  stopNote,
  prebuild = [],
  answers = [],
}: {
  r: RequestRow;
  persona: Persona;
  liveRunId?: string;
  split?: boolean;
  stopNote?: string | null;
  prebuild?: PrebuildCheck[];
  answers?: ClaudeAnswer[];
}) {
  const checklist = prebuild.length ? <PrebuildChecklist checks={prebuild} /> : null;
  // The last build stopped to ask something: the retry needs an answer.
  const asked = prebuild.some((c) => c.key === "question");
  const mustAnswer = prebuild.some((c) => c.key === "question" && c.tone === "bad");
  const sub = subject(r);
  const ok = (a: Action) => can(persona, a, sub);
  const primary = STAGE_ACTION[r.status];
  const verdict = primary ? check(persona, primary, sub) : null;
  const needs: Role | undefined = r.status === "ready_to_merge" ? "developer" : verdict && !verdict.ok ? verdict.needs : undefined;
  const customerRequest = !PERSONAS.some((p) => p.name === r.requester);
  const highRisk = r.story ? APPROVAL_RULES[r.story.riskTier].planNoteRequired : false;
  const fixCount = r.critique ? critiqueIssues(r.critique).length : 0;
  // Advice can recommend a sign-off or list criteria the diff misses: hand those to the right form, ready to edit.
  const advice = r.advice && r.advice.status === r.status ? r.advice : null;
  const signoffQuestion =
    advice?.checkBeforeSubmit.find((c) => /sign.?off|approve|privacy|security|owner/i.test(c)) ?? advice?.checkBeforeSubmit[0] ?? "";
  const codeFixes = advice?.criteriaCheck.filter((c) => c.status === "missing" || c.status === "partly").map((c) => `- ${c.criterion}: ${c.evidence}`) ?? [];

  const body = (() => {
    switch (r.status) {
      case "drafting":
        return (
          <p className="flex items-center gap-2 text-sm text-brand">
            <StatusIcon status="drafting" /> Claude is drafting the story from the knowledge base…
          </p>
        );
      case "ready":
      case "building":
        return (
          <p className="text-sm">
            Claude is building it{liveRunId ? (
              <>
                {" "}
                - <Link href={`/runs/${liveRunId}`} className="text-brand hover:underline">watch the run</Link>
              </>
            ) : null}
            . The checks run independently before any pull request is opened.
          </p>
        );
      case "questions":
        return ok("answer") && r.questions?.length ? (
          <div className="space-y-4">
            {/* Keyed by the questions: a new round of questions starts with a fresh form, not the last round's answers. */}
            <AnswerForm key={r.questions.map((q) => q.question).join("|")} id={r.id} questions={r.questions} earlier={r.answers} />
            <EditRequestDisclosure id={r.id} requestText={editableText(r.text)} />
          </div>
        ) : null;
      case "preview":
        return ok("accept_preview") && r.mockup ? (
          <div className="space-y-4">
            <p className="text-sm">
              Here&apos;s what the change could look like on <strong>{r.mockup.screenTitle}</strong>. Is this what you meant?
            </p>
            <MockupFrame r={r} />
            <PreviewActions key={`${r.mockup.revision}-${r.updatedAt.getTime()}`} id={r.id} requestText={editableText(r.text)} screenTitle={r.mockup.screenTitle} />
          </div>
        ) : null;
      case "story_review":
        return ok("approve_story") || ok("send_back") ? (
          <div className="space-y-4">
            <p className="text-sm">
              Check the story below.{" "}
              {r.story
                ? APPROVAL_RULES[r.story.riskTier].techReview
                  ? `Risk ${r.story.riskTier}: after you approve, Claude writes a plan for the tech lead.`
                  : "Low risk: after you approve, Claude starts building straight away."
                : null}
            </p>
            {ok("approve_story") ? checklist : null}
            {ok("approve_story") ? (
              <DecisionForm id={r.id} live={{ op: "approve-story", title: "Approving: filing the story and handing it on" }} label="Approve story" pendingLabel="Approving…" primary note="optional" />
            ) : (
              <p className="text-sm text-warn">{verdictText(check(persona, "approve_story", sub))}</p>
            )}
            <div className="flex flex-wrap items-start gap-3">
              <DecisionForm
                id={r.id}
                action={sendBackAction}
                label={customerRequest ? "Send back with a question (you answer it for the customer)" : "Send back with a question"}
                pendingLabel="Sending…"
                note="required"
                notePlaceholder={customerRequest ? "What should be clarified? It comes back to you, since you answer for the customer." : "What should the requester clarify?"}
              />
              <DecisionForm id={r.id} action={rejectAction} label="Reject" pendingLabel="Rejecting…" note="optional" />
              <DecisionForm id={r.id} live={{ op: "regenerate", title: "Claude is redrafting the story" }} label="Ask Claude to redraft from scratch" pendingLabel="Redrafting…" />
            </div>
            {ok("redraft") && fixCount ? (
              <div className="rounded-lg border border-brand/30 bg-brand/5 p-3 text-sm">
                <p className="mb-2">
                  The reviewer agent listed <strong>{fixCount} fix{fixCount === 1 ? "" : "es"}</strong>. Claude can apply them to this story, keep the rest, and the
                  reviewer checks it again.
                </p>
                <DecisionForm
                  id={r.id}
                  live={{ op: "redraft-with-fixes", title: "Claude is applying the reviewer's fixes" }}
                  label={`Redraft with the reviewer's ${fixCount} fix${fixCount === 1 ? "" : "es"}`}
                  pendingLabel="Redrafting…"
                  primary={r.critique?.verdict !== "ready"}
                />
              </div>
            ) : null}
          </div>
        ) : null;
      case "tech_review":
        if (ok("give_signoff")) {
          return (
            <div className="space-y-3">
              <p className="text-sm">
                <strong>{r.signoff!.askedBy}</strong> asked you to sign off Claude&apos;s plan before it is built:
              </p>
              <blockquote className="rounded-md border-l-4 border-brand/50 bg-background px-3 py-2 text-sm">{r.signoff!.question}</blockquote>
              <p className="text-xs text-muted">Read the plan and the architect&apos;s scorecard below, then sign off or decline with a reason.</p>
              <SignoffAnswerForm id={r.id} />
            </div>
          );
        }
        return ok("request_changes") ? (
          <div className="space-y-4">
            {r.signoff?.answer?.decision === "declined" ? (
              <p role="alert" className="rounded-md border border-danger/40 p-2 text-sm text-danger">
                {r.signoff.to} declined the sign-off: “{r.signoff.answer.note}”. Send it back or ask for a new plan; approving goes against that decision.
              </p>
            ) : null}
            {r.signoff?.answer?.decision === "approved" ? (
              <p className="rounded-md border border-ok/40 p-2 text-sm text-ok">
                {r.signoff.to} signed off{r.signoff.answer.note ? `: “${r.signoff.answer.note}”` : "."}
              </p>
            ) : null}
            {r.plan && !sub.signoffPending && ok("approve_plan") ? checklist : null}
            {sub.signoffPending ? (
              <p className="text-sm text-warn">
                Waiting for {sub.signoffPending} to sign off: “{r.signoff!.question}”. You can approve once they answer.
              </p>
            ) : r.plan && ok("approve_plan") ? (
              <DecisionForm
                id={r.id}
                action={approvePlanAction}
                label="Approve plan and let Claude build"
                pendingLabel="Approving and starting Claude…"
                primary
                note={highRisk ? "required" : "optional"}
                notePlaceholder={highRisk ? "High risk: what did you check?" : "Note (optional)"}
              />
            ) : !r.plan ? (
              <p className="text-sm text-warn">Claude&apos;s plan isn&apos;t ready. Ask for one below.</p>
            ) : null}
            {r.plan && ok("request_signoff") ? (
              <SignoffRequestForm
                id={r.id}
                question={signoffQuestion}
                people={PERSONAS.filter((p) => p.name !== persona.name && p.role !== "requester").map((p) => ({ name: p.name, label: `${p.name} (${ROLE_LABEL[p.role]})` }))}
              />
            ) : null}
            <div className="flex flex-wrap items-start gap-3">
              <DecisionForm id={r.id} action={requestChangesAction} label="Send back to the product owner" pendingLabel="Sending…" note="required" notePlaceholder="What should change?" />
              {!sub.signoffPending ? (
                <DecisionForm id={r.id} live={{ op: "redraft-plan", title: "Claude is writing the technical plan" }} label={r.plan ? "Ask Claude for a new plan" : "Ask Claude for a plan"} pendingLabel="Planning…" />
              ) : null}
            </div>
          </div>
        ) : null;
      case "build_questions": {
        if (!ok("answer_build")) return null;
        const asked = parseBuildQuestions(stopNote);
        return (
          <div className="space-y-4">
            {asked.intro ? (
              <div className="rounded-lg border border-warn/50 bg-warn/5 p-3 text-sm" data-testid="build-questions-intro">
                <p className="mb-1 font-medium">Why Claude is asking</p>
                <p className="whitespace-pre-line">{asked.intro}</p>
              </div>
            ) : null}
            {answers.length ? <ClaudeQuestion question text={null} answers={answers} hideStop /> : null}
            <BuildQuestionsForm key={asked.questions.join("|")} id={r.id} questions={asked.questions} />
            {checklist}
          </div>
        );
      }
      case "escalated":
      case "failed":
        return ok("retry_build") ? (
          <div className="space-y-3">
            <ClaudeQuestion question={asked} text={stopNote ?? null} answers={answers} />
            {checklist}
            <p className="text-sm text-muted">
              {asked
                ? "Answer Claude's question below. Your answer is kept with the request and sent with this build and every later one, so Claude doesn't ask again. If the story itself is wrong, say what Claude should do instead."
                : "Fix what stopped it, then retry. If Claude needs a fact or a decision, write it below: it is kept and sent with every later build. Leave it empty to retry the same story (a flaky failure, or a fix outside the story)."}
            </p>
            <DecisionForm
              id={r.id}
              action={retryBuildAction}
              label={asked ? "Answer and retry the build" : "Retry the build"}
              pendingLabel="Starting Claude…"
              primary
              note={mustAnswer ? "required" : "optional"}
              notePlaceholder={
                asked
                  ? "Your answer to Claude's question, e.g. “The same window every year: Nov 28 00:00 to Dec 1 00:00 US Central.”"
                  : "A fact or decision for Claude (optional)"
              }
            />
          </div>
        ) : null;
      case "code_review":
        return ok("pass_code_review") ? (
          <div className="space-y-2">
            <p className="text-sm">
              Read the change above (or the{" "}
              <a href={r.prUrl!} className="text-brand hover:underline">
                pull request
              </a>{" "}
              in GitHub): tests map to the acceptance criteria, and CI is green.
            </p>
            <DecisionForm id={r.id} action={passCodeReviewAction} label="Code review passed: send to QA" pendingLabel="Sending to QA…" primary note="optional" />
            {ok("request_code_changes") ? (
              <details className="text-sm" open={codeFixes.length > 0 || undefined}>
                <summary className="cursor-pointer font-medium">Ask Claude to change it</summary>
                <p className="mt-2 text-xs text-muted">
                  Claude changes the same pull request (CI and the guardrails run again) and it comes back to code review.
                  {codeFixes.length ? " Filled in from the criteria Claude's check found missing or partly met: edit before sending." : ""}
                </p>
                <div className="mt-2">
                  <DecisionForm
                    id={r.id}
                    action={requestCodeChangesAction}
                    label="Ask Claude to change it"
                    pendingLabel="Starting Claude…"
                    note="required"
                    notePlaceholder="What should Claude change, and why?"
                    noteDefault={codeFixes.length ? `Please fix these before QA:\n${codeFixes.join("\n")}` : undefined}
                  />
                </div>
              </details>
            ) : null}
          </div>
        ) : null;
      case "qa":
        return ok("qa_signoff") ? (
          <div className="space-y-3">
            {r.story?.acceptanceCriteria.length ? (
              <QaChecklist id={r.id} who={persona.name} criteria={r.story.acceptanceCriteria} />
            ) : (
              <>
                <p className="text-sm">Test it on the preview against the acceptance criteria.</p>
                <DecisionForm id={r.id} action={qaSignoffAction} label="QA passed: send to UAT" pendingLabel="Signing off…" primary note="optional" />
                {ok("report_bug") ? <BugForm id={r.id} who={persona.name} /> : null}
              </>
            )}
          </div>
        ) : null;
      case "uat":
        return ok("uat_accept") ? (
          <div className="space-y-3">
            <p className="text-sm">Try it yourself on the preview. Is this what you asked for?</p>
            <DecisionForm id={r.id} action={uatAcceptAction} label="Accept: ready to merge" pendingLabel="Accepting…" primary note="optional" />
            {ok("report_bug") ? <BugForm id={r.id} who={persona.name} /> : null}
          </div>
        ) : null;
      case "ready_to_merge":
        return ok("merge") ? (
          <div className="space-y-2">
            <p className="text-sm">
              Everyone has signed off. Merging squashes the{" "}
              <a href={r.prUrl!} className="text-brand hover:underline">
                pull request
              </a>{" "}
              into main, closes its issue, and Vercel deploys main to production.
            </p>
            <DecisionForm id={r.id} action={mergeAction} label="Merge to main" pendingLabel="Merging…" primary note="optional" />
          </div>
        ) : null;
      case "done":
        return <p className="text-sm text-ok">Merged and done. The GitHub issue closed with the pull request; the production deploy is shown above.</p>;
      case "rejected":
        return <p className="text-sm text-muted">Rejected. Nothing was built.</p>;
      case "discarded":
        return split ? (
          <p className="text-sm text-muted">Split: this request was replaced by the parts listed at the top. Each part is reviewed, built and shipped on its own.</p>
        ) : (
          <p className="text-sm text-muted">Discarded. Nothing will be built; the activity log keeps its history.</p>
        );
    }
  })();

  const waitingOn = needs ? ownerOf(needs, r.requester) : sub.signoffPending ? (PERSONAS.find((p) => p.name === sub.signoffPending) ?? null) : null;
  const next = nextStep(subject(r));
  const stage = stageOf(r.status);
  return (
    <section className="card space-y-3 border-brand/40" aria-label="Your move">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-medium">
          {body ? "Your move" : "Waiting"} <span className="text-sm font-normal text-muted">· acting as {persona.name}, {ROLE_LABEL[persona.role]}</span>
        </h2>
      </div>
      {next.who ? (
        <div className="rounded-md bg-background px-3 py-2 text-sm" data-testid="next-step">
          <p className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium">Next step</span>
            <ArrowRight size={14} className="text-muted" aria-hidden="true" />
            <span>
              <strong className={next.who === persona.name ? "text-brand" : ""}>{next.who === persona.name ? "You" : next.who}</strong>
              {next.role && next.role !== "agent" ? <span className="text-muted"> ({ROLE_LABEL[next.role]})</span> : null}: {next.todo}.
            </span>
          </p>
          {stage?.guide ? <p className="mt-0.5 text-xs text-muted">{stage.guide}</p> : null}
        </div>
      ) : null}
      {body ??
        (waitingOn ? (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span>
              Waiting for <strong>{waitingOn.name}</strong> ({ROLE_LABEL[waitingOn.role]}).
            </span>
            <SwitchToButton personaId={waitingOn.id} label={`Switch to ${waitingOn.name}`} />
          </div>
        ) : (
          <p className="text-sm text-muted">{verdict && !verdict.ok ? verdict.reason : "Nothing to do here right now."}</p>
        ))}
    </section>
  );
}

function verdictText(v: ReturnType<typeof check>): string {
  return v.ok ? "" : v.reason;
}

function PlanCard({ r }: { r: RequestRow }) {
  const p = r.plan!;
  return (
    <article className="card space-y-3 text-sm" aria-label="Claude's plan">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-medium">
          Claude&apos;s plan <ChangeTip k="plan" />
        </h2>
        <span className="pill">size: {p.size}</span>
      </div>
      <p>{p.approach}</p>
      {p.impact?.reviewChecklist.length ? (
        <section>
          <h3 className="mb-1 font-medium">Tech lead checklist</h3>
          <ul className="list-disc pl-5">
            {p.impact.reviewChecklist.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </section>
      ) : null}
      {!p.impact ? <p className="text-muted">This plan was written before the technical impact section existed. Ask Claude for a new plan to see it.</p> : null}
      <section>
        <h3 className="mb-1 font-medium">Files</h3>
        <ul className="space-y-1">
          {p.changes.map((c) => (
            <li key={c.path}>
              <span className="font-mono text-xs">{c.path}</span> <span className="text-muted">- {c.change}</span>
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h3 className="mb-1 font-medium">Tests</h3>
        <ul className="list-disc pl-5">
          {p.tests.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      </section>
      {p.risks.length ? (
        <section>
          <h3 className="mb-1 font-medium">Risks</h3>
          <ul className="list-disc pl-5 text-warn">
            {p.risks.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </section>
      ) : null}
      {p.outOfScope.length ? <p className="text-muted">Won&apos;t touch: {p.outOfScope.join("; ")}</p> : null}
    </article>
  );
}

function StoryCard({ r, open }: { r: RequestRow; open: boolean }) {
  const s = r.story!;
  return (
    <Fold
      open={open}
      label="Story"
      testId="story-card"
      title={
        <>
          Story <ChangeTip k="story" />
        </>
      }
      hint={`${s.acceptanceCriteria.length} acceptance criteria · ${s.riskTier} risk · ${s.impactedModules.join(", ") || "no modules"}`}
    >
      <p className="text-base">{s.userStory}</p>
      <p className="text-muted">{s.background}</p>
      <section>
        <h3 className="mb-2 font-medium">Acceptance criteria</h3>
        <ol className="space-y-2">
          {s.acceptanceCriteria.map((c, i) => (
            <li key={c} className="flex gap-2">
              <span className="font-mono text-xs text-muted">AC{i + 1}</span>
              <span>{c}</span>
            </li>
          ))}
        </ol>
      </section>
      {s.outOfScope.length ? (
        <section>
          <h3 className="mb-1 font-medium">Out of scope</h3>
          <ul className="list-disc pl-5 text-muted">
            {s.outOfScope.map((o) => (
              <li key={o}>{o}</li>
            ))}
          </ul>
        </section>
      ) : null}
      <dl className="grid gap-2 sm:grid-cols-2">
        <div>
          <dt className="text-muted">Modules</dt>
          <dd>{s.impactedModules.join(", ") || "-"}</dd>
        </div>
        <div>
          <dt className="text-muted">Risk</dt>
          <dd>
            {s.riskTier}: {s.riskReason}
          </dd>
        </div>
        <div>
          <dt className="text-muted">Knowledge base references</dt>
          <dd className="font-mono text-xs">{s.kbReferences.join(", ") || "-"}</dd>
        </div>
        <div>
          <dt className="text-muted">KB updates needed</dt>
          <dd className="font-mono text-xs">{s.kbUpdatesNeeded.join(", ") || "-"}</dd>
        </div>
      </dl>
      {s.testNotes ? <p className="text-muted">Test notes: {s.testNotes}</p> : null}
    </Fold>
  );
}

/** RAG transparency: how each source was found (keyword, vector, fused, reranked) and whether the story cited it. */
function WhySources({ r }: { r: RequestRow }) {
  const t = r.retrieval!;
  const cited = new Set((r.story?.kbReferences ?? []).map((k) => k.split("#")[0]));
  const rank = (n?: number) => (n ? `#${n}` : "-");
  return (
    <Fold title="Why these sources?" label="Why these sources?" hint="How each section was found and whether the story cited it">
      <p className="text-xs text-muted">
        Hybrid retrieval: keyword (Postgres full-text){t.stages.vector ? " + vector (Voyage embeddings)" : ""}, fused by
        reciprocal rank{t.stages.rerank ? ", then reranked by a cross-encoder" : ""}. Only these sections went into the prompt.
      </p>
      <table className="w-full text-left text-xs">
        <caption className="sr-only">Retrieved sections and their ranks per stage</caption>
        <thead className="text-muted">
          <tr>
            <th scope="col" className="py-1 font-medium">Section</th>
            <th scope="col" className="py-1 font-medium">Kw</th>
            <th scope="col" className="py-1 font-medium">Vec</th>
            <th scope="col" className="py-1 font-medium">RRF</th>
            {t.stages.rerank ? <th scope="col" className="py-1 font-medium">Rerank</th> : null}
            <th scope="col" className="py-1 font-medium">Cited</th>
          </tr>
        </thead>
        <tbody>
          {t.hits.map((h) => (
            <tr key={h.id} className="border-t border-line">
              <td className="py-1 pr-2">
                {h.docTitle}
                {h.heading ? <span className="text-muted"> › {h.heading}</span> : null}
              </td>
              <td className="py-1 tabular-nums">{rank(h.keyword)}</td>
              <td className="py-1 tabular-nums">{rank(h.vector)}</td>
              <td className="py-1 tabular-nums">{rank(h.fused)}</td>
              {t.stages.rerank ? <td className="py-1 tabular-nums">{rank(h.rerank)}</td> : null}
              <td className="py-1">{cited.has(h.id.split("#")[0]) ? "✓" : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Fold>
  );
}

/** Generator → critic: the reviewer agent's verdict on the draft, for the product owner: each score with its reasons, and
 * every issue with where it is and the exact fix. */
function CritiqueCard({ r, canRecheck }: { r: RequestRow; canRecheck: boolean }) {
  const c = r.critique!;
  const issues = critiqueIssues(c);
  const legacy = !c.why || issues.some((i) => i.legacy);
  const tone = (v: number) => (v >= 4 ? "text-ok" : v === 3 ? "text-warn" : "text-danger");
  return (
    <section className="card space-y-4 text-sm" aria-labelledby="critique" data-testid="critique">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id="critique" className="font-medium">
            Reviewer agent <span className="text-xs font-normal text-muted">({c.model}, a second model checking the draft)</span>{" "}
            <ChangeTip k="critic" />
          </h2>
          <p className={`mt-0.5 text-xs ${c.verdict === "ready" ? "text-ok" : "text-warn"}`}>{verdictReason(c)}</p>
        </div>
        <span className="inline-flex items-center gap-1">
          <span className={`pill ${c.verdict === "ready" ? "border-ok/40 text-ok" : "border-warn/40 text-warn"}`}>
            {c.verdict === "ready" ? "Ready for approval" : "Needs work"}
          </span>
          <InfoTip help={HELP.reviewerScale} why={verdictReason(c)} align="right" />
        </span>
      </div>

      <dl className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {CRITIQUE_AREAS.map((a, idx) => {
          const v = c.scores[a];
          const n = issues.filter((i) => i.area === a).length;
          return (
            <div key={a} className={`flex flex-col gap-1 rounded-lg border p-3 ${v >= 4 ? "border-line" : v === 3 ? "border-warn/40" : "border-danger/40"}`}>
              <dt className="flex items-baseline justify-between gap-2">
                <span className="inline-flex items-center gap-1 text-xs font-medium text-muted">
                  {CRITIQUE_RUBRIC[a].label}
                  <InfoTip help={reviewerHelp(a)} why={c.why?.[a]} align={idx >= 2 ? "right" : "left"} />
                </span>
                <span className={`text-lg font-semibold tabular-nums ${tone(v)}`}>{v}/5</span>
              </dt>
              <dd className="space-y-1.5">
                <p className="text-[11px] leading-snug text-muted">
                  <span className="font-medium">Measures:</span> {CRITIQUE_RUBRIC[a].measures}.
                </p>
                {c.why ? <p className="text-xs leading-snug">{c.why[a]}</p> : null}
                {n ? (
                  <a href={`#fix-${a}`} className="inline-block text-xs font-medium text-brand hover:underline">
                    {n} fix{n === 1 ? "" : "es"} ↓
                  </a>
                ) : (
                  <p className="text-xs text-ok">Nothing to fix</p>
                )}
              </dd>
            </div>
          );
        })}
      </dl>

      {issues.length ? (
        <div className="space-y-3">
          <h3 className="font-medium">
            What to fix <span className="font-normal text-muted">({issues.length}, most important first)</span>
          </h3>
          {CRITIQUE_AREAS.filter((a) => issues.some((i) => i.area === a)).map((a) => (
            <div key={a} id={`fix-${a}`} className="scroll-mt-24 space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted">
                {CRITIQUE_RUBRIC[a].label} <span className={tone(c.scores[a])}>{c.scores[a]}/5</span>
              </p>
              <ol className="space-y-2">
                {issues
                  .filter((i) => i.area === a)
                  .map((i) => (
                    <li key={i.problem} className="rounded-lg border border-line p-3">
                      <p className="flex flex-wrap items-center gap-1.5">
                        {i.where ? <span className="pill border-line px-1.5 py-0 text-[11px] text-muted">{i.where}</span> : null}
                        {i.blocking ? <span className="pill border-danger/40 px-1.5 py-0 text-[11px] text-danger">Blocking</span> : null}
                      </p>
                      <p className={i.where || i.blocking ? "mt-1.5" : ""}>{i.problem}</p>
                      {i.fix ? (
                        <p className="mt-2 rounded-md bg-ok/[0.07] px-2.5 py-1.5 text-[13px]">
                          <span className="font-medium text-ok">Fix: </span>
                          {i.fix}
                        </p>
                      ) : null}
                    </li>
                  ))}
              </ol>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-muted">No issues found.</p>
      )}

      {legacy ? (
        <div className="space-y-2 rounded-lg border border-dashed border-line p-3 text-xs text-muted">
          <p>
            This review is from before the reviewer explained its scores, so issues are grouped by a best guess and carry no fix. Re-check
            to get the reasons behind each score and an exact fix for every issue. The story itself doesn&apos;t change.
          </p>
          {canRecheck ? (
            <DecisionForm id={r.id} live={{ op: "recheck-story", title: "The reviewer agent is re-checking the story" }} label="Re-check with the reviewer agent" pendingLabel="Checking…" />
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

/** The mockup agent's preview: sanitised HTML in a fully sandboxed frame (no scripts, forms, network or same-origin). */
function MockupFrame({ r }: { r: RequestRow }) {
  const m = r.mockup!;
  return (
    <figure className="space-y-2" data-testid="mockup">
      <MockupViewer html={m.html} title={m.screenTitle} />
      <figcaption className="space-y-1 text-xs text-muted">
        <ul className="list-disc pl-5 text-foreground">
          {m.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
        <p>
          Illustrative preview, not the final design: highlighted parts are new. Made by the mockup agent from{" "}
          {m.sourceFiles.length ? m.sourceFiles.map((f) => <code key={f}>{f} </code>) : "the story alone"} · revision {m.revision} ·{" "}
          {m.model} · ${m.costUsd.toFixed(3)}
        </p>
      </figcaption>
    </figure>
  );
}
