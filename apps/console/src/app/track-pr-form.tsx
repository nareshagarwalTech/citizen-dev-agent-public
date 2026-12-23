"use client";

import { useActionState } from "react";
import { trackPrAction, type FormState } from "./requests/actions";

export function TrackPrForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(trackPrAction, {});
  const fields = [
    { name: "storyKey", label: "Story key", placeholder: "ABC-101" },
    { name: "title", label: "Title", placeholder: "Wholesale buyers can download open lots as CSV" },
    { name: "prUrl", label: "Pull request URL", placeholder: "https://github.com/…/pull/8" },
    { name: "branch", label: "Branch", placeholder: "agent/ABC-101-…" },
  ];
  return (
    <details className="card text-sm">
      <summary className="cursor-pointer font-medium">Track an agent pull request opened outside the console</summary>
      <form action={action} className="mt-3 grid gap-3 sm:grid-cols-2">
        {fields.map((f) => (
          <div key={f.name}>
            <label htmlFor={`track-${f.name}`} className="label">
              {f.label}
            </label>
            <input id={`track-${f.name}`} name={f.name} className="field" placeholder={f.placeholder} required />
          </div>
        ))}
        <div className="sm:col-span-2 space-y-2">
          {state.error ? (
            <p role="alert" className="text-danger">
              {state.error}
            </p>
          ) : null}
          <button type="submit" className="btn" disabled={pending}>
            Track it
          </button>
        </div>
      </form>
    </details>
  );
}
