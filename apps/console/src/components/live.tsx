"use client";

import { Check, CircleAlert, Loader2, Sparkles } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { LiveEvent } from "@/server/live";

export type LiveStep = { id: string; label: string; status: "running" | "done" | "failed"; detail?: string; kind?: "thought" };
export type LiveState = {
  status: "idle" | "running" | "done" | "error";
  steps: LiveStep[];
  /** Text each step's model has written so far. */
  output: Record<string, string>;
  /** Ask: the answer as it streams. */
  answer: string;
  error?: string;
  startedAt?: number;
};
type Done = Extract<LiveEvent, { type: "done" }>;

const IDLE: LiveState = { status: "idle", steps: [], output: {}, answer: "" };

function reduce(s: LiveState, e: LiveEvent): LiveState {
  switch (e.type) {
    case "step": {
      const i = s.steps.findIndex((x) => x.id === e.id);
      const next: LiveStep = { id: e.id, label: e.label, status: e.status, detail: e.detail, kind: e.kind };
      return { ...s, steps: i === -1 ? [...s.steps, next] : s.steps.map((x, j) => (j === i ? next : x)) };
    }
    case "delta":
      return { ...s, output: { ...s.output, [e.id]: (s.output[e.id] ?? "") + e.text } };
    case "answer":
      return { ...s, answer: s.answer + e.text };
    case "answer_reset":
      return { ...s, answer: "" };
    case "done":
      return { ...s, status: "done", steps: s.steps.map((x) => (x.status === "running" ? { ...x, status: "done" } : x)) };
    case "error":
      return { ...s, status: "error", error: e.message, steps: s.steps.map((x) => (x.status === "running" ? { ...x, status: "failed" } : x)) };
  }
}

/**
 * Runs one Claude operation through /api/live/<op> and follows it live: every step, the model's output as it is
 * written and, for Ask, the answer token by token. When it finishes it opens `redirect`, or calls `onDone`.
 */
export function useLive(op: string, opts: { onDone?: (result: Done) => void } = {}) {
  const router = useRouter();
  const [state, setState] = useState<LiveState>(IDLE);
  const onDone = useRef(opts.onDone);
  useEffect(() => {
    onDone.current = opts.onDone;
  });

  const run = useCallback(
    async (form: FormData) => {
      setState({ ...IDLE, status: "running", startedAt: Date.now() });
      const fail = (message: string) => setState((s) => reduce(s, { type: "error", message }));
      let response: Response;
      try {
        response = await fetch(`/api/live/${op}`, { method: "POST", body: form });
      } catch {
        return fail("Couldn't reach the console. Check your connection and try again.");
      }
      if (!response.ok || !response.body) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        return fail(body.error ?? "Claude couldn't start. Please try again.");
      }
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      let finished: Done | null = null;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += value;
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          const events = lines.filter((l) => l.trim()).map((l) => JSON.parse(l) as LiveEvent);
          for (const e of events) if (e.type === "done") finished = e;
          if (events.length) setState((s) => events.reduce(reduce, s));
        }
      } catch {
        // fall through: reported below
      }
      if (!finished) {
        setState((s) => (s.status === "error" ? s : reduce(s, { type: "error", message: "The connection closed before Claude finished. Refresh to see whether it was saved." })));
        return;
      }
      if (onDone.current) return onDone.current(finished);
      if (finished.redirect) {
        if (finished.redirect === window.location.pathname) router.refresh();
        else router.push(finished.redirect);
      }
    },
    [op, router],
  );

  const submit = useCallback(
    (e: { preventDefault(): void; currentTarget: HTMLFormElement }) => {
      e.preventDefault();
      void run(new FormData(e.currentTarget));
    },
    [run],
  );

  const reset = useCallback(() => setState(IDLE), []);
  return { state, run, submit, reset, busy: state.status === "running" || state.status === "done", error: state.error };
}

/** Seconds since `startedAt`, ticking while `running`. */
export function useElapsed(startedAt: number | undefined, running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [running]);
  return startedAt ? Math.max(0, (now - startedAt) / 1000) : 0;
}

/**
 * Claude-style "what's happening": each step as it starts and finishes, with what it found, the tokens and cost, and
 * the model's own output scrolling in while it writes.
 */
export function LiveSteps({ state, title, doneLabel = "Done. Opening it now…", compact = false }: { state: LiveState; title: string; doneLabel?: string; compact?: boolean }) {
  const running = state.status === "running";
  const elapsed = useElapsed(state.startedAt, running);
  return (
    <div className={`live card space-y-3 border-brand/40 ${compact ? "p-3" : ""}`} role="status" aria-live="polite" data-testid="live-steps">
      <div className="flex items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-sm font-medium text-brand">
          {running ? <Loader2 size={16} className="motion-safe:animate-spin" aria-hidden="true" /> : state.status === "error" ? <CircleAlert size={16} className="text-danger" aria-hidden="true" /> : <Check size={16} aria-hidden="true" />}
          {state.status === "done" ? doneLabel : title}
        </p>
        <span className="font-mono text-xs tabular-nums text-muted">{elapsed.toFixed(0)}s</span>
      </div>
      {state.steps.length ? <StepList state={state} /> : running ? <p className="text-sm text-muted">Starting…</p> : null}
      {state.error ? (
        <p role="alert" className="text-sm text-danger">
          {state.error}
        </p>
      ) : null}
    </div>
  );
}

export function StepList({ state }: { state: LiveState }) {
  return (
    <ol className="space-y-2 text-sm">
      {state.steps.map((s) => (
        <li key={s.id} className="space-y-1" aria-current={s.status === "running" ? "step" : undefined}>
          <div className="flex items-start gap-2">
            <StepIcon step={s} />
            <div className="min-w-0 flex-1">
              <p className={s.kind === "thought" ? "italic text-muted" : s.status === "running" ? "font-medium" : ""}>{s.label}</p>
              {s.detail ? <p className="text-xs text-muted">{s.detail}</p> : null}
            </div>
          </div>
          {s.status === "running" && state.output[s.id] ? <LiveOutput text={state.output[s.id]} /> : null}
        </li>
      ))}
    </ol>
  );
}

function StepIcon({ step }: { step: LiveStep }) {
  const base = "relative mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full border";
  if (step.kind === "thought") {
    return (
      <span className={`${base} border-brand/30 bg-brand/5 text-brand`} aria-hidden="true">
        <Sparkles size={11} />
      </span>
    );
  }
  if (step.status === "running") {
    return (
      <span className={`${base} border-brand/50 bg-brand/10`} aria-hidden="true">
        <span className="absolute -inset-0.5 rounded-full border-2 border-brand border-t-transparent motion-safe:animate-spin" />
      </span>
    );
  }
  if (step.status === "failed") {
    return (
      <span className={`${base} border-danger/40 bg-danger/10 text-danger`} aria-hidden="true">
        <CircleAlert size={11} />
      </span>
    );
  }
  return (
    <span className={`${base} border-ok/40 bg-ok/10 text-ok`} aria-hidden="true">
      <Check size={11} />
    </span>
  );
}

/** The tail of what a model is writing right now (structured agents write JSON), with a rough token count. */
function LiveOutput({ text }: { text: string }) {
  const box = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [text]);
  return (
    <div className="ml-7 overflow-hidden rounded-lg border border-line bg-background">
      <pre ref={box} className="max-h-28 overflow-y-auto whitespace-pre-wrap break-words px-3 py-2 font-mono text-[11px] leading-relaxed text-muted">
        {text.length > 2400 ? `…${text.slice(-2400)}` : text}
        <span className="live-caret" aria-hidden="true" />
      </pre>
      <p className="border-t border-line px-3 py-1 text-[10px] uppercase tracking-wide text-muted">
        Writing · about {Math.round(text.length / 4).toLocaleString("en-US")} tokens so far
      </p>
    </div>
  );
}
