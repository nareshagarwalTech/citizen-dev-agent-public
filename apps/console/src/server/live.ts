import { AsyncLocalStorage } from "node:async_hooks";
import { costOf, type Usage } from "./llm";

/**
 * Live progress: what Claude is doing, streamed to the browser while it happens. Server code calls `step()` and
 * `emit()` anywhere in a request's call tree; the streaming endpoint (/api/live/[op]) collects the events through
 * AsyncLocalStorage and writes them out as NDJSON. With no listener (tests, evals, webhooks) every call is a no-op.
 */
export type LiveEvent =
  // A unit of work: started, finished (with a short detail such as tokens and cost) or failed.
  | { type: "step"; id: string; label: string; status: "running" | "done" | "failed"; detail?: string; kind?: "thought" }
  // Text a model is writing for a step, as it arrives (structured output shows as JSON).
  | { type: "delta"; id: string; text: string }
  // Ask: tokens of the answer itself.
  | { type: "answer"; text: string }
  // Ask: the tokens so far were Claude thinking aloud before a lookup, not the answer.
  | { type: "answer_reset" }
  | { type: "done"; redirect?: string; data?: unknown }
  | { type: "error"; message: string };

type Listener = { send: (e: LiveEvent) => void; prefix: string };

const store = new AsyncLocalStorage<Listener>();
let seq = 0;

export function emit(event: LiveEvent): void {
  store.getStore()?.send(event);
}

export function isLive(): boolean {
  return store.getStore() !== undefined;
}

/** Runs `fn` with `send` receiving every event emitted inside it, however deep. */
export function runLive<T>(send: (e: LiveEvent) => void, fn: () => Promise<T>): Promise<T> {
  return store.run({ send, prefix: "" }, fn);
}

/** Labels steps inside `fn` with a prefix, e.g. "Part 2 of 3 · ", so parallel work stays readable. */
export function withPrefix<T>(prefix: string, fn: () => Promise<T>): Promise<T> {
  const current = store.getStore();
  if (!current) return fn();
  return store.run({ ...current, prefix: current.prefix + prefix }, fn);
}

/** A step that is already finished, e.g. a note or a quick check. */
export function note(label: string, detail?: string, kind?: "thought"): void {
  const l = store.getStore();
  if (l) l.send({ type: "step", id: `s${++seq}`, label: l.prefix + label, status: "done", detail, kind });
}

/** Wraps work in a step: running → done (with `detail(result)`) or failed. Errors are rethrown unchanged. */
export async function step<T>(label: string, fn: (id: string) => Promise<T>, detail?: (result: T) => string | undefined): Promise<T> {
  const l = store.getStore();
  if (!l) return fn("");
  const id = `s${++seq}`;
  const full = l.prefix + label;
  l.send({ type: "step", id, label: full, status: "running" });
  try {
    const result = await fn(id);
    l.send({ type: "step", id, label: full, status: "done", detail: detail?.(result) });
    return result;
  } catch (error) {
    l.send({ type: "step", id, label: full, status: "failed", detail: error instanceof Error ? error.message.slice(0, 200) : undefined });
    throw error;
  }
}

/** Forwards a model stream's text to the browser as deltas of step `id`. */
export function pipeText<S extends { on(event: "text", listener: (text: string) => void): unknown }>(stream: S, id: string): S {
  if (id && isLive()) stream.on("text", (text: string) => emit({ type: "delta", id, text }));
  return stream;
}

const MODEL_NAMES: Record<string, string> = { "claude-sonnet-5-5": "Sonnet 5.5", "claude-haiku-5-5": "Haiku 5.5", "claude-opus-5-5": "Opus 5.5" };

export function modelName(model: string): string {
  return MODEL_NAMES[model] ?? model;
}

/** "Sonnet 5.5 · 3,120 in · 840 out · $0.0146 · 12.4s" */
export function callDetail(model: string, usage: Usage, startedAt: number): string {
  const n = (v: number) => v.toLocaleString("en-US");
  const input = usage.input_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);
  const cached = usage.cache_read_input_tokens ? ` (${n(usage.cache_read_input_tokens)} cached)` : "";
  return `${modelName(model)} · ${n(input)} in${cached} · ${n(usage.output_tokens)} out · $${costOf(model, usage).toFixed(4)} · ${((Date.now() - startedAt) / 1000).toFixed(1)}s`;
}
