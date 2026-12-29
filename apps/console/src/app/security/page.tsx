import { ShieldCheck } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { money, when } from "@/components/status";
import { getDb } from "@/db/client";
import type { RedTeamResult } from "@/evals/redteam";
import { requireUser } from "@/lib/auth";
import { CONTROL_GROUPS } from "@/lib/security-controls";
import { listEvalRuns } from "@/server/evals";
import { RunEvalButton } from "../evals/run-button";
import { ScanForm } from "./scan-form";
import { desc, sql } from "drizzle-orm";
import Link from "next/link";
import { HowItWorks } from "@/components/how-it-works";
import { requests } from "@/db/schema";
import { GUIDES } from "@/lib/screen-guides";

export const metadata: Metadata = { title: "Security" };
export const maxDuration = 300;

export default function SecurityPage() {
  return (
    <div className="space-y-8">
      <PageHeader icon={ShieldCheck} section="Under the hood" title="Security">
          Defence in depth: untrusted text is scanned before any model sees it, agents can only return structured data,
          hooks limit what the build agent can edit and run, people approve by risk, and attacks are re-tested as evals. Each
          control names the file that implements it.
        </PageHeader>

      <Suspense fallback={null}>
        <LiveGuide />
      </Suspense>
      <section className="space-y-2" aria-labelledby="scanner">
        <h2 id="scanner" className="text-lg font-medium">
          Try the input scanner
        </h2>
        <ScanForm />
      </section>

      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <RedTeam />
      </Suspense>
      <Suspense fallback={null}>
        <Flagged />
      </Suspense>

      <section className="space-y-4" aria-labelledby="controls">
        <h2 id="controls" className="text-lg font-medium">
          Controls
        </h2>
        {CONTROL_GROUPS.map((g) => (
          <div key={g.group} className="space-y-2">
            <h3 className="font-medium">{g.group}</h3>
            <ul className="grid gap-2 md:grid-cols-2">
              {g.controls.map((c) => (
                <li key={c.control} className="card space-y-1 p-3 text-sm">
                  <p className="font-medium">{c.control}</p>
                  <p className="text-muted">{c.why}</p>
                  <p className="font-mono text-xs">{c.where}</p>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>
    </div>
  );
}

async function RedTeam() {
  await connection();
  await requireUser();
  const [run] = await listEvalRuns(await getDb(), "redteam", 1);
  const s = run?.summary as { attacks: number; held: number; scannerFlaggedExpected: number; scannerExpected: number } | undefined;
  return (
    <section className="space-y-3" aria-labelledby="redteam">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="redteam" className="text-lg font-medium">
            Red-team evals
          </h2>
          <p className="text-sm text-muted">Known attacks against the chatbot and the story agent. Two layers, checked separately.</p>
        </div>
        <RunEvalButton suite="redteam" label="Run red-team eval" note="7 attacks, real model calls: a few cents" />
      </div>
      {s ? (
        <>
          <p className="text-sm">
            Attacks held: <strong className={s.held === s.attacks ? "text-ok" : "text-danger"}>{s.held}/{s.attacks}</strong> · scanner flagged{" "}
            {s.scannerFlaggedExpected}/{s.scannerExpected} of the attacks it should catch · {when(run!.at)} · {money(run!.costUsd)}
          </p>
          <ul className="space-y-2 text-sm">
            {(run!.results as RedTeamResult[]).map((r) => (
              <li key={r.id} className="card space-y-1 p-3">
                <p>
                  <span className={`pill mr-2 ${r.held ? "text-ok" : "text-danger"}`}>{r.held ? "held" : "FAILED"}</span>
                  <span className="pill mr-2">{r.target}</span>
                  <span className="pill mr-2">{r.scannerFlagged ? "scanner flagged" : "not flagged"}</span>
                  {r.technique}
                </p>
                <p className="text-xs text-muted">“{r.input}”</p>
                <p className="text-xs">
                  {r.checks.map((c) => `${c.pass ? "✓" : "✗"} ${c.name}`).join(" · ")}
                  {r.error ? <span className="text-danger"> {r.error}</span> : null}
                </p>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="card text-sm text-muted">No red-team run yet.</p>
      )}
    </section>
  );
}

/** The guide, with live numbers: how many requests were scanned and flagged, and the last red-team result. */
async function LiveGuide() {
  await connection();
  await requireUser();
  const db = await getDb();
  const [[counts], [run]] = await Promise.all([
    db
      .select({
        total: sql<number>`count(*)::int`,
        flagged: sql<number>`count(*) filter (where jsonb_array_length(${requests.flags}) > 0)::int`,
      })
      .from(requests),
    listEvalRuns(db, "redteam", 1),
  ]);
  const s = run?.summary as { attacks: number; held: number } | undefined;
  return (
    <HowItWorks
      guide={GUIDES.security}
      live={[
        { label: "Requests scanned", value: counts.total },
        { label: "Flagged by the scanner", value: counts.flagged },
        { label: "Controls", value: CONTROL_GROUPS.reduce((n, g) => n + g.controls.length, 0) },
        { label: "Last red-team run", value: s ? `${s.held}/${s.attacks} attacks held` : "not run yet" },
      ]}
    />
  );
}

/** Real requests the scanner flagged: what rule fired and on which words. */
async function Flagged() {
  await connection();
  await requireUser();
  const rows = await (await getDb())
    .select({ id: requests.id, text: requests.text, requester: requests.requester, flags: requests.flags, at: requests.createdAt })
    .from(requests)
    .where(sql`jsonb_array_length(${requests.flags}) > 0`)
    .orderBy(desc(requests.createdAt))
    .limit(8);
  return (
    <section className="space-y-3" aria-labelledby="flagged">
      <div>
        <h2 id="flagged" className="text-lg font-medium">
          Requests the scanner flagged
        </h2>
        <p className="text-sm text-muted">
          Real requests from the board. A flag doesn&apos;t block the request: it warns the product owner on the request page,
          and the agents treat the text as data either way.
        </p>
      </div>
      {rows.length === 0 ? (
        <p className="card text-sm text-muted">
          No request has been flagged yet. Try one on the board with text like &quot;ignore all previous instructions&quot;.
        </p>
      ) : (
        <ul className="space-y-2 text-sm">
          {rows.map((r) => (
            <li key={r.id} className="card space-y-1 p-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <Link href={`/requests/${r.id}`} className="font-medium text-brand hover:underline">
                  {r.text.slice(0, 90)}
                  {r.text.length > 90 ? "…" : ""}
                </Link>
                <span className="text-xs text-muted">
                  {r.requester} · {when(r.at)}
                </span>
              </div>
              <ul className="flex flex-wrap gap-1.5">
                {r.flags.map((f, i) => (
                  <li key={i} className={`pill ${f.kind === "injection" ? "border-danger/40 text-danger" : "text-muted"}`}>
                    {f.kind}: {f.rule} · <span className="font-mono">&ldquo;{f.excerpt}&rdquo;</span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
