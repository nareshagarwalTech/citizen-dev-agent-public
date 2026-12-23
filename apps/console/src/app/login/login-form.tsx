"use client";

import { useSearchParams } from "next/navigation";
import { useActionState } from "react";
import { signInAction } from "./actions";

export function LoginForm() {
  const [state, action, pending] = useActionState(signInAction, {} as { error?: string });
  const next = useSearchParams().get("next") ?? "";
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="next" value={next} />
      <div>
        <label htmlFor="name" className="label">
          Your name
        </label>
        <input id="name" name="name" className="field" autoComplete="name" required />
      </div>
      <div>
        <label htmlFor="passcode" className="label">
          Passcode
        </label>
        <input id="passcode" name="passcode" type="password" className="field" autoComplete="current-password" required />
      </div>
      {state.error ? (
        <p role="alert" className="text-sm text-danger">
          {state.error}
        </p>
      ) : null}
      <button type="submit" className="btn w-full" disabled={pending}>
        {pending ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}
