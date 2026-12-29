import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { runs } from "@/db/schema";
import { allowsFraming, canPreview, changedPages, type PreviewStatus } from "@/lib/live-preview";
import { previewBuild, prPaths } from "./github";
import { getRequest } from "./requests";
import { ACTIVE_RUN_STATUSES, refreshActionsRun } from "./runs";

/** What one deployment serves doesn't change, so its screens and headers are read once. */
const known = new Map<string, { frame: boolean; pages: string[] }>();

/** Where a story's change is running right now, for a console page on `origin`. It starts no build and no model call. */
export async function previewStatus(db: Db, id: string, origin: string): Promise<PreviewStatus | null> {
  const active = await db
    .select({ id: runs.id })
    .from(runs)
    .where(and(eq(runs.requestId, id), inArray(runs.status, ACTIVE_RUN_STATUSES)));
  await Promise.all(active.map((run) => refreshActionsRun(db, run.id).catch(() => undefined)));
  const r = await getRequest(db, id);
  if (!r) return null;
  const none = { requestStatus: r.status, claudeWorking: r.status === "building", build: null, frame: false, pages: [] };
  if (!canPreview(r) || !r.prBranch) return none;

  const build = await previewBuild(r.prBranch).catch(() => null);
  if (!build?.url) return { ...none, build };
  const key = `${origin} ${build.url} ${build.version} ${build.state}`;
  let facts = known.get(key);
  if (!facts) {
    const [frame, paths] = await Promise.all([framable(build.url, origin), r.prUrl ? prPaths(r.prUrl).catch(() => []) : []]);
    facts = { frame: frame ?? false, pages: changedPages(paths) };
    if (known.size > 200) known.clear();
    // An app that didn't answer is asked again next time.
    if (frame !== null && build.version) known.set(key, facts);
  }
  return { ...none, build, ...facts };
}

/** Asks the preview itself whether the console may frame it. Null when it didn't answer. */
async function framable(url: string, origin: string): Promise<boolean | null> {
  const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(8_000), cache: "no-store" }).catch(() => null);
  if (!res) return null;
  await res.body?.cancel().catch(() => undefined);
  // Not 200: Vercel's own sign-in, or an app that is down. Neither belongs in a frame.
  return res.status === 200 && allowsFraming(res.headers, origin);
}
