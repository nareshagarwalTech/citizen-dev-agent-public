import { Bot, Code2, Sparkles } from "lucide-react";
import { useId } from "react";
import { CHANGE_GUIDE, type ChangeGuideKey } from "@/lib/change-guide";

const BADGE = {
  llm: { text: "Claude", icon: Sparkles, tone: "border-brand/40 text-brand" },
  agent: { text: "Claude agent", icon: Bot, tone: "border-brand/40 text-brand" },
  code: { text: "Plain code", icon: Code2, tone: "border-line text-muted" },
};

/**
 * A small badge next to a section heading: says whether Claude or plain code produced the section, and on hover or
 * focus explains when it runs, which model, and where to change it. Pure CSS, so it works in server components.
 */
export function ChangeTip({ k, align = "left" }: { k: ChangeGuideKey; align?: "left" | "right" }) {
  const id = useId();
  const g = CHANGE_GUIDE[k];
  const b = BADGE[g.kind];
  const Icon = b.icon;
  return (
    <span className="group/tip relative inline-flex align-middle" data-testid="change-tip" data-guide={k}>
      <button
        type="button"
        // Safari only focuses a tapped button that has a tabIndex; focus opens the tip on touch screens.
        tabIndex={0}
        className={`relative inline-flex items-center gap-1 rounded-full pointer-coarse:after:absolute pointer-coarse:after:-inset-2.5 border px-2 py-0.5 text-[11px] font-medium leading-none hover:bg-brand/5 focus-visible:outline-2 focus-visible:outline-brand ${b.tone}`}
        aria-label={`${g.title}: what runs here and how to change it`}
        aria-describedby={id}
      >
        <Icon size={11} aria-hidden="true" />
        {b.text}
      </button>
      <span
        id={id}
        role="tooltip"
        // display:none until shown, so the closed tooltip never widens the page (a hidden box still counts for scrolling).
        className={`absolute top-full z-50 mt-1.5 hidden w-[26rem] rounded-lg border border-line bg-surface p-3 text-left text-xs font-normal normal-case leading-relaxed tracking-normal text-foreground shadow-[0_12px_32px_rgb(16_24_40/0.18)] group-hover/tip:block group-focus-within/tip:block max-sm:fixed max-sm:inset-x-4 max-sm:bottom-4 max-sm:top-auto max-sm:max-h-[70dvh] max-sm:w-auto max-sm:overflow-y-auto ${align === "right" ? "right-0" : "left-0"}`}
      >
        <span className="block font-semibold">{g.title}</span>
        <span className="mt-1 block text-muted">{g.runs}</span>
        {"model" in g && g.model ? (
          <span className="mt-2 block">
            <span className="font-medium">Model: </span>
            {g.model}
          </span>
        ) : null}
        <span className="mt-2 block font-medium">How to change it</span>
        <span className="mt-1 block space-y-1">
          {g.change.map(([what, where]) => (
            <span key={what} className="block">
              {what}: <span className="font-mono text-[11px] text-muted">{where}</span>
            </span>
          ))}
        </span>
        {"verify" in g && g.verify ? (
          <span className="mt-2 block rounded-md bg-brand/[0.06] px-2 py-1.5">
            <span className="font-medium">Then check: </span>
            {g.verify}
          </span>
        ) : null}
      </span>
    </span>
  );
}
