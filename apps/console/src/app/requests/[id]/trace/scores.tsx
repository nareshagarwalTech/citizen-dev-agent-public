import Link from "next/link";
import { getDb } from "@/db/client";
import type { RequestRow } from "@/db/schema";
import { Fold } from "@/components/fold";
import { HELP, SCORE_HOW, kpiHelp } from "@/lib/metric-help";
import { READY_SCORE, verdictWorking } from "@/lib/score-working";
import type { ScoreItem, Tone } from "@/lib/scorecards";
import { duration } from "@/lib/stage-metrics";
import { stageOf } from "@/lib/workflow";
import { stageEvidence, type StageEvidence } from "@/server/stage-evidence";

/** Each score this request has, from the request itself to its pull request, with what went in and the rule applied. */
export async function Scores({ r }: { r: RequestRow }) {
  const db = await getDb();
  const stage = stageOf(r.status);
  const [tech, code, now] = await Promise.all([
    r.plan ? stageEvidence(db, r, "tech_review") : null,
    r.prUrl ? stageEvidence(db, r, "code_review") : null,
    stage && stage.id !== "code_review" && stage.id !== "tech_review" ? stageEvidence(db, r, stage.id) : null,
  ]);
  const current = stage?.id === "code_review" ? (code ?? now) : stage?.id === "tech_review" ? (tech ?? now) : now;
  return (
    <div className="space-y-3">
      <RequestScore r={r} />
      <StoryScore r={r} />
      <Checks
        title="Plan: tech review checks"
        stage="tech_review"
        items={tech?.scorecard}
        empty="No plan was written. Low-risk stories skip tech review."
        by="The plan agent states what the change touches. Fixed rules in code turn each answer into OK, Check or Decide."
      />
      <Checks
        title="Pull request: code review checks"
        stage="code_review"
        items={code?.scorecard}
        empty="There is no pull request yet."
        by="Fixed rules in code, read from GitHub and the build just now."
      />
      {current && stage ? <StageNumbers e={current} stageId={stage.id} label={stage.label} /> : null}
      <p className="text-sm text-muted">
        Search scores and costs are worked out inside each step above. System-wide scores are on{" "}
        <Link href="/evals" className="text-brand hover:underline">
          Evals
        </Link>
        .
      </p>
    </div>
  );
}

function RequestScore({ r }: { r: RequestRow }) {
  const a = r.assessment;
  const rows = a
    ? ([
        ["Size", a.complexity.replace(/_/g, " "), a.complexityReason],
        ["Clarity", a.clarity.replace(/_/g, " "), a.clarityReason],
        ["Verdict", a.verdict, HELP.verdict.what],
        ...(r.story ? [["Risk tier", r.story.riskTier, r.story.riskReason] as const] : []),
      ] as const)
    : [];
  return (
    <Fold title="Request: size, clarity and risk" hint={a ? `${a.complexity.replace(/_/g, " ")}, ${a.clarity.replace(/_/g, " ")}` : "Not assessed yet"}>
      <p>The story agent judges these when it reads the request. They are a model&apos;s opinion with a reason, not a formula.</p>
      {rows.length ? (
        <dl className="space-y-2">
          {rows.map(([k, v, why]) => (
            <div key={k}>
              <dt className="font-medium">
                {k}: {v}
              </dt>
              <dd className="text-muted">{why}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </Fold>
  );
}

function StoryScore({ r }: { r: RequestRow }) {
  if (!r.critique) {
    return (
      <Fold title="Story: reviewer scores" hint="Not reviewed">
        <p className="text-muted">The reviewer agent hasn&apos;t scored a story for this request.</p>
      </Fold>
    );
  }
  const w = verdictWorking(r.critique);
  return (
    <Fold open title="Story: reviewer scores" hint="From the latest review. Earlier reviews are in the steps above.">
      <p>A second model gives each score from 1 to 5 and says why. Code then applies the rule at the bottom.</p>
      <ul className="space-y-3">
        {w.areas.map((a) => (
          <li key={a.area}>
            <p className="font-medium">
              {a.label}: {a.score}/5 <span className={a.passes ? "text-ok" : "text-danger"}>{a.passes ? "passes" : "too low"}</span>
            </p>
            <p className="text-xs text-muted">Measures: {a.measures}.</p>
            {a.why ? <p>{a.why}</p> : null}
            {a.issues.length ? (
              <ul className="list-disc pl-5 text-muted">
                {a.issues.map((i) => (
                  <li key={i}>{i}</li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ul>
      <p className="rounded-lg border border-line bg-background p-3">
        <span className="font-medium">Rule: </span>every score is {READY_SCORE} or more, and no issue is blocking. Here {w.areas.filter((a) => a.passes).length} of {w.areas.length} scores pass and{" "}
        {w.blocking} {w.blocking === 1 ? "issue is" : "issues are"} blocking, so the story is <strong>{w.verdict === "ready" ? "ready" : "marked needs work"}</strong>.
      </p>
    </Fold>
  );
}

const TONE: Record<Tone, { label: string; cls: string }> = {
  ok: { label: "OK", cls: "text-ok border-ok/40" },
  warn: { label: "Check", cls: "text-warn border-warn/40" },
  bad: { label: "Decide", cls: "text-danger border-danger/40" },
  unknown: { label: "No data", cls: "text-muted" },
};

function Checks({ title, stage, items, empty, by }: { title: string; stage: string; items: ScoreItem[] | undefined; empty: string; by: string }) {
  const summary = items?.length ? (Object.keys(TONE) as Tone[]).map((t) => [items.filter((i) => i.tone === t).length, TONE[t].label] as const).filter(([n]) => n).map(([n, l]) => `${n} ${l}`).join(", ") : "None yet";
  return (
    <Fold title={title} hint={summary}>
      {items?.length ? (
        <>
          <p>{by}</p>
          <ul className="space-y-3">
            {items.map((i) => (
              <li key={i.key}>
                <p className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{i.label}</span>
                  <span className={`pill ${TONE[i.tone].cls}`}>{TONE[i.tone].label}</span>
                </p>
                <p className="break-words">Found: {i.value}</p>
                {SCORE_HOW[`${stage}:${i.key}`] ? <p className="text-xs text-muted">Rule: {SCORE_HOW[`${stage}:${i.key}`]}</p> : null}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="text-muted">{empty}</p>
      )}
    </Fold>
  );
}

function StageNumbers({ e, stageId, label }: { e: StageEvidence; stageId: string; label: string }) {
  const k = e.kpi;
  const rows: Array<[string, string, string]> = [
    ["This request, in this stage", duration(e.hoursInStage), kpiHelp("timeHere", stageId).how],
    ["Usually takes", !k || k.medianHours === null ? "No finished stays yet" : duration(k.medianHours), kpiHelp("usually", stageId).how],
  ];
  if (k?.passLabel) rows.push([k.passLabel, k.passRate === null ? "No finished stays yet" : `${Math.round(k.passRate * k.passSample)} of ${k.passSample} = ${Math.round(k.passRate * 100)}%`, kpiHelp("passRate", stageId).how]);
  return (
    <Fold title={`Stage: ${label} numbers`} hint={`${duration(e.hoursInStage)} in this stage so far`}>
      <p>Worked out in code from the times on every request&apos;s timeline.</p>
      <dl className="space-y-3">
        {rows.map(([t, v, how]) => (
          <div key={t}>
            <dt className="font-medium">
              {t}: {v}
            </dt>
            <dd className="text-xs text-muted">{how}</dd>
          </div>
        ))}
      </dl>
    </Fold>
  );
}
