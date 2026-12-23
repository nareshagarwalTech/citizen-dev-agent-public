import { ChevronRight } from "lucide-react";

const TONE = {
  plain: "border-line bg-surface",
  brand: "border-brand/40 bg-brand/[0.03]",
  ok: "border-ok/40 bg-surface",
  warn: "border-warn/50 bg-warn/[0.03]",
  bad: "border-danger/50 bg-danger/[0.03]",
};

/**
 * A section of the request page that opens and closes: a heading bar that always shows what the section is and a
 * one-line summary of it, with the detail underneath. Native <details>, so it works in server components and without
 * JavaScript, and the browser's find-in-page opens a closed section that holds the match.
 */
export function Fold({
  id,
  title,
  hint,
  aside,
  open = false,
  tone = "plain",
  label,
  testId,
  children,
}: {
  id?: string;
  /** The heading, shown in the bar. */
  title: React.ReactNode;
  /** One line under the heading: the gist, so a closed section still says something. */
  hint?: React.ReactNode;
  /** Shown at the right of the bar (a pill, a count, a link). */
  aside?: React.ReactNode;
  open?: boolean;
  tone?: keyof typeof TONE;
  /** Accessible name when the title isn't plain text. */
  label?: string;
  testId?: string;
  children: React.ReactNode;
}) {
  return (
    <details id={id} open={open} className={`group/fold scroll-mt-4 rounded-lg border ${TONE[tone]}`} aria-label={label} data-testid={testId}>
      <summary className="flex cursor-pointer list-none items-start gap-2 rounded-lg px-3 py-2.5 hover:bg-foreground/[0.03] focus-visible:outline-2 focus-visible:outline-brand [&::-webkit-details-marker]:hidden">
        <ChevronRight size={16} className="mt-0.5 shrink-0 text-muted transition-transform group-open/fold:rotate-90" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2 text-sm font-medium">{title}</span>
          {hint ? <span className="mt-0.5 block text-xs text-muted">{hint}</span> : null}
        </span>
        {aside ? <span className="shrink-0 text-xs">{aside}</span> : null}
      </summary>
      <div className="space-y-3 border-t border-line/70 px-3 pb-3 pt-3 text-sm">{children}</div>
    </details>
  );
}
