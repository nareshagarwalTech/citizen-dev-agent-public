"use client";

import type { RunEvent } from "@cda/runner/schemas";
import { useEffect, useRef, useState } from "react";
import { StatusPill } from "@/components/status";

type Row = RunEvent & { id: number };
type RunState = { status: string; costUsd: number; turns: number; prUrl: string | null };

const ACTIVE = ["queued", "running"];

/** Polls the run's events every 2 seconds while it is active and renders the agent's work as it happens. */
export function LiveTrace({ runId }: { runId: string }) {
  const [events, setEvents] = useState<Row[]>([]);
  const [run, setRun] = useState<RunState | null>(null);
  const lastId = useRef(0);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const res = await fetch(`/api/runs/${runId}/events?after=${lastId.current}`, { cache: "no-store" });
        if (res.ok) {
          const body = (await res.json()) as { run: RunState; events: Row[] };
          if (stopped) return;
          if (body.events.length) {
            lastId.current = body.events[body.events.length - 1].id;
            setEvents((prev) => [...prev, ...body.events]);
          }
          setRun(body.run);
          if (!ACTIVE.includes(body.run.status)) return;
        }
      } catch {
        /* keep polling */
      }
      if (!stopped) timer = setTimeout(poll, 2_000);
    };
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [runId]);

  const tools = events.filter((e) => e.type === "tool");
  const gates = events.filter((e): e is Extract<Row, { type: "gate" }> => e.type === "gate");
  const latestGates = new Map(gates.map((g) => [g.name, g]));

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
      <section aria-label="Agent activity" className="card space-y-1 font-mono text-xs">
        {events.length === 0 ? <p className="text-muted">Waiting for the runner…</p> : null}
        <ol className="space-y-1">
          {events.map((e) => (
            <li key={e.id} className="flex gap-3">
              <span className="w-16 shrink-0 text-muted">{e.at.slice(11, 19)}</span>
              <EventLine event={e} />
            </li>
          ))}
        </ol>
      </section>
      <aside className="space-y-4 text-sm">
        <section className="card space-y-2" aria-live="polite">
          <div className="flex items-center justify-between">
            <h2 className="font-medium">Status</h2>
            {run ? <StatusPill status={run.status} /> : null}
          </div>
          <dl className="space-y-1">
            <div className="flex justify-between">
              <dt className="text-muted">Tool calls</dt>
              <dd className="tabular-nums">{tools.length}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">Cost</dt>
              <dd className="tabular-nums">{run && !ACTIVE.includes(run.status) ? `$${run.costUsd.toFixed(2)}` : "counting…"}</dd>
            </div>
          </dl>
          {run?.prUrl ? (
            <a href={run.prUrl} className="btn w-full">
              Open the pull request
            </a>
          ) : null}
        </section>
        <section className="card space-y-2">
          <h2 className="font-medium">Independent checks</h2>
          {latestGates.size === 0 ? (
            <p className="text-muted">Run after the agent finishes.</p>
          ) : (
            <ul className="space-y-1">
              {[...latestGates.values()].map((g) => (
                <li key={g.name} className="flex gap-2">
                  <span aria-hidden>{g.passed ? "✅" : "❌"}</span>
                  <span>
                    {g.name}
                    <span className="sr-only">{g.passed ? " passed" : " failed"}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </aside>
    </div>
  );
}

function EventLine({ event }: { event: Row }) {
  switch (event.type) {
    case "run_started":
      return <span className="text-brand">Run started on {event.model}</span>;
    case "phase":
      return (
        <span className="font-semibold">
          ━━ {event.phase.replace("_", " ")}
          {event.detail ? `: ${event.detail}` : ""}
        </span>
      );
    case "tool":
      return (
        <span className={event.subagent ? "pl-4 text-muted" : ""}>
          {event.subagent ? "↳ " : ""}
          <span className="text-brand">{event.tool}</span> {event.target ? <span className="break-all">{event.target}</span> : null}
        </span>
      );
    case "message":
      return <span className="whitespace-pre-wrap font-sans text-sm">💬 {event.text}</span>;
    case "gate":
      return (
        <span className={event.passed ? "text-ok" : "text-danger"}>
          {event.passed ? "✅" : "❌"} {event.name}
        </span>
      );
    case "run_finished":
      return (
        <span className="font-semibold">
          ■ {event.status} · ${event.costUsd.toFixed(2)} · {event.turns} turns
        </span>
      );
  }
}
