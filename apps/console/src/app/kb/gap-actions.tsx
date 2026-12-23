"use client";

import { Wand2, X } from "lucide-react";
import { useFormStatus } from "react-dom";
import { LiveSteps, useLive } from "@/components/live";
import { SubmitButton } from "@/components/processing";
import { dismissGapAction } from "./actions";

/** "Fix the knowledge" (drafts a request with the story agent, then opens it) and "Dismiss" for one unanswered question. */
export function GapActions({ gapKey }: { gapKey: string }) {
  const fix = useLive("fix-gap");
  if (fix.busy) return <LiveSteps state={fix.state} title="Claude is turning this question into a request" doneLabel="Request drafted. Opening it…" />;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <form onSubmit={fix.submit}>
        <input type="hidden" name="key" value={gapKey} />
        <SubmitButton pending={false} label="Fix the knowledge" icon={Wand2} />
      </form>
      <form action={dismissGapAction}>
        <input type="hidden" name="key" value={gapKey} />
        <DismissButton />
      </form>
      {fix.error ? (
        <p role="alert" className="text-sm text-danger">
          {fix.error}
        </p>
      ) : null}
    </div>
  );
}

function DismissButton() {
  const { pending } = useFormStatus();
  return <SubmitButton pending={pending} label="Dismiss" pendingLabel="Dismissing…" icon={X} variant="quiet" />;
}
