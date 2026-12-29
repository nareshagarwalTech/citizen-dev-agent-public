"use client";

import { ExternalLink, Loader2, Monitor, RotateCw, Smartphone, Tablet, type LucideIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { PreviewStatus } from "@/lib/live-preview";
import type { RequestStatus } from "@/lib/workflow";

const WIDTHS: Array<{ id: string; label: string; icon: LucideIcon; px?: number }> = [
  { id: "desktop", label: "Desktop", icon: Monitor },
  { id: "tablet", label: "Tablet", icon: Tablet, px: 768 },
  { id: "phone", label: "Phone", icon: Smartphone, px: 390 },
];

/** While something is on its way, look often; otherwise only to notice a new version. */
const SOON_MS = 10_000;
const LATER_MS = 45_000;

/** The story's change, running: the pull request's own copy of the app, kept on its newest version. */
export function LivePreview({ id, title, status }: { id: string; title: string; status: RequestStatus }) {
  const router = useRouter();
  const [now, setNow] = useState<PreviewStatus | null>(null);
  const [unreachable, setUnreachable] = useState(false);
  const [width, setWidth] = useState("desktop");
  const [page, setPage] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);
  /** The version in the frame. It stays while a newer one builds, so a half-filled form isn't lost. */
  const [shown, setShown] = useState<string | null>(null);
  const pageStatus = useRef(status);
  useEffect(() => {
    pageStatus.current = status;
  }, [status]);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      clearTimeout(timer);
      let wait = LATER_MS;
      if (!document.hidden) {
        try {
          const res = await fetch(`/api/requests/${id}/preview`, { cache: "no-store" });
          if (!res.ok) throw new Error(String(res.status));
          const next = (await res.json()) as PreviewStatus;
          if (stopped) return;
          setNow(next);
          if (next.build?.state === "ready") setShown(next.build.version);
          setUnreachable(false);
          if (next.claudeWorking || next.build?.state !== "ready") wait = SOON_MS;
          // The story moved on while the page was open: show its new stage and buttons.
          if (next.requestStatus !== pageStatus.current) {
            pageStatus.current = next.requestStatus;
            router.refresh();
          }
        } catch {
          if (stopped) return;
          setUnreachable(true);
        }
      }
      if (!stopped) {
        clearTimeout(timer);
        timer = setTimeout(poll, wait);
      }
    };
    const onVisible = () => void (document.hidden || poll());
    void poll();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [id, router]);

  const build = now?.build ?? null;
  const path = page ?? now?.pages[0] ?? "/";
  const href = build?.url ? new URL(path, build.url).href : null;
  const pages = now ? [...new Set([...now.pages, "/"])] : [];
  const px = WIDTHS.find((w) => w.id === width)?.px;
  const line = describe(now, unreachable);

  return (
    <section id="try" className="card scroll-mt-20 space-y-3" aria-labelledby="try-title" data-testid="live-preview">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="try-title" className="text-lg font-semibold">
            Try the change
          </h2>
          <p role="status" className={`mt-0.5 flex items-start gap-1.5 text-sm ${line.tone}`}>
            {line.busy ? <Loader2 size={15} className="mt-0.5 shrink-0 motion-safe:animate-spin" aria-hidden="true" /> : null}
            <span>{line.text}</span>
          </p>
          {build?.state === "failed" && build.logUrl ? (
            <a href={build.logUrl} className="text-sm text-brand hover:underline">
              Open the Vercel log
            </a>
          ) : null}
        </div>
        {href ? (
          <a href={href} target="_blank" rel="noreferrer" className="btn w-full sm:w-auto">
            Open the preview <ExternalLink size={15} aria-hidden="true" />
          </a>
        ) : null}
      </div>

      {href && now ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {pages.length > 1 ? (
              <div role="group" aria-label="Screen to open" className="flex flex-wrap gap-1.5">
                {pages.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setPage(p)}
                    aria-pressed={p === path}
                    className={`btn-quiet text-xs ${p === path ? "border-brand text-brand" : ""}`}
                  >
                    {p === "/" ? "Home page" : p}
                  </button>
                ))}
              </div>
            ) : null}
            {now.frame ? (
              <div className="ml-auto flex items-center gap-2">
                <div role="group" aria-label="Screen size" className="hidden rounded-md border border-line bg-surface p-0.5 md:inline-flex">
                  {WIDTHS.map((w) => (
                    <button
                      key={w.id}
                      type="button"
                      onClick={() => setWidth(w.id)}
                      aria-pressed={width === w.id}
                      className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs ${width === w.id ? "bg-brand text-brand-contrast" : "text-muted hover:text-foreground"}`}
                    >
                      <w.icon size={14} aria-hidden="true" />
                      {w.label}
                    </button>
                  ))}
                </div>
                <button type="button" className="btn-quiet text-xs" onClick={() => setReloads((n) => n + 1)}>
                  <RotateCw size={14} aria-hidden="true" /> Reload
                </button>
              </div>
            ) : null}
          </div>
          {now.frame ? (
            <>
              <div className="flex justify-center rounded-lg border border-line bg-background p-2">
                {/* Another site's page: it runs its own scripts, but can't touch the console or move this tab. */}
                <iframe
                  key={`${href} ${shown} ${reloads}`}
                  src={href}
                  title={`Preview: ${title}`}
                  sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
                  referrerPolicy="no-referrer"
                  style={px ? { width: px } : undefined}
                  className="h-[440px] w-full max-w-full rounded-md border border-line bg-white shadow-sm md:h-[560px]"
                />
              </div>
              <p className="text-xs text-muted">Staff screens need a sign-in, which works only in the preview&apos;s own tab.</p>
            </>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

function describe(now: PreviewStatus | null, unreachable: boolean): { text: string; tone: string; busy?: boolean } {
  if (unreachable) return { text: "The console can't check the preview right now. It keeps trying.", tone: "text-warn" };
  if (!now) return { text: "Looking for the running preview…", tone: "text-muted", busy: true };
  const { build, claudeWorking } = now;
  if (claudeWorking) {
    return build?.url
      ? { text: "Claude is changing this now. Until it's done, this is the version before.", tone: "text-brand", busy: true }
      : { text: "Claude is building it. The preview appears here once there is something to open.", tone: "text-brand", busy: true };
  }
  if (!build) return { text: "No preview yet. Vercel makes one for each pull request, and it appears here by itself.", tone: "text-muted" };
  if (build.state === "building") {
    return { text: build.url ? "A new version is on its way. Until then, this is the version before." : "The preview is being put together. It appears here by itself.", tone: "text-brand", busy: true };
  }
  if (build.state === "failed") {
    return { text: build.url ? "The newest version didn't build, so this may be an older one." : "The preview didn't build, so there is nothing to open yet.", tone: "text-danger" };
  }
  return { text: "This is the change running in its own copy of the app. Nothing here is live yet.", tone: "text-muted" };
}
