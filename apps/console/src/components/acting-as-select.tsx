"use client";

import { ChevronsUpDown } from "lucide-react";
import { useTransition } from "react";
import { switchPersonaAction } from "@/app/persona-actions";

type Option = { id: string; name: string; role: string; label: string };

const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

/** Sidebar persona card: who you are acting as, switchable from a native select (keyboard and screen-reader friendly). */
export function ActingAsSelect({ current, options }: { current: string; options: Option[] }) {
  const [pending, start] = useTransition();
  const me = options.find((o) => o.id === current) ?? options[0];
  return (
    <div
      className="relative flex items-center gap-3 rounded-xl border border-line bg-background/60 px-2.5 py-2 focus-within:ring-2 focus-within:ring-brand hover:border-brand/40 group-data-[collapsed=true]/side:justify-center group-data-[collapsed=true]/side:border-transparent group-data-[collapsed=true]/side:bg-transparent group-data-[collapsed=true]/side:px-0"
      title={`Acting as ${me.name} · ${me.role}`}
    >
      <span className="brand-mark inline-flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white" aria-hidden="true">
        {initials(me.name)}
      </span>
      <span className="min-w-0 flex-1 leading-tight group-data-[collapsed=true]/side:hidden" aria-hidden="true">
        <span className="block text-[11px] uppercase tracking-wider text-muted">{pending ? "Switching…" : "Acting as"}</span>
        <span className="block truncate text-sm font-medium">{me.name}</span>
        <span className="block truncate text-xs text-muted">{me.role}</span>
      </span>
      <ChevronsUpDown size={16} className="shrink-0 text-muted group-data-[collapsed=true]/side:hidden" aria-hidden="true" />
      <select
        key={current}
        name="persona"
        aria-label="Acting as"
        className="absolute inset-0 cursor-pointer opacity-0"
        defaultValue={current}
        disabled={pending}
        onChange={(e) => {
          const data = new FormData();
          data.set("persona", e.target.value);
          start(() => switchPersonaAction(data));
        }}
      >
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

/** "Switch to Sam" shortcut shown where the next step belongs to another role. */
export function SwitchToButton({ personaId, label }: { personaId: string; label: string }) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      className="btn-quiet"
      disabled={pending}
      onClick={() => {
        const data = new FormData();
        data.set("persona", personaId);
        start(() => switchPersonaAction(data));
      }}
    >
      {pending ? "Switching…" : label}
    </button>
  );
}
