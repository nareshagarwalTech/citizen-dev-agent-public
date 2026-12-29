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
    const [app, paths] = await Promise.all([askApp(build.url, origin), r.prUrl ? prPaths(r.prUrl).catch(() => []) : []]);
    // Vercel announces a branch's address while its first version still builds: there is nothing to open there yet.
    if (app === "missing" && build.state !== "ready") return { ...none, build: { ...build, url: null } };
    facts = { frame: app === "frame", pages: changedPages(paths) };
    if (known.size > 200) known.clear();
    // An app that didn't answer is asked again next time.
    if (build.version && (app === "frame" || app === "tab")) known.set(key, facts);
  }
  return { ...none, build, ...facts };
}

/** Asks the preview itself whether it is there, and whether the console may frame it or only link to it. */
async function askApp(url: string, origin: string): Promise<"frame" | "tab" | "missing" | "silent"> {
  const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(8_000), cache: "no-store" }).catch(() => null);
  if (!res) return "silent";
  await res.body?.cancel().catch(() => undefined);
  if (res.status === 404) return "missing";
  // Not 200: Vercel's own sign-in, or an app that is down. Neither belongs in a frame.
  return res.status === 200 && allowsFraming(res.headers, origin) ? "frame" : "tab";
}
