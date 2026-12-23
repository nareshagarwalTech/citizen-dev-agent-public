import { HELP, helpText } from "@/lib/metric-help";
import { Shield, ShieldAlert, ShieldCheck } from "lucide-react";
import { StatusIcon } from "./stage-icon";


const REQUEST_LABELS: Record<string, { label: string; tone: "muted" | "brand" | "ok" | "warn" | "danger" }> = {
  drafting: { label: "Claude drafting story", tone: "brand" },
  questions: { label: "Needs answers", tone: "warn" },
  preview: { label: "Check the preview", tone: "warn" },
  story_review: { label: "Story review", tone: "brand" },
  tech_review: { label: "Tech review", tone: "brand" },
  ready: { label: "Ready for Claude", tone: "ok" },
  building: { label: "Claude building", tone: "brand" },
  code_review: { label: "Code review", tone: "brand" },
  qa: { label: "In QA", tone: "brand" },
  uat: { label: "In UAT", tone: "brand" },
  ready_to_merge: { label: "Ready to merge", tone: "ok" },
  done: { label: "Done", tone: "ok" },
  escalated: { label: "Handed to a person", tone: "warn" },
  build_questions: { label: "Claude has questions", tone: "warn" },
  rejected: { label: "Rejected", tone: "muted" },
  discarded: { label: "Discarded", tone: "muted" },
  failed: { label: "Failed", tone: "danger" },
  // run statuses
  queued: { label: "Queued", tone: "muted" },
  running: { label: "Running", tone: "brand" },
  pr_opened: { label: "PR opened", tone: "ok" },
  blocked: { label: "Blocked", tone: "warn" },
  needs_clarification: { label: "Needs clarification", tone: "warn" },
  dry_run: { label: "Dry run", tone: "muted" },
};

const TONE = {
  muted: "text-muted",
  brand: "text-brand border-brand/40",
  ok: "text-ok border-ok/40",
  warn: "text-warn border-warn/40",
  danger: "text-danger border-danger/40",
};

const TINT = {
  muted: "",
  brand: "bg-brand/5",
  ok: "bg-ok/5",
  warn: "bg-warn/5",
  danger: "bg-danger/5",
};

export function StatusPill({ status }: { status: string }) {
  const s = REQUEST_LABELS[status] ?? { label: status, tone: "muted" as const };
  return (
    <span className={`pill gap-1.5 ${TONE[s.tone]} ${TINT[s.tone]}`} data-status={status}>
      <StatusIcon status={status} size={12} />
      {s.label}
    </span>
  );
}

/** The risk tier. Its title carries how the tier is decided (and, given `why`, this request's reason) for hover anywhere, links included. */
export function RiskPill({ tier, why }: { tier: "low" | "medium" | "high"; why?: string }) {
  const tone = tier === "high" ? "danger" : tier === "medium" ? "warn" : "ok";
  const Icon = tier === "high" ? ShieldAlert : tier === "medium" ? Shield : ShieldCheck;
  return (
    <span className={`pill gap-1 ${TONE[tone]} ${TINT[tone]}`} title={helpText(HELP.risk, why)}>
      <Icon size={12} aria-hidden="true" />
      Risk: {tier}
    </span>
  );
}

export function money(usd: number): string {
  return `$${usd.toFixed(usd < 1 ? 3 : 2)}`;
}

const dateFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Chicago" });
export function when(d: Date): string {
  return dateFormat.format(d);
}
