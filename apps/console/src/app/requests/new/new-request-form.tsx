"use client";

import { Bug, Lightbulb, Sparkles, Wand2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { LiveSteps, useLive } from "@/components/live";
import { SubmitButton } from "@/components/processing";
import { bugRequestText } from "@/lib/bug-report";

export type RequestKind = "idea" | "bug";

const TABS = [
  { kind: "idea", href: "/requests/new", label: "An idea", icon: Lightbulb },
  { kind: "bug", href: "/requests/new?type=bug", label: "A bug", icon: Bug },
] as const;

export function NewRequestForm({ kind, examples, context }: { kind: RequestKind; examples: string[]; context?: { screen: string; label: string } }) {
  const live = useLive("create-request");
  const [text, setText] = useState("");
  const [bug, setBug] = useState({ what: "", expected: "", where: context?.label ?? "" });
  const isBug = kind === "bug";
  // Switching tabs keeps the screen the request was opened from.
  const from = context ? new URLSearchParams({ screen: context.screen, label: context.label }).toString() : "";
  const withContext = (href: string) => (from ? `${href}${href.includes("?") ? "&" : "?"}${from}` : href);

  if (live.busy) {
    return (
      <LiveSteps
        state={live.state}
        title={isBug ? "Claude is writing up the bug" : "Claude is turning your request into a story"}
        doneLabel={isBug ? "Bug written up. Opening it…" : "Story drafted. Opening the request…"}
      />
    );
  }
  return (
    <form onSubmit={live.submit} className="card space-y-4">
      <nav aria-label="What kind of request" className="grid grid-cols-2 gap-1 rounded-xl bg-background p-1">
        {TABS.map((t) => (
          <Link
            key={t.kind}
            href={withContext(t.href)}
            replace
            scroll={false}
            aria-current={t.kind === kind ? "page" : undefined}
            className={`flex min-h-11 items-center justify-center gap-2 rounded-lg px-2 py-2 text-center text-sm font-medium leading-tight ${
              t.kind === kind ? "bg-surface text-foreground shadow-sm ring-1 ring-line" : "text-muted hover:text-foreground"
            }`}
          >
            <t.icon size={16} className="shrink-0" aria-hidden="true" /> {t.label}
          </Link>
        ))}
      </nav>
      {context ? (
        <>
          <input type="hidden" name="screen" value={context.screen} />
          <p className="rounded-md border border-brand/40 bg-brand/5 px-3 py-2 text-sm" data-testid="intake-context">
            From ABC Co&apos;s staff portal: <strong>{context.label}</strong> screen
          </p>
        </>
      ) : null}
      {isBug ? (
        <>
          <input type="hidden" name="text" value={bugRequestText(bug)} />
          <div>
            <label htmlFor="bug-what" className="label">
              What went wrong?
            </label>
            <textarea
              id="bug-what"
              rows={4}
              className="field"
              value={bug.what}
              onChange={(e) => setBug({ ...bug, what: e.target.value })}
              placeholder="e.g. The tracking page shows tomorrow's date after midnight"
              minLength={10}
              maxLength={2500}
              required
            />
          </div>
          <div>
            <label htmlFor="bug-expected" className="label">
              What should happen instead? <span className="font-normal text-muted">(optional)</span>
            </label>
            <textarea id="bug-expected" rows={2} className="field" value={bug.expected} onChange={(e) => setBug({ ...bug, expected: e.target.value })} maxLength={800} />
          </div>
          <div>
            <label htmlFor="bug-where" className="label">
              Which screen or page? <span className="font-normal text-muted">(optional)</span>
            </label>
            <input id="bug-where" className="field" value={bug.where} onChange={(e) => setBug({ ...bug, where: e.target.value })} maxLength={200} />
          </div>
        </>
      ) : (
        <>
          <div>
            <label htmlFor="text" className="label">
              Your idea
            </label>
            <textarea
              id="text"
              name="text"
              rows={5}
              className="field"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="e.g. Wholesale buyers want to download the lots as a spreadsheet…"
              required
            />
          </div>
          <div className="space-y-2 text-sm">
            <p className="inline-flex items-center gap-1 text-muted">
              <Sparkles size={14} aria-hidden="true" /> Or start from an example
            </p>
            <div className="flex flex-col gap-2">
              {examples.map((e) => (
                <button key={e} type="button" className="btn-quiet justify-start text-left font-normal" onClick={() => setText(e)}>
                  {e}
                </button>
              ))}
            </div>
          </div>
        </>
      )}
      {live.error ? (
        <p role="alert" className="text-sm text-danger">
          {live.error}
        </p>
      ) : null}
      <SubmitButton pending={false} label={isBug ? "Report the bug" : "Send to Claude"} icon={Wand2} />
      <p className="text-xs text-muted">Nothing is built until a person approves it.</p>
    </form>
  );
}
