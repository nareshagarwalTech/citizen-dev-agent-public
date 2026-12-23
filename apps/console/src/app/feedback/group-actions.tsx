"use client";

import { Wand2, X } from "lucide-react";
import { useActionState, useState } from "react";
import { LiveSteps, useLive } from "@/components/live";
import { SubmitButton } from "@/components/processing";
import { dismissGroupAction, type FeedbackActionState } from "./actions";

/** "Turn into request" (the story agent drafts it, then the request opens) and "Dismiss" with a reason. */
export function GroupActions({ groupId, title }: { groupId: string; title: string }) {
  const turn = useLive("feedback-to-request");
  const [dismissState, dismiss, dismissing] = useActionState<FeedbackActionState, FormData>(dismissGroupAction, {});
  const [asking, setAsking] = useState(false);
  if (turn.busy) return <LiveSteps state={turn.state} title="Claude is drafting a story from this feedback" doneLabel="Story drafted. Opening the request…" />;
  const error = turn.error ?? dismissState.error;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <form onSubmit={turn.submit}>
          <input type="hidden" name="group" value={groupId} />
          <SubmitButton pending={false} label="Turn into request" icon={Wand2} />
        </form>
        {!asking ? (
          <button type="button" className="btn-quiet inline-flex items-center gap-1 text-sm" onClick={() => setAsking(true)}>
            <X size={14} aria-hidden="true" /> Dismiss
          </button>
        ) : null}
      </div>
      {asking ? (
        <form action={dismiss} className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="group" value={groupId} />
          <div className="min-w-56 flex-1">
            <label htmlFor={`note-${groupId}`} className="label">
              Why dismiss “{title}”?
            </label>
            <input id={`note-${groupId}`} name="note" className="field" placeholder="Already planned, not something we'll do, spam…" required />
          </div>
          <SubmitButton pending={dismissing} label="Dismiss" pendingLabel="Dismissing…" icon={X} variant="quiet" />
          <button type="button" className="text-sm text-muted hover:underline" onClick={() => setAsking(false)}>
            Cancel
          </button>
        </form>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
