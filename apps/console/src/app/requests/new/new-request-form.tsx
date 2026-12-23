"use client";

import { Sparkles, Wand2 } from "lucide-react";
import { useState } from "react";
import { LiveSteps, useLive } from "@/components/live";
import { SubmitButton } from "@/components/processing";

export function NewRequestForm({ examples, context }: { examples: string[]; context?: { screen: string; label: string } }) {
  const live = useLive("create-request");
  const [text, setText] = useState("");

  if (live.busy) return <LiveSteps state={live.state} title="Claude is turning your request into a story" doneLabel="Story drafted. Opening the request…" />;
  return (
    <form onSubmit={live.submit} className="card space-y-4">
      {context ? (
        <>
          <input type="hidden" name="screen" value={context.screen} />
          <p className="rounded-md border border-brand/40 bg-brand/5 px-3 py-2 text-sm" data-testid="intake-context">
            From ABC Co&apos;s staff portal: <strong>{context.label}</strong> screen
          </p>
        </>
      ) : null}
      <div>
        <label htmlFor="text" className="label">
          Request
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
      <div className="flex flex-wrap gap-2 text-xs">
        <span className="inline-flex items-center gap-1 text-muted">
          <Sparkles size={14} aria-hidden="true" /> Try:
        </span>
        {examples.map((e) => (
          <button key={e} type="button" className="btn-quiet text-xs" onClick={() => setText(e)} title={e}>
            {e.slice(0, 48)}…
          </button>
        ))}
      </div>
      {live.error ? (
        <p role="alert" className="text-sm text-danger">
          {live.error}
        </p>
      ) : null}
      <SubmitButton pending={false} label="Draft a story" icon={Wand2} />
    </form>
  );
}
