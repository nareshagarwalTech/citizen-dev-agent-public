import type { Metadata } from "next";
import { Trash2 } from "lucide-react";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { StatusPill, when } from "@/components/status";
import { getDb } from "@/db/client";
import { requireActor } from "@/lib/auth";
import { can } from "@/lib/workflow";
import { listDeleted, subject } from "@/server/requests";
import { RestoreButton } from "../requests/[id]/forms";

export const metadata: Metadata = { title: "Deleted stories" };

export default function DeletedPage() {
  return (
    <div className="space-y-6">
      <PageHeader icon={Trash2} section="Work" title="Deleted stories">
        Restoring a story puts it back at the stage it was in. The person who asked for it, the product owner or the platform admin can do it.
      </PageHeader>
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <Deleted />
      </Suspense>
    </div>
  );
}

async function Deleted() {
  await connection();
  const { persona } = await requireActor();
  const rows = await listDeleted(await getDb());
  if (!rows.length) return <p className="card text-sm text-muted">No deleted stories.</p>;
  return (
    <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
      {rows.map((r) => (
        <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
          <div className="min-w-0 flex-1 basis-52 space-y-1">
            <span className="flex flex-wrap items-center gap-2">
              {r.storyKey ? <span className="font-mono text-xs text-muted">{r.storyKey}</span> : null}
              <StatusPill status={r.status} />
            </span>
            <Link href={`/requests/${r.id}`} className="line-clamp-2 font-medium hover:underline">
              {r.story?.title ?? r.text}
            </Link>
            <span className="block text-xs text-muted">
              Deleted by {r.deletedBy}, {when(r.deletedAt!)}
            </span>
          </div>
          {can(persona, "restore", subject(r)) ? <RestoreButton id={r.id} /> : null}
        </li>
      ))}
    </ul>
  );
}
