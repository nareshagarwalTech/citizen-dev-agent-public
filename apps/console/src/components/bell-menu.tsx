"use client";

import { Bell, CheckCheck, ChevronRight, MessageSquareText } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { Inbox } from "@/server/inbox";

const ago = (iso: string) => {
  const mins = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  return mins < 60 ? `${mins}m` : mins < 1440 ? `${Math.round(mins / 60)}h` : `${Math.round(mins / 1440)}d`;
};

/** The bell: how much is waiting for the acting persona, and a short list to jump straight to it. */
export function BellMenu({ inbox, name, align = "left" }: { inbox: Inbox; name: string; align?: "left" | "right" }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const total = inbox.items.length + inbox.feedback;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onClick = (e: MouseEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onClick);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onClick);
    };
  }, [open]);

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="relative inline-flex size-11 items-center justify-center rounded-lg lg:size-9 text-muted hover:bg-foreground/[0.05] hover:text-foreground"
        aria-label={total ? `${total} waiting for you` : "Nothing waiting for you"}
        aria-expanded={open}
        aria-haspopup="true"
        data-testid="bell"
      >
        <Bell size={18} aria-hidden="true" className={total ? "motion-safe:animate-[bell-ring_1.2s_ease-in-out_1]" : ""} />
        {total ? (
          <span className="absolute right-0.5 top-0.5 min-w-4 rounded-full bg-danger px-1 text-center text-[10px] font-semibold leading-4 text-brand-contrast ring-2 ring-surface" aria-hidden="true">
            {total > 9 ? "9+" : total}
          </span>
        ) : null}
      </button>
      {open ? (
        <div
          className={`absolute top-full z-50 mt-2 w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-line bg-surface shadow-[0_16px_48px_rgb(16_24_40/0.16)] ${align === "left" ? "left-0" : "right-0"}`}
          role="region"
          aria-label="Waiting for you"
          onClick={(e) => (e.target as HTMLElement).closest("a") && setOpen(false)}
        >
          <div className="border-b border-line px-4 py-3">
            <p className="text-sm font-semibold">Waiting for you</p>
            <p className="text-xs text-muted">{total ? `${total} thing${total === 1 ? "" : "s"} for ${name}` : `${name}, you're all caught up`}</p>
          </div>
          {total ? (
            <ul className="max-h-80 divide-y divide-line overflow-y-auto">
              {inbox.feedback ? (
                <li>
                  <Link href="/feedback" className="flex items-start gap-3 px-4 py-3 text-sm hover:bg-background">
                    <MessageSquareText size={16} className="mt-0.5 shrink-0 text-brand" aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">
                        {inbox.feedback} customer feedback group{inbox.feedback === 1 ? "" : "s"}
                      </span>
                      <span className="block text-xs text-muted">Turn into a request or dismiss</span>
                    </span>
                  </Link>
                </li>
              ) : null}
              {inbox.items.slice(0, 8).map((i) => (
                <li key={i.id}>
                  <Link href={`/requests/${i.id}`} className="flex items-start gap-3 px-4 py-3 text-sm hover:bg-background">
                    <span className="mt-1.5 size-2 shrink-0 rounded-full bg-brand" aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">
                        {i.key ? <span className="mr-1 font-mono text-xs text-muted">{i.key}</span> : null}
                        {i.title}
                      </span>
                      <span className="block text-xs text-muted">{i.todo}</span>
                    </span>
                    <span className="shrink-0 text-[11px] tabular-nums text-muted">{ago(i.since)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="flex items-center gap-2 px-4 py-6 text-sm text-muted">
              <CheckCheck size={16} className="text-ok" aria-hidden="true" /> Nothing needs you right now.
            </p>
          )}
          <Link href="/queue" className="flex items-center justify-between border-t border-line px-4 py-2.5 text-sm font-medium text-brand hover:bg-background">
            Open my queue <ChevronRight size={15} aria-hidden="true" />
          </Link>
        </div>
      ) : null}
    </div>
  );
}
