import { Info } from "lucide-react";
import { useId, type ReactNode } from "react";
import type { MetricHelp } from "@/lib/metric-help";

/**
 * A small (i) next to a metric that explains how it was worked out. Opens on hover and on keyboard focus (pure CSS, so
 * it works in server components); the text is linked to the button with aria-describedby for screen readers.
 * Don't use it inside a link: there, put the same words in the link's title instead (see `helpText`).
 */
export function InfoTip({ help, why, align = "left", label }: { help: MetricHelp; why?: ReactNode; align?: "left" | "right" | "center"; label?: string }) {
  const id = useId();
  const pos = align === "right" ? "right-0" : align === "center" ? "left-1/2 -translate-x-1/2" : "left-0";
  return (
    <span className="group/tip relative inline-flex align-middle" data-testid="info-tip">
      <button
        type="button"
        // tabIndex: Safari only focuses a tapped button that has one, and focus is what opens the tip on touch screens.
        tabIndex={0}
        className="relative inline-flex size-4 items-center justify-center rounded-full text-muted hover:text-brand focus-visible:text-brand focus-visible:outline-2 focus-visible:outline-brand pointer-coarse:after:absolute pointer-coarse:after:-inset-3"
        aria-label={label ?? `How ${help.title} is worked out`}
        aria-describedby={id}
      >
        <Info size={13} aria-hidden="true" />
      </button>
      <span
        id={id}
        role="tooltip"
        // display:none until shown, so a closed tip never widens the page. On phones it opens as a card at the bottom.
        className={`absolute top-full z-50 mt-1.5 hidden w-80 rounded-lg border border-line bg-surface p-3 text-left text-xs font-normal normal-case leading-relaxed tracking-normal text-foreground shadow-[0_12px_32px_rgb(16_24_40/0.18)] group-focus-within/tip:block group-hover/tip:block max-sm:fixed max-sm:inset-x-4 max-sm:bottom-4 max-sm:top-auto max-sm:max-h-[70dvh] max-sm:w-auto max-sm:translate-x-0 max-sm:overflow-y-auto ${pos}`}
      >
        <span className="block font-semibold">{help.title}</span>
        <span className="mt-1 block text-muted">{help.what}</span>
        <span className="mt-2 block">
          <span className="font-medium">How it&apos;s worked out: </span>
          {help.how}
        </span>
        {help.scale?.length ? (
          <span className="mt-2 block space-y-0.5">
            {help.scale.map(([level, meaning]) => (
              <span key={level} className="block">
                <span className="font-medium">{level}</span> <span className="text-muted">— {meaning}</span>
              </span>
            ))}
          </span>
        ) : null}
        {why ? (
          <span className="mt-2 block rounded-md bg-brand/[0.06] px-2 py-1.5">
            <span className="font-medium">For this request: </span>
            {why}
          </span>
        ) : null}
      </span>
    </span>
  );
}
