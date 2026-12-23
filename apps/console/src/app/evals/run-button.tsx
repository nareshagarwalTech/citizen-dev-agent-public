"use client";

import { useActionState } from "react";
import { runEvalAction, type EvalActionState } from "./actions";

export function RunEvalButton({ suite, label, note }: { suite: string; label: string; note: string }) {
  const [state, action, pending] = useActionState<EvalActionState, FormData>(runEvalAction, {});
  return (
    <form action={action} className="space-y-1">
      <input type="hidden" name="suite" value={suite} />
      <button type="submit" className="btn-quiet" disabled={pending}>
        {pending ? "Running…" : label}
      </button>
      <p className="text-xs text-muted">{note}</p>
      {state.error ? (
        <p role="alert" className="text-xs text-danger">
          {state.error}
        </p>
      ) : null}
    </form>
  );
}
