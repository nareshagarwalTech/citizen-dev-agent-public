"use client";

import { useActionState } from "react";
import { reindexAction } from "./actions";

export function ReindexButton() {
  const [state, action, pending] = useActionState(reindexAction, {} as { message?: string });
  return (
    <form action={action} className="flex items-center gap-2">
      {state.message ? (
        <span role="status" className="text-xs">
          {state.message}
        </span>
      ) : null}
      <button type="submit" className="btn-quiet" disabled={pending}>
        {pending ? "Indexing…" : "Re-index from kb/"}
      </button>
    </form>
  );
}
