import { eq } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { getDb } from "@/db/client";
import { runs } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { LiveTrace } from "./live-trace";

export const metadata: Metadata = { title: "Agent run" };

export default function RunPage({ params }: PageProps<"/runs/[id]">) {
  return (
    <Suspense fallback={<p className="text-muted">Loading…</p>}>
      <Run params={params} />
    </Suspense>
  );
}

async function Run({ params }: Pick<PageProps<"/runs/[id]">, "params">) {
  await connection();
  await requireUser();
  const { id } = await params;
  const [run] = await (await getDb()).select().from(runs).where(eq(runs.id, id));
  if (!run) notFound();
  const item = run.workItem;

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <nav aria-label="Breadcrumb" className="pb-1 text-sm text-muted">
          <Link href="/runs" className="inline-flex items-center gap-1 hover:text-foreground">
            <ChevronLeft size={15} aria-hidden="true" /> Runs
          </Link>
        </nav>
        <p className="font-mono text-xs text-muted">
          {run.id} · {run.mode === "local" ? "local runner" : "GitHub Actions"} · started by {run.startedBy}
        </p>
        <h1 className="text-2xl font-semibold tracking-tight">
          {item.type === "bug" ? "Fixing bug: " : "Building: "}
          {item.title}
        </h1>
        {run.requestId ? (
          <Link href={`/requests/${run.requestId}`} className="text-sm text-brand hover:underline">
            Back to the request
          </Link>
        ) : null}
      </div>
      <details className="card text-sm">
        <summary className="cursor-pointer font-medium">What the agent was given ({item.key})</summary>
        <pre className="mt-3 whitespace-pre-wrap font-mono text-xs text-muted">
          {/* One trimmed string: browsers drop a newline right after <pre>, which breaks hydration. */}
          {`${item.description}\n\n${item.acceptanceCriteria.map((c, i) => `AC${i + 1}: ${c}`).join("\n")}`.trim()}
        </pre>
      </details>
      <LiveTrace runId={run.id} />
    </div>
  );
}
