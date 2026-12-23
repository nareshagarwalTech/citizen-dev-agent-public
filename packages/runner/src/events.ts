import fs from "node:fs";
import type { RunEvent } from "./schemas.js";

export type EventSink = { emit: (event: RunEvent) => void; flush: () => Promise<void> };

/**
 * Writes every event to events.jsonl, prints a readable line, and (when configured) posts it to the console so the
 * live trace updates. Posting is best-effort and never blocks or fails the run.
 */
export function createEventSink(options: {
  file: string;
  runId: string;
  consoleUrl?: string;
  consoleToken?: string;
  quiet?: boolean;
}): EventSink {
  const pending: Promise<unknown>[] = [];

  return {
    emit(event) {
      fs.appendFileSync(options.file, JSON.stringify(event) + "\n");
      if (!options.quiet) process.stdout.write(formatEvent(event) + "\n");
      if (options.consoleUrl && options.consoleToken) {
        pending.push(
          fetch(`${options.consoleUrl.replace(/\/$/, "")}/api/runs/${options.runId}/events`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${options.consoleToken}` },
            body: JSON.stringify(event),
            signal: AbortSignal.timeout(5_000),
          }).catch(() => undefined),
        );
      }
    },
    async flush() {
      await Promise.allSettled(pending);
    },
  };
}

export function formatEvent(event: RunEvent): string {
  const time = event.at.slice(11, 19);
  switch (event.type) {
    case "run_started":
      return `${time} ▶ run ${event.key} on ${event.model}`;
    case "phase":
      return `${time} ━━ ${event.phase}${event.detail ? `: ${event.detail}` : ""}`;
    case "tool":
      return `${time}   ${event.subagent ? "↳ " : ""}${event.tool}${event.target ? ` ${truncate(event.target, 110)}` : ""}`;
    case "message":
      return `${time}   💬 ${truncate(event.text.replace(/\s+/g, " "), 160)}`;
    case "gate":
      return `${time}   ${event.passed ? "✅" : "❌"} ${event.name}${event.passed ? "" : `: ${truncate(event.detail.split("\n").slice(-1)[0] ?? "", 120)}`}`;
    case "run_finished":
      return `${time} ■ ${event.status} · $${event.costUsd.toFixed(2)} · ${event.turns} turns${event.prUrl ? ` · ${event.prUrl}` : ""}`;
  }
}

const truncate = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
