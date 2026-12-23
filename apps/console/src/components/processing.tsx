"use client";

import { Loader2, type LucideIcon } from "lucide-react";

/** A submit button that shows a spinner and its pending label while the form's action runs. */
export function SubmitButton({
  pending,
  label,
  pendingLabel,
  icon: Icon,
  variant = "primary",
  disabled = false,
}: {
  pending: boolean;
  label: string;
  pendingLabel?: string;
  icon?: LucideIcon;
  variant?: "primary" | "quiet";
  disabled?: boolean;
}) {
  return (
    <button type="submit" className={variant === "primary" ? "btn" : "btn-quiet"} disabled={pending || disabled} aria-busy={pending}>
      {pending ? (
        <Loader2 size={16} className="motion-safe:animate-spin" aria-hidden="true" />
      ) : Icon ? (
        <Icon size={16} aria-hidden="true" />
      ) : null}
      {pending ? (pendingLabel ?? label) : label}
    </button>
  );
}
