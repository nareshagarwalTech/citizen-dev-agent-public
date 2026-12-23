import { CircleDollarSign } from "lucide-react";
import { InfoTip } from "@/components/info-tip";
import { money } from "@/components/status";
import type { RequestEventRow, RequestRow, RunRow } from "@/db/schema";
import { costPicture, span, type AgentCost } from "@/lib/cost-picture";

const HOW = {
  title: "Cost and time",
  what: "Everything Claude cost this request and how long each part took.",
  how: "Before building: every model call made for this request (story, reviewer agent, preview, plan, advice), logged with its tokens and priced from the model's list price. Builds: each Claude build run's cost and turns from the runner, with time split into Claude working and the independent checks (tests, build, e2e); the workflow time includes GitHub's setup. Stages: time between the request's moves on the board.",
};

/** The whole cost and time picture for one request. `full` shows every line (at Done); otherwise the main figures. */
export function CostCard({ r, runs, events, calls, full }: { r: RequestRow; runs: RunRow[]; events: RequestEventRow[]; calls: AgentCost[]; full?: boolean }) {
  const p = costPicture({
    status: r.status,
    createdAt: r.createdAt,
    storyCostUsd: r.storyCostUsd,
    planCostUsd: r.planCostUsd,
    calls,
    runs: runs.map((x) => ({ ...x, kind: x.kind, metrics: x.metrics ?? null })),
    moves: events.map((e) => ({ at: e.at, toStatus: e.toStatus })),
    now: new Date(),
  });
  return (
    <section className={`card space-y-3 text-sm ${full ? "border-brand/30" : ""}`} aria-labelledby="cost-title" data-testid="cost-card">
      <div className="flex items-center justify-between gap-2">
        <h2 id="cost-title" className="flex items-center gap-1.5 font-medium">
          <CircleDollarSign size={15} className="text-brand" aria-hidden="true" />
          {full ? "Complete cost and time" : "Cost and time"}
          <InfoTip help={HOW} align={full ? "left" : "right"} />
        </h2>
        <span className="text-base font-semibold tabular-nums">{money(p.totalUsd)}</span>
      </div>

      <dl className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-md border border-line p-1.5">
          <dt className="text-[11px] text-muted">Before building</dt>
          <dd className="font-semibold tabular-nums">{money(p.beforeBuildUsd)}</dd>
        </div>
        <div className="rounded-md border border-line p-1.5">
          <dt className="text-[11px] text-muted">Builds</dt>
          <dd className="font-semibold tabular-nums">{money(p.buildUsd)}</dd>
        </div>
        <div className="rounded-md border border-line p-1.5">
          <dt className="text-[11px] text-muted">{p.finished ? "Request to done" : "Open for"}</dt>
          <dd className="font-semibold tabular-nums">{span(p.leadMs)}</dd>
        </div>
      </dl>

      <div>
        <h3 className="mb-1 text-xs font-medium text-muted">Claude before building</h3>
        <ul className="space-y-0.5">
          {p.agents.map((a) => (
            <li key={a.agent} className="flex justify-between gap-2">
              <span>
                {a.label} <span className="text-xs text-muted">· {a.calls} call{a.calls === 1 ? "" : "s"}, {span(a.ms)}</span>
              </span>
              <span className="tabular-nums">{money(a.costUsd)}</span>
            </li>
          ))}
          {p.earlierUsd ? (
            <li className="flex justify-between gap-2">
              <span>
                Story and plan agents <span className="text-xs text-muted">· before per-request itemising</span>
              </span>
              <span className="tabular-nums">{money(p.earlierUsd)}</span>
            </li>
          ) : null}
          {!p.agents.length && !p.earlierUsd ? <li className="text-muted">No model calls yet.</li> : null}
        </ul>
      </div>

      <div>
        <h3 className="mb-1 text-xs font-medium text-muted">Claude builds</h3>
        {p.runs.length ? (
          <ul className="space-y-1.5">
            {p.runs.map((run) => (
              <li key={run.id} className="rounded-md border border-line px-2 py-1.5" data-testid="cost-run">
                <div className="flex justify-between gap-2">
                  <span className="font-medium">
                    {run.label} <span className="text-xs font-normal text-muted">· {run.status.replace(/_/g, " ")}</span>
                  </span>
                  <span className="tabular-nums">{money(run.costUsd)}</span>
                </div>
                <p className="text-xs text-muted">
                  {run.turns} turns
                  {run.metrics?.agentMs !== undefined ? ` · Claude working ${span(run.metrics.agentMs)}` : ""}
                  {run.metrics?.gatesMs !== undefined ? ` · checks ${span(run.metrics.gatesMs)}` : ""}
                  {run.metrics?.attempts ? ` · ${run.metrics.attempts} attempt${run.metrics.attempts === 1 ? "" : "s"}` : ""}
                  {run.ms !== null ? ` · ${run.metrics?.workflowMs ? "workflow" : "total"} ${span(run.ms)}` : " · running"}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted">No builds yet.</p>
        )}
      </div>

      {full || p.finished ? (
        <div>
          <h3 className="mb-1 text-xs font-medium text-muted">Time in each stage</h3>
          {events.filter((e) => e.toStatus).length < 2 ? <p className="text-xs text-muted">This request has too little stage history to split its time.</p> : null}
          <ul className="space-y-0.5">
            {p.stages.map((s) => (
              <li key={s.stage} className="flex justify-between gap-2">
                <span>
                  {s.label}
                  {s.current ? <span className="text-xs text-muted"> · now</span> : null}
                </span>
                <span className="tabular-nums">{span(s.ms)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
