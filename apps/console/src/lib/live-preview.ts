import type { RequestStatus } from "./workflow";

/** The running app behind a story's pull request, as Vercel reports it. Pure functions, so the rules are unit-tested. */

export type PreviewBuild = {
  state: "ready" | "building" | "failed";
  /** The app when there is one to open; null while the first build runs or after it failed. */
  url: string | null;
  /** Changes with every deployment, so an open preview knows when to load the new version. */
  version: string | null;
  /** The Vercel page of the build, for its log. */
  logUrl: string | null;
};

/** What the request page polls. */
export type PreviewStatus = {
  requestStatus: RequestStatus;
  /** Claude is working on this story now. */
  claudeWorking: boolean;
  build: PreviewBuild | null;
  /** Whether the app allows the console to show it in a frame. Otherwise it opens in its own tab. */
  frame: boolean;
  /** Screens the pull request changes, to open directly. */
  pages: string[];
};

/** Stages where a story can have a running preview: from the build until the merge. */
const PREVIEWABLE: RequestStatus[] = ["building", "code_review", "qa", "uat", "ready_to_merge", "escalated", "failed"];

export function canPreview(r: { status: RequestStatus; prBranch: string | null; mergedAt: Date | null; deletedAt: Date | null }): boolean {
  return !r.mergedAt && !r.deletedAt && PREVIEWABLE.includes(r.status) && (r.status === "building" || !!r.prBranch);
}

/** Reads the build out of the Vercel bot's pull request comment, which it rewrites on every deployment. */
export function parsePreviewBuild(body: string): PreviewBuild | null {
  const word = body.match(/\/status\/([a-z]+)\.svg/i)?.[1]?.toLowerCase();
  if (!word) return null;
  const url = safePreviewUrl(body.match(/\[(?:Visit )?Preview\]\((https:\/\/[^)\s]+)\)/i)?.[1]);
  const logUrl = body.match(/\]\((https:\/\/vercel\.com\/[^/)\s]+\/[^/)\s]+\/[A-Za-z0-9]+)\)/)?.[1] ?? null;
  const version = logUrl?.split("/").at(-1) ?? null;
  if (word === "ready") return url ? { state: "ready", url, version, logUrl } : null;
  const state = /error|fail|cancel/.test(word) ? "failed" : "building";
  // The branch address keeps serving the last good version while a new one builds, and after one fails.
  return { state, url, version, logUrl };
}

/** Only Vercel preview addresses are fetched or framed, whatever the comment or deployment record says. */
export function safePreviewUrl(url: string | null | undefined): string | null {
  if (!url || !URL.canParse(url)) return null;
  const u = new URL(url);
  return u.protocol === "https:" && !u.port && !u.username && u.hostname.endsWith(".vercel.app") ? u.origin : null;
}

/** Whether a response with these headers may be shown in a frame on `origin`. */
export function allowsFraming(headers: Headers, origin: string): boolean {
  const ancestors = headers.get("content-security-policy")?.match(/(?:^|;)\s*frame-ancestors\s+([^;]*)/i)?.[1];
  // Browsers ignore X-Frame-Options when frame-ancestors is present.
  if (ancestors !== undefined) return ancestors.trim().split(/\s+/).some((a) => a === "*" || a.replace(/\/$/, "") === origin);
  return !headers.has("x-frame-options");
}

/**
 * The screens a pull request changes, from its file paths: src/app/listings/page.tsx → /listings. Screens for one record
 * ([id]) and staff sign-in are left out, because they can't be opened directly.
 */
export function changedPages(paths: string[]): string[] {
  const pages = paths.flatMap((p) => {
    const file = p.match(/^src\/app\/(.*?)([^/]+)\.tsx$/);
    if (!file || /\.(test|spec)$/.test(file[2]) || file[2] === "layout") return [];
    const segments = file[1].split("/").filter((s) => s && !/^\(.*\)$/.test(s));
    if (segments.some((s) => /^[[_@]/.test(s)) || segments[0] === "api") return [];
    // Shared pieces in the app's root folder can show up anywhere, so they point at the home page.
    return [`/${segments.join("/")}`];
  });
  return [...new Set(pages)].sort((a, b) => Number(a === "/") - Number(b === "/") || a.localeCompare(b)).slice(0, 4);
}
