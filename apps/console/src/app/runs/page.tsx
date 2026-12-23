import { Play } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { money, StatusPill, when } from "@/components/status";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { backfillActionsCosts, recentRuns } from "@/server/runs";

export const metadata: Metadata = { title: "Agent runs" };

export default function RunsPage() {
  return (
    <div className="space-y-6">
      <PageHeader icon={Play} section="Work" title="Agent runs">
        Each time Claude builds a story or fixes a bug: where it ran, what it cost, and how it ended.
      </PageHeader>
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <RunList />
      </Suspense>
    </div>
  );
}

async function RunList() {
  await connection();
  await requireUser();
  const db = await getDb();
  await backfillActionsCosts(db).catch(() => undefined);
  const rows = await recentRuns(db);
  const total = rows.reduce((sum, r) => sum + r.costUsd, 0);
  if (rows.length === 0) return <div className="card text-sm text-muted">No runs yet.</div>;
  return (
    <>
      <p className="text-sm text-muted">
        {rows.length} runs · total agent cost <span className="tabular-nums">{money(total)}</span>
      </p>
      <div className="overflow-x-auto rounded-lg border border-line bg-surface">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Agent runs</caption>
          <thead className="border-b border-line text-muted">
            <tr>
              <th scope="col" className="px-4 py-2 font-medium">Run</th>
              <th scope="col" className="px-4 py-2 font-medium">Item</th>
              <th scope="col" className="px-4 py-2 font-medium">Status</th>
              <th scope="col" className="px-4 py-2 font-medium">Started</th>
              <th scope="col" className="px-4 py-2 text-right font-medium">Cost</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-line last:border-0">
                <td className="px-4 py-2 font-mono text-xs">
                  <Link href={`/runs/${r.id}`} className="hover:underline">
                    {r.id}
                  </Link>
                </td>
                <td className="px-4 py-2">
                  {r.kind === "bug" ? "Bug: " : ""}
                  {r.workItem.title}
                </td>
                <td className="px-4 py-2">
                  <StatusPill status={r.status} />
                </td>
                <td className="px-4 py-2 text-muted">{when(r.startedAt)}</td>
                <td className="px-4 py-2 text-right tabular-nums">{money(r.costUsd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
