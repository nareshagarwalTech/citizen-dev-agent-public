import { ChangeTip } from "@/components/change-tip";
import { Fold } from "@/components/fold";
import { CircleAlert, CircleCheck, CircleHelp, CircleX, ExternalLink, Sparkles, TriangleAlert } from "lucide-react";
import { InfoTip } from "@/components/info-tip";
import { when } from "@/components/status";
import { HELP, kpiHelp, scoreHelp, type MetricHelp } from "@/lib/metric-help";
import type { RequestEventRow, RequestRow } from "@/db/schema";
import { getDb } from "@/db/client";
import { PERSONAS, ROLE_LABEL, ownerOf } from "@/lib/personas";
import { toneCounts, type ScoreItem, type Tone } from "@/lib/scorecards";
import { duration, type StageKpi } from "@/lib/stage-metrics";
import { STAGE_TARGET_HOURS } from "@/lib/stage-metrics";
import { stagesFor, type Stage } from "@/lib/workflow";
import { actorText } from "@/server/request-events";
import { adviceIsCurrent, adviceStage, writeAdvice } from "@/server/stage-advice-agent";
import type { StageAdvice } from "@/server/stage-advice-schema";
import type { StageEvidence } from "@/server/stage-evidence";
import { DecisionForm } from "./forms";
import { SendFixesButton } from "./preview-panel";
import { can } from "@/lib/workflow";
import { currentPersona } from "@/server/inbox";
import { subject } from "@/server/requests";

const TONE_TEXT: Record<Tone, string> = { ok: "text-ok", warn: "text-warn", bad: "text-danger", unknown: "text-muted" };
const TONE_BORDER: Record<Tone, string> = { ok: "border-ok/30", warn: "border-warn/50", bad: "border-danger/60", unknown: "border-line" };
const TONE_ICON: Record<Tone, typeof CircleCheck> = { ok: CircleCheck, warn: TriangleAlert, bad: CircleX, unknown: CircleHelp };
const TONE_WORD: Record<Tone, string> = { ok: "OK", warn: "Check", bad: "Decide", unknown: "No data" };
const TONE_MEANS: Record<Tone, string> = {
  bad: "a deliberate yes or no from you, written in your note",
  warn: "a closer look before you submit",
  ok: "nothing to do",
  unknown: "the console couldn't assess it: check it yourself",
};

/**
 * What the owner does about each parameter that isn't OK, naming the button on this page. Keyed by stage and item; the
 * tone picks the wording (bad = decide on purpose, warn = look closer).
 */
const WHAT_TO_DO: Record<string, Partial<Record<Tone, string>>> = {
  "tech_review:code": {
    warn: "Check the listed areas match the story. If it touches more than it should, send it back to the product owner to cut scope.",
    bad: "A large change: ask Claude for a new plan that does less, or send it back to the product owner to split the story.",
  },
  "tech_review:security": { bad: "Ask someone to sign off first, or approve with a note on what you checked in the auth change." },
  "tech_review:personal_data": { bad: "Ask the data owner to sign off first (Ask someone to sign off), then approve with their answer in your note." },
  "tech_review:data": { warn: "Check the migration is additive and the rollback works. Say so in your approval note." },
  "tech_review:infra": { warn: "Check the infrastructure change with whoever runs hosting before approving." },
  "tech_review:api": { warn: "Check who calls this API. If outside callers break, send it back or ask Claude for a new plan." },
  "tech_review:performance": { warn: "Check the volumes it assumes. If unbounded, ask Claude for a new plan with a limit." },
  "tech_review:dependencies": { warn: "Check each new package is maintained and licensed for use. Approve with a note, or ask for a plan without it." },
  "tech_review:complexity": {
    warn: "Read the plan's approach closely before approving.",
    bad: "Ask Claude for a simpler plan, or send it back to the product owner to split the story.",
  },
  "tech_review:rollback": {
    warn: "Make sure the rollback steps are in the plan. Approve with a note.",
    bad: "Hard to undo: ask someone to sign off first, or ask Claude for a plan that can be switched off.",
  },
  "tech_review:tests": { warn: "Ask Claude for a new plan with a test for every acceptance criterion." },
  "code_review:github": { unknown: "Open the pull request in GitHub and check CI, size and files there." },
  "code_review:ci": {
    warn: "Wait for CI to finish before passing it.",
    bad: "Don't pass it while CI fails: read why below, then ask Claude to fix it, or re-run the checks if it was flaky.",
  },
  "code_review:tests": { warn: "Check every acceptance criterion has a test. If one is missing, ask Claude to change it." },
  "code_review:size": {
    warn: "Review it file by file.",
    bad: "Review it in parts, starting with the sensitive files. If it's more than the story needs, ask Claude to change it.",
  },
  "code_review:scope": {
    warn: "Check the files outside the plan are needed. If not, ask Claude to change it.",
    bad: "It changed files the plan didn't list: ask Claude to change it back, or pass it with a note on why it's fine.",
    unknown: "No plan to compare with: check the files match the story yourself.",
  },
  "code_review:sensitive": { warn: "Read these files line by line. Pass it with a note on what you checked, or ask Claude to change it." },
  "code_review:guardrails": {
    bad: "A guardrail failed: ask Claude to change it. Don't pass it to QA.",
    unknown: "No gate results recorded: check CI ran the same checks.",
  },
  "code_review:preview": {
    warn: "Passing is fine; QA needs the preview, which Vercel builds for the pull request.",
    bad: "Open the Vercel log. If the code broke the build, send it back to Claude quoting the error; if the environment did (database, settings), tell the platform owner. QA can't test until it builds.",
  },
  "code_review:effort": { warn: "Claude needed several runs: read the run log for what went wrong before passing." },
  "code_review:bugs": { warn: "Check each bug's fix is in this pull request." },
};

function whatToDo(stage: string, key: string, tone: Tone): string | undefined {
  if (tone === "ok") return undefined;
  const own = WHAT_TO_DO[`${stage}:${key}`]?.[tone];
  if (own || tone !== "unknown") return own;
  // In tech review, "no data" means the plan predates that check.
  return stage === "tech_review" ? "This plan predates the check: ask Claude for a new plan to get it." : TONE_MEANS.unknown;
}

/** The stage's numbers: this request's clock against the target, and how the stage usually goes. */
export function StageKpiStrip({ kpi, hoursInStage, state, stage }: { kpi?: StageKpi; hoursInStage: number; state: "current" | "done" | "upcoming"; stage: string }) {
  const target = kpi?.targetHours ?? null;
  const late = state === "current" && target !== null && hoursInStage > target;
  const tiles: Array<{ label: string; value: string; hint: string; tone?: string; help: MetricHelp }> = [];
  if (state !== "upcoming") {
    tiles.push({
      label: state === "current" ? "This request, in this stage" : "This request took",
      value: duration(hoursInStage),
      hint: target ? `Target ${duration(target)}${late ? ": over target" : ""}` : "No target for this stage",
      tone: late ? "text-danger" : undefined,
      help: kpiHelp("timeHere", stage),
    });
  }
  if (kpi) {
    tiles.push(
      { label: "Waiting here now", value: String(kpi.waiting), hint: kpi.overTarget ? `${kpi.overTarget} over target` : kpi.oldestHours === null ? "None" : `Oldest ${duration(kpi.oldestHours)}`, tone: kpi.overTarget ? "text-danger" : undefined, help: kpiHelp("waiting", stage) },
      { label: "Usually takes", value: kpi.medianHours === null ? "—" : duration(kpi.medianHours), hint: "Median, last 30 days", help: kpiHelp("usually", stage) },
    );
    if (kpi.passLabel) {
      const rate = kpi.passRate === null ? null : Math.round(kpi.passRate * 100);
      tiles.push({ label: kpi.passLabel, value: rate === null ? "—" : `${rate}%`, hint: kpi.passSample ? `Of ${kpi.passSample}, last 30 days` : "No finished requests yet", tone: rate !== null && rate < 60 ? "text-warn" : undefined, help: kpiHelp("passRate", stage) });
    }
  }
  if (!tiles.length) return null;
  const mine = state !== "upcoming" ? tiles.slice(0, 1) : [];
  const all = tiles.slice(mine.length);
  const tile = (t: (typeof tiles)[number]) => (
    <div key={t.label} className="rounded-md border border-line bg-background p-2">
      <dt className="flex items-center gap-1 text-xs text-muted">
        {t.label}
        <InfoTip help={t.help} align={t.help.title === HELP.passRate.title || t.label === "Usually takes" ? "right" : "left"} />
      </dt>
      <dd className={`text-xl font-semibold tabular-nums ${t.tone ?? ""}`}>{t.value}</dd>
      <dd className="text-[11px] text-muted">{t.hint}</dd>
    </div>
  );
  const gist = [
    mine.length ? `${state === "current" ? "Here" : "Took"} ${mine[0].value}${target ? ` (target ${duration(target)})` : ""}` : null,
    kpi ? `usually ${kpi.medianHours === null ? "—" : duration(kpi.medianHours)}` : null,
    kpi ? `${kpi.waiting} waiting` : null,
  ].filter(Boolean).join(" · ");
  return (
    <Fold title="Timing" hint={gist} tone={late ? "bad" : "plain"} open={late} label="Timing">
    <div className="grid gap-2 sm:grid-cols-4" data-testid="stage-panel-kpis">
      {mine.length ? (
        <div className="space-y-1">
          <p className="text-[11px] font-medium uppercase tracking-wide text-muted">This request</p>
          <dl>{mine.map(tile)}</dl>
        </div>
      ) : null}
      {all.length ? (
        <div className={`space-y-1 ${mine.length ? "sm:col-span-3" : "sm:col-span-4"}`}>
          <p className="text-[11px] font-medium uppercase tracking-wide text-muted">This stage, across all requests</p>
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">{all.map(tile)}</dl>
        </div>
      ) : null}
    </div>
    </Fold>
  );
}

/**
 * Code review's to-do list, at the top of the stage: every scorecard line that needs a person, worst first, with what
 * to do and where to look, then the diff, then the decision. Built from the same scorecard, so the two never disagree.
 */
export function ReviewChecklist({ items, prUrl, owner }: { items: ScoreItem[]; prUrl: string | null; owner: string | null }) {
  const order: Record<Tone, number> = { bad: 0, warn: 1, unknown: 2, ok: 3 };
  const todo = items.filter((i) => i.tone !== "ok").sort((a, b) => order[a.tone] - order[b.tone]);
  const size = items.find((i) => i.key === "size");
  return (
    <Fold
      open
      tone="brand"
      testId="review-checklist"
      label="What to do now"
      title={
        <>
          What to do now{owner ? <span className="font-normal text-muted">· {owner}</span> : null}
        </>
      }
      hint={todo.length ? `${todo.length} ${todo.length === 1 ? "thing" : "things"} to check, then read the change and decide` : "Nothing flagged: read the change and decide"}
    >
      <ol className="space-y-2">
        {todo.map((i, n) => {
          const Icon = TONE_ICON[i.tone];
          return (
            <li key={i.key} className="flex gap-2" data-tone={i.tone}>
              <span className="w-5 shrink-0 text-right font-semibold tabular-nums text-muted">{n + 1}.</span>
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-1.5">
                  <Icon size={14} className={TONE_TEXT[i.tone]} aria-hidden="true" />
                  <span className="font-medium">{i.label}:</span> <span>{i.value}</span>
                  {i.link ? (
                    <a href={i.link} className="inline-flex items-center gap-0.5 text-brand hover:underline">
                      open <ExternalLink size={11} aria-hidden="true" />
                    </a>
                  ) : null}
                </p>
                {whatToDo("code_review", i.key, i.tone) ? <p className="text-muted">{whatToDo("code_review", i.key, i.tone)}</p> : null}
                {i.items?.length && i.tone !== "unknown" ? (
                  <p className="truncate font-mono text-xs text-muted" title={i.items.join(", ")}>
                    {i.items.slice(0, 4).join(", ")}
                    {i.items.length > 4 ? ` and ${i.items.length - 4} more` : ""}
                  </p>
                ) : null}
              </div>
            </li>
          );
        })}
        <li className="flex gap-2">
          <span className="w-5 shrink-0 text-right font-semibold tabular-nums text-muted">{todo.length + 1}.</span>
          <p>
            {todo.length ? "Read the change" : "Nothing is flagged. Read the change"}
            {size ? <span className="text-muted"> ({size.value})</span> : null}
            {prUrl ? (
              <>
                {" "}
                <a href="#diff" className="text-brand hover:underline">
                  below
                </a>{" "}
                (or{" "}
                <a href={`${prUrl}/files`} className="inline-flex items-center gap-0.5 text-brand hover:underline">
                  on GitHub <ExternalLink size={11} aria-hidden="true" />
                </a>
                )
              </>
            ) : null}
            .
          </p>
        </li>
        <li className="flex gap-2">
          <span className="w-5 shrink-0 text-right font-semibold tabular-nums text-muted">{todo.length + 2}.</span>
          <p>
            <a href="#decide" className="font-medium text-brand hover:underline">
              Decide
            </a>
            : pass it to QA, or send it back to Claude saying what to change. A pass with something still flagged needs a note on
            why it&apos;s fine.
          </p>
        </li>
      </ol>
    </Fold>
  );
}

/** A scorecard: one tile per parameter, coloured by how much it should worry the owner. */
export function Scorecard({ title, intro, items, stage }: { title: string; intro: string; items: ScoreItem[]; stage: string }) {
  if (!items.length) return null;
  const c = toneCounts(items);
  // Worst first: what needs a decision, then what to check, so the to-do is at the top.
  const order: Record<Tone, number> = { bad: 0, warn: 1, unknown: 2, ok: 3 };
  const sorted = [...items].sort((a, b) => order[a.tone] - order[b.tone]);
  return (
    <Fold
      // Open when something needs a person; all green stays closed, with the counts in the bar.
      open={!!(c.bad || c.warn)}
      tone={c.bad ? "bad" : c.warn ? "warn" : "plain"}
      testId="scorecard"
      label={title}
      title={
        <>
          {title} <ChangeTip k={stage === "tech_review" ? "tech_scorecard" : "code_scorecard"} />
        </>
      }
      hint={intro}
      aside={
        <span className="text-muted">
          {c.bad ? <span className="font-semibold text-danger">{c.bad} to decide · </span> : null}
          {c.warn ? <span className="font-semibold text-warn">{c.warn} to check · </span> : null}
          <span className={c.bad || c.warn ? "" : "font-semibold text-ok"}>{c.ok} OK</span>
          {c.unknown ? ` · ${c.unknown} no data` : ""}
        </span>
      }
    >
      <dl className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted" aria-label="What the tags mean">
        {(["bad", "warn", "unknown"] as const).map((t) => (
          <div key={t} className="flex gap-1">
            <dt className={`font-semibold uppercase ${TONE_TEXT[t]}`}>{TONE_WORD[t]}</dt>
            <dd>= {TONE_MEANS[t]}</dd>
          </div>
        ))}
      </dl>
      <ul className="grid gap-2 sm:grid-cols-2">
        {sorted.map((i) => {
          const Icon = TONE_ICON[i.tone];
          const todo = whatToDo(stage, i.key, i.tone);
          return (
            <li key={i.key} className={`rounded-md border bg-surface p-2.5 text-sm ${TONE_BORDER[i.tone]}`} data-tone={i.tone}>
              <div className="flex items-start justify-between gap-2">
                <span className="flex items-center gap-1.5 font-medium">
                  <Icon size={14} className={TONE_TEXT[i.tone]} aria-hidden="true" />
                  {i.label}
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className={`text-[11px] font-semibold uppercase tracking-wide ${TONE_TEXT[i.tone]}`}>{TONE_WORD[i.tone]}</span>
                  {(() => {
                    const h = scoreHelp(stage, i.key, i.label);
                    return h ? <InfoTip help={h} align="right" why={i.detail} /> : null;
                  })()}
                </span>
              </div>
              <p className="mt-0.5 tabular-nums">
                {i.value}
                {i.link ? (
                  <a href={i.link} className="ml-1 inline-flex items-center gap-0.5 text-brand hover:underline">
                    open <ExternalLink size={11} aria-hidden="true" />
                  </a>
                ) : null}
              </p>
              {i.detail ? <p className="mt-0.5 text-xs text-muted">{i.detail}</p> : null}
              {todo ? (
                <p className={`mt-1.5 rounded px-2 py-1 text-xs ${i.tone === "bad" ? "bg-danger/[0.06]" : i.tone === "warn" ? "bg-warn/[0.07]" : "bg-foreground/[0.04]"}`}>
                  <span className="font-semibold">What to do: </span>
                  {todo}
                </p>
              ) : null}
              {i.items?.length ? (
                <ul className="mt-1 space-y-0.5 text-xs text-muted">
                  {i.items.slice(0, 6).map((x) => (
                    <li key={x} className="truncate font-mono" title={x}>
                      {x}
                    </li>
                  ))}
                  {i.items.length > 6 ? <li>and {i.items.length - 6} more</li> : null}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ul>
    </Fold>
  );
}

const VERDICT: Record<StageAdvice["verdict"], { label: string; cls: string }> = {
  proceed: { label: "Recommend: submit to the next stage", cls: "border-ok/50 bg-ok/5 text-ok" },
  send_back: { label: "Recommend: send it back", cls: "border-warn/60 bg-warn/5 text-warn" },
  needs_person: { label: "Recommend: get another person to decide", cls: "border-danger/60 bg-danger/5 text-danger" },
};
/** "Send it back" means something different at each stage: say where it goes. */
const SEND_BACK_LABEL: Record<string, string> = {
  preview: "Recommend: ask Claude to change it",
  story_review: "Recommend: send it back to the requester",
  tech_review: "Recommend: ask for a new plan or send it back",
  code_review: "Recommend: send it back to Claude",
  qa: "Recommend: report a bug for Claude to fix",
  uat: "Recommend: report a bug for Claude to fix",
};
const CRITERION: Record<string, string> = { covered: "text-ok", partly: "text-warn", missing: "text-danger", unclear: "text-muted" };

/**
 * Where "send it back" goes at story review. A request from a customer (help chat, feedback) has no requester in the
 * console: the product owner answers for them, so the real fix is Claude's redraft with the reviewer's fixes.
 */
function storyReviewRoute(customer: boolean): { label: string; how: string } {
  return customer
    ? {
        label: "Recommend: fix the story before approving",
        how: "This request came from a customer, so there is no requester to send it to: you answer for them. Use “Redraft with the reviewer's fixes” below, or send it back with a question and answer it yourself.",
      }
    : {
        label: "Recommend: fix the story before approving",
        how: "Use “Redraft with the reviewer's fixes” below for what Claude can fix itself, or send it back with a question for the requester on what only they know.",
      };
}

function AdviceView({ a, id, canSendFixes, rewritten, customer }: { a: StageAdvice; id: string; canSendFixes: boolean; rewritten?: boolean; customer: boolean }) {
  const route = a.verdict === "send_back" && a.stage === "story_review" ? storyReviewRoute(customer) : null;
  const v =
    a.verdict === "send_back" ? { ...VERDICT.send_back, label: route?.label ?? SEND_BACK_LABEL[a.stage] ?? VERDICT.send_back.label } : VERDICT[a.verdict];
  return (
    <Fold
      open
      tone="brand"
      testId="stage-advice"
      label="Claude's advice"
      title={
        <>
          <Sparkles size={15} className="text-brand" aria-hidden="true" /> Claude&apos;s advice <ChangeTip k="advice" />
          <span className={`pill ${v.cls}`}>{v.label}</span>
          <InfoTip help={HELP.advice} align="right" />
        </>
      }
      hint={a.headline}
    >
      {route ? <p className="rounded-md bg-surface px-2.5 py-1.5 text-xs">{route.how}</p> : null}
      <ul className="space-y-1">
        {a.reasons.map((r) => (
          <li key={r.point} className="flex gap-1.5">
            {r.basis === "positive" ? (
              <CircleCheck size={14} className="mt-0.5 shrink-0 text-ok" aria-label="Supports" />
            ) : r.basis === "blocker" ? (
              <CircleX size={14} className="mt-0.5 shrink-0 text-danger" aria-label="Blocker" />
            ) : (
              <CircleAlert size={14} className="mt-0.5 shrink-0 text-warn" aria-label="Concern" />
            )}
            <span>{r.point}</span>
          </li>
        ))}
      </ul>
      {a.criteriaCheck.length ? (
        <div>
          <p className="mb-1 text-xs font-medium text-muted">Independent check of the diff against each acceptance criterion</p>
          <ul className="space-y-1 text-xs">
            {a.criteriaCheck.map((c) => (
              <li key={c.criterion} className="flex gap-2">
                <span className={`w-16 shrink-0 font-semibold uppercase ${CRITERION[c.status]}`}>{c.status}</span>
                <span>
                  {c.criterion} <span className="text-muted">— {c.evidence}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {a.checkBeforeSubmit.length ? (
        <div>
          <p className="mb-1 text-xs font-medium text-muted">{canSendFixes ? "Before you accept" : "Before you submit"}</p>
          <ul className="list-disc space-y-0.5 pl-5">
            {a.checkBeforeSubmit.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          {canSendFixes ? <SendFixesButton fixes={a.checkBeforeSubmit} /> : null}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-brand/20 pt-2 text-xs text-muted">
        <span className="space-y-0.5">
          <span className="block">
            {a.read?.length ? <>Read {a.read.join(", ")}. </> : null}
            Rewrites itself when any of these change; Refresh asks again now.
          </span>
          <span className="block">
            Advice only: a person decides. {a.model} · ${a.costUsd.toFixed(3)} · written {when(new Date(a.at))}
            {rewritten ? " · updated because the evidence changed" : ""}
          </span>
        </span>
        <DecisionForm id={id} live={{ op: "refresh-advice", title: "Claude is reviewing this stage" }} label="Refresh advice" pendingLabel="Asking Claude…" />
      </div>
    </Fold>
  );
}

/**
 * Claude's advice for the current stage. Written once when someone first opens the stage (then saved), so page views
 * don't cost model calls; "Refresh advice" rewrites it. Streams in, so the rest of the page never waits for it.
 */
export async function StageAdviceBlock({ r, evidence }: { r: RequestRow; evidence: StageEvidence }) {
  const stage = adviceStage(r);
  if (!stage) return null;
  // Saved advice is reused while the evidence it read is unchanged; a redraft, re-check, new commit or CI result rewrites it.
  const saved = r.advice ?? null;
  let advice = adviceIsCurrent(saved, r, stage, evidence) ? saved : null;
  const rewritten = !advice && !!saved && saved.stage === stage;
  if (!advice) {
    try {
      advice = await writeAdvice(await getDb(), r, evidence);
    } catch (error) {
      console.error(JSON.stringify({ level: "error", message: `stage advice failed: ${String(error)}` }));
    }
  }
  if (!advice) {
    return (
      <p className="rounded-md border border-line p-3 text-sm text-muted" data-testid="stage-advice-missing">
        Claude&apos;s advice isn&apos;t available right now. The scorecard and the actions below still work.
      </p>
    );
  }
  // At Preview, the owner can hand the advice's fixes straight to Claude ("Change something", pre-filled).
  const persona = await currentPersona();
  const canSendFixes = stage === "preview" && !!persona && can(persona, "revise_preview", subject(r)) && advice.checkBeforeSubmit.length > 0;
  const customer = !PERSONAS.some((p) => p.name === r.requester);
  return <AdviceView a={advice} id={r.id} canSendFixes={canSendFixes} rewritten={rewritten} customer={customer} />;
}

/** Whether any event entered or left the stage: a stage passed over (e.g. a pull request merged early) has none. */
export function stageRan(events: RequestEventRow[], stage: Stage): boolean {
  return events.some((e) => [e.fromStatus, e.toStatus].some((x) => !!x && (stage.statuses as string[]).includes(x)));
}

/** For a finished stage: who decided, what, when and with which note. */
export function DecisionRecord({ events, stage }: { events: RequestEventRow[]; stage: Stage }) {
  const inStage = (s: string | null) => !!s && (stage.statuses as string[]).includes(s);
  const exits = events.filter((e) => inStage(e.fromStatus) && !inStage(e.toStatus));
  if (!exits.length) {
    const ran = events.some((e) => inStage(e.fromStatus) || inStage(e.toStatus));
    const early = events.find((e) => e.action === "merged" && e.note);
    return (
      <p className="text-sm text-muted" data-testid="decision-record">
        {ran
          ? "No decision recorded for this stage."
          : `Skipped: this stage never ran for this request${early ? ` (${early.note!.replace(/\.$/, "")})` : ""}, so nobody signed it off.`}
      </p>
    );
  }
  return (
    <ol className="space-y-2 text-sm" data-testid="decision-record">
      {exits.map((e) => (
        <li key={e.id} className="border-l-2 border-ok/50 pl-2">
          <span className="font-medium">{actorText({ name: e.actor, role: e.role })}</span> {e.action.replace(/_/g, " ")}
          <span className="text-muted"> · {when(e.at)}</span>
          {e.note ? <span className="block whitespace-pre-line text-xs text-muted">“{e.note}”</span> : null}
        </li>
      ))}
    </ol>
  );
}

/** Where submitting sends it: the next stage, its owner and how long they have. */
export function NextHop({ r, stage }: { r: RequestRow; stage: Stage }) {
  if (r.status === "build_questions") {
    return (
      <p className="text-xs text-muted" data-testid="next-hop">
        Answering sends it straight to <strong className="text-foreground">Claude builds</strong> with your answers, then it comes to code review.
      </p>
    );
  }
  // A stopped build goes back to Claude, wherever it stopped.
  if ((r.status === "escalated" || r.status === "failed") && r.storyKey) {
    return (
      <p className="text-xs text-muted" data-testid="next-hop">
        Retrying sends it to <strong className="text-foreground">Claude builds</strong>: Claude starts work straight away, then it comes to code review.
      </p>
    );
  }
  const stages = stagesFor(r.story?.riskTier);
  const next = stages[stages.findIndex((s) => s.id === stage.id) + 1];
  if (!next) return null;
  const owner = next.owner === "agent" ? null : next.owner ? ownerOf(next.owner, r.requester) : null;
  const target = STAGE_TARGET_HOURS[next.id];
  return (
    <p className="text-xs text-muted" data-testid="next-hop">
      Submitting sends it to <strong className="text-foreground">{next.label}</strong>
      {next.owner === "agent" ? ": Claude starts work straight away" : owner ? ` — ${owner.name} (${ROLE_LABEL[owner.role]})` : ""}
      {target ? `, target ${duration(target)}` : ""}.
    </p>
  );
}
