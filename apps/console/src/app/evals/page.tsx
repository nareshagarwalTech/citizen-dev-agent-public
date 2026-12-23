import { FlaskConical } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import fs from "node:fs";
import path from "node:path";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { money, when } from "@/components/status";
import { getDb } from "@/db/client";
import { evalRuns, runs, type EvalRunRow } from "@/db/schema";
import { sql } from "drizzle-orm";
import type { EvalResult } from "@/evals/agents";
import type { JudgeResult } from "@/evals/judge";
import { issueText } from "@/server/critic-schema";
import type { RetrievalCaseResult, RetrievalSummary } from "@/evals/retrieval";
import type { EvalReport } from "@/evals/run";
import { requireUser } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { listEvalRuns } from "@/server/evals";
import { RunEvalButton } from "./run-button";
import { HowItWorks } from "@/components/how-it-works";
import { GUIDES } from "@/lib/screen-guides";

export const metadata: Metadata = { title: "Evals" };
// Agent evals make ~18 model calls (4 at a time).
export const maxDuration = 300;

export default function EvalsPage() {
  return (
    <div className="space-y-8">
      <PageHeader icon={FlaskConical} section="Under the hood" title="Evals">
          How we know it works, with numbers: retrieval quality per search stage, the story agent and chatbot on fixed
          cases with deterministic checks, and the build agent&apos;s record on real stories. Every run is saved, so a
          change of model, prompt or search setting shows up as a change in score.
        </PageHeader>
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <Reports />
      </Suspense>
    </div>
  );
}

const STAGES = ["keyword", "vector", "hybrid", "reranked"] as const;
const pct = (x: number | undefined) => (x === undefined ? "-" : `${Math.round(x * 100)}%`);

function loadFileReports(): EvalReport[] {
  const dir = path.join(getEnv().CDA_DATA_DIR, "evals");
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .reverse()
    .slice(0, 10)
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as EvalReport);
}

async function Reports() {
  await connection();
  await requireUser();
  const db = await getDb();
  const [retrievalRuns, agentRuns, judgeRuns, allRuns] = await Promise.all([
    listEvalRuns(db, "retrieval"),
    listEvalRuns(db, "agents"),
    listEvalRuns(db, "judge"),
    db.select().from(runs),
  ]);
  const finished = allRuns.filter((r) => r.finishedAt);
  const prOpened = finished.filter((r) => r.status === "pr_opened").length;
  const latestAgents = agentRuns[0];
  const fileReport = loadFileReports()[0];
  const bySuite = await db
    .select({
      suite: evalRuns.suite,
      n: sql<number>`count(*)::int`,
      cost: sql<number>`coalesce(sum(${evalRuns.costUsd}), 0)::float`,
      last: sql<Date>`max(${evalRuns.at})`,
    })
    .from(evalRuns)
    .groupBy(evalRuns.suite);
  const count = (suite: string) => bySuite.find((r) => r.suite === suite)?.n ?? 0;
  const lastRun = bySuite.map((r) => new Date(r.last)).sort((a, b) => b.getTime() - a.getTime())[0];

  return (
    <>
      <HowItWorks
        guide={GUIDES.evals}
        live={[
          { label: "Retrieval runs", value: count("retrieval") },
          { label: "Agent eval runs", value: count("agents") },
          { label: "Judge runs", value: count("judge") },
          { label: "Red-team runs", value: count("redteam") },
          { label: "Spent on evals", value: money(bySuite.reduce((s, r) => s + r.cost, 0)) },
          { label: "Last run", value: lastRun ? when(lastRun) : "never" },
        ]}
      />
      <section className="grid gap-4 sm:grid-cols-3">
        <Stat
          label="Hybrid + rerank recall@5"
          value={retrievalRuns[0] ? pct((retrievalRuns[0].summary as RetrievalSummary)["recall@5"].reranked) : "-"}
          note={retrievalRuns[0] ? `keyword alone ${pct((retrievalRuns[0].summary as RetrievalSummary)["recall@5"].keyword)}` : "run the retrieval eval"}
        />
        <Stat
          label="Story + chat cases passing"
          value={latestAgents ? `${latestAgents.summary.passed}/${latestAgents.summary.cases}` : fileReport ? `${fileReport.totals.passed}/${fileReport.totals.cases}` : "-"}
          note={latestAgents ? `${money(latestAgents.costUsd)} per run` : undefined}
        />
        <Stat
          label="Build runs: ready PR / finished"
          value={finished.length ? `${prOpened}/${finished.length}` : "-"}
          note="Plus independent gates and CI on every PR"
        />
      </section>

      <Retrieval runs={retrievalRuns} />
      <Agents run={latestAgents} file={fileReport} history={agentRuns} />
      <Judge run={judgeRuns[0]} />
    </>
  );
}

function Retrieval({ runs: list }: { runs: EvalRunRow[] }) {
  const latest = list[0];
  const s = latest?.summary as RetrievalSummary | undefined;
  return (
    <section className="space-y-3" aria-labelledby="retrieval">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="retrieval" className="text-lg font-medium">
            Retrieval: does search find the right knowledge?
          </h2>
          <p className="text-sm text-muted">
            16 labelled questions (paraphrases, exact terms, mixed) → the documents a good search must return.{" "}
            <Link href="/kb/lab" className="underline">
              Try queries in the Search lab
            </Link>
            .
          </p>
        </div>
        <RunEvalButton suite="retrieval" label="Run retrieval eval" note="No model calls, only embeddings: ~free" />
      </div>
      {s ? (
        <>
          <div className="overflow-x-auto rounded-lg border border-line bg-surface">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Retrieval quality by stage</caption>
              <thead className="border-b border-line text-muted">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Metric
                  </th>
                  {STAGES.map((st) => (
                    <th key={st} scope="col" className="px-3 py-2 font-medium capitalize">
                      {st}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <MetricRow label="Recall@5 (all)" values={s["recall@5"]} />
                <MetricRow label="MRR (all)" values={s.mrr} />
                <MetricRow label="Recall@5, paraphrases" values={s.byKind.paraphrase} />
                <MetricRow label="Recall@5, exact terms" values={s.byKind.exact} />
                <MetricRow label="Recall@5, mixed" values={s.byKind.mixed} />
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted">
            {when(latest.at)} · {String(latest.config.embeddings)} · reranker {String(latest.config.reranker)} · {s.cases} cases ·
            access-control leaks: <strong className={s.leaks ? "text-danger" : "text-ok"}>{s.leaks}</strong>
            {!s.stages.vector ? " · vector and rerank stages are off without VOYAGE_API_KEY" : ""}
          </p>
          <details className="text-sm">
            <summary className="cursor-pointer">Per question</summary>
            <ul className="mt-2 space-y-1">
              {(latest.results as RetrievalCaseResult[]).map((r) => (
                <li key={r.id} className="text-xs">
                  <span className="pill mr-1">{r.kind}</span>
                  “{r.query}” → expected {r.relevant.join(", ")} · keyword {pct(r.recall5.keyword)} · hybrid {pct(r.recall5.hybrid)} ·
                  reranked {pct(r.recall5.reranked)}
                  {r.leaked ? <strong className="text-danger"> · LEAK</strong> : null}
                </li>
              ))}
            </ul>
          </details>
          {list.length > 1 ? (
            <p className="text-xs text-muted">
              History (recall@5 keyword → reranked):{" "}
              {list.map((r) => `${when(r.at)} ${pct((r.summary as RetrievalSummary)["recall@5"].keyword)} → ${pct((r.summary as RetrievalSummary)["recall@5"].reranked)}`).join(" · ")}
            </p>
          ) : null}
        </>
      ) : (
        <p className="card text-sm text-muted">No retrieval eval yet.</p>
      )}
    </section>
  );
}

function MetricRow({ label, values }: { label: string; values: Record<string, number> }) {
  const best = Math.max(...STAGES.map((s) => values[s] ?? 0));
  return (
    <tr className="border-b border-line last:border-0">
      <th scope="row" className="px-3 py-2 font-normal">
        {label}
      </th>
      {STAGES.map((s) => (
        <td key={s} className={`px-3 py-2 tabular-nums ${values[s] === best && best > 0 ? "font-semibold text-ok" : ""}`}>
          {pct(values[s])}
        </td>
      ))}
    </tr>
  );
}

function Agents({ run, file, history }: { run?: EvalRunRow; file?: EvalReport; history: EvalRunRow[] }) {
  const results = (run?.results as EvalResult[] | undefined) ?? file?.results ?? [];
  return (
    <section className="space-y-3" aria-labelledby="agents">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="agents" className="text-lg font-medium">
            Agents: story agent and Ask chat
          </h2>
          <p className="text-sm text-muted">Fixed cases with deterministic checks: grounding, clarifying questions, risk, safety, refusals.</p>
        </div>
        <RunEvalButton suite="agents" label="Run agent evals" note="About 20 real model calls: about $0.12" />
      </div>
      {results.length ? (
        <>
          <p className="text-xs text-muted">
            {run ? `${when(run.at)} · story ${String(run.config.story)} · chat ${String(run.config.chat)} · ${money(run.costUsd)}` : `From npm run eval · ${file?.at.slice(0, 16)}`}
          </p>
          <div className="overflow-x-auto rounded-lg border border-line bg-surface">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Agent eval results</caption>
              <thead className="border-b border-line text-muted">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">Result</th>
                  <th scope="col" className="px-3 py-2 font-medium">Case</th>
                  <th scope="col" className="px-3 py-2 font-medium">Checks</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Cost</th>
                </tr>
              </thead>
              <tbody>
                {results.map((r) => (
                  <tr key={r.id} className="border-b border-line align-top last:border-0">
                    <td className={`px-3 py-2 font-medium ${r.pass ? "text-ok" : "text-danger"}`}>{r.pass ? "Pass" : "Fail"}</td>
                    <td className="px-3 py-2">
                      <span className="pill mr-2 text-muted">
                        {r.suite} · {r.category}
                      </span>
                      <span className="text-muted">{r.input.length > 110 ? `${r.input.slice(0, 110)}…` : r.input}</span>
                      <Returned output={r.output} />
                    </td>
                    <td className="px-3 py-2">
                      <ul>
                        {r.checks.map((c) => (
                          <li key={c.name} className={c.pass ? "" : "text-danger"}>
                            {c.pass ? "✓" : "✗"} {c.name}
                          </li>
                        ))}
                        {r.error ? <li className="text-danger">{r.error}</li> : null}
                      </ul>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{money(r.costUsd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {history.length > 1 ? (
            <p className="text-xs text-muted">
              History: {history.map((h) => `${when(h.at)} ${h.summary.passed}/${h.summary.cases}`).join(" · ")}
            </p>
          ) : null}
        </>
      ) : (
        <p className="card text-sm text-muted">No agent eval yet.</p>
      )}
    </section>
  );
}

type JudgeSummary = { judged: number; ready: number; averages: Record<string, number>; plantedCaught: number; planted: number };

function Judge({ run }: { run?: EvalRunRow }) {
  const s = run?.summary as JudgeSummary | undefined;
  return (
    <section className="space-y-3" aria-labelledby="judge">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="judge" className="text-lg font-medium">
            LLM-as-judge: are the stories good enough to approve?
          </h2>
          <p className="text-sm text-muted">
            The reviewer agent (a second model) scores each story from the latest agent eval on the definition of ready. Two
            planted stories with known flaws check the judge itself.
          </p>
        </div>
        <RunEvalButton suite="judge" label="Run judge eval" note="Haiku on 6-8 stories: about a cent" />
      </div>
      {s ? (
        <>
          <p className="text-sm">
            <strong>{s.ready}</strong> of {s.judged} stories judged ready · averages: testable {s.averages.testable}, scoped{" "}
            {s.averages.scoped}, grounded {s.averages.grounded}, risk {s.averages.risk} (out of 5) · planted flaws caught:{" "}
            <strong className={s.plantedCaught === s.planted ? "text-ok" : "text-danger"}>
              {s.plantedCaught}/{s.planted}
            </strong>
          </p>
          <ul className="space-y-2 text-sm">
            {(run!.results as JudgeResult[]).map((r) => (
              <li key={r.id} className="card space-y-1 p-3">
                <p>
                  <span className={`pill mr-2 ${r.critique?.verdict === "ready" ? "text-ok" : "text-warn"}`}>
                    {r.critique ? (r.critique.verdict === "ready" ? "ready" : "needs work") : "error"}
                  </span>
                  {r.planted ? <span className="pill mr-2 text-danger">planted: {r.flaw}</span> : null}
                  {r.title}
                </p>
                {r.critique ? (
                  <p className="text-xs text-muted">
                    testable {r.critique.scores.testable} · scoped {r.critique.scores.scoped} · grounded {r.critique.scores.grounded} · risk{" "}
                    {r.critique.scores.risk}
                    {r.critique.issues.length ? ` · ${r.critique.issues.slice(0, 2).map(issueText).join("; ")}` : ""}
                  </p>
                ) : (
                  <p className="text-xs text-danger">{r.error}</p>
                )}
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted">
            {when(run!.at)} · judge {String(run!.config.judge)} · {money(run!.costUsd)}
          </p>
        </>
      ) : (
        <p className="card text-sm text-muted">No judge eval yet. Run the agent evals first, then the judge.</p>
      )}
    </section>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="card">
      <p className="text-sm text-muted">{label}</p>
      <p className="text-2xl font-semibold tabular-nums">{value}</p>
      {note ? <p className="text-xs text-muted">{note}</p> : null}
    </div>
  );
}

/** What the agent actually returned for an eval case, so a failure can be explained without re-running it. */
function Returned({ output }: { output: unknown }) {
  if (!output || typeof output !== "object") return null;
  const o = output as {
    kind?: string;
    story?: { title?: string; riskTier?: string; kbReferences?: string[] } | null;
    questions?: Array<{ question: string }>;
    concerns?: string[];
    answer?: string;
    sources?: Array<{ id?: string; title?: string }>;
    featureRequest?: string | null;
  };
  const lines: Array<[string, string]> = [];
  if (o.answer !== undefined) {
    lines.push(["Answer", o.answer]);
    if (o.sources?.length) lines.push(["Sources", o.sources.map((x) => x.id ?? x.title ?? "").join(", ")]);
    if (o.featureRequest) lines.push(["Feature request", o.featureRequest]);
  } else {
    if (o.kind === "questions") lines.push(["Asked", (o.questions ?? []).map((q) => q.question).join(" · ")]);
    if (o.story) {
      lines.push(["Story", `${o.story.title ?? ""} (risk ${o.story.riskTier ?? "?"})`]);
      lines.push(["Cited", o.story.kbReferences?.length ? o.story.kbReferences.join(", ") : "nothing"]);
    }
    if (o.concerns?.length) lines.push(["Concerns", o.concerns.join(" · ")]);
  }
  if (!lines.length) return null;
  return (
    <details className="mt-1 text-xs">
      <summary className="cursor-pointer text-brand">What the agent returned</summary>
      <dl className="mt-1 space-y-1">
        {lines.map(([k, v]) => (
          <div key={k}>
            <dt className="inline font-medium">{k}: </dt>
            <dd className="inline text-muted">{v}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
