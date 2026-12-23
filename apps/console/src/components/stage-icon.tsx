import {
  Ban,
  Bot,
  CircleAlert,
  CircleCheckBig,
  CircleDashed,
  ClipboardCheck,
  Compass,
  Eye,
  FlaskConical,
  GitMerge,
  GitPullRequest,
  Hammer,
  LifeBuoy,
  type LucideIcon,
  MessageCircleQuestion,
  PenLine,
  Rocket,
  UserCheck,
  Trash2,
} from "lucide-react";

/** One icon per stage of the workflow (stage ids from lib/workflow.ts STAGES and BOARD_COLUMNS). */
export const STAGE_ICON: Record<string, LucideIcon> = {
  intake: PenLine,
  preview: Eye,
  story_review: ClipboardCheck,
  tech_review: Compass,
  build: Hammer,
  code_review: GitPullRequest,
  qa: FlaskConical,
  uat: UserCheck,
  merge: GitMerge,
  done: CircleCheckBig,
  attention: LifeBuoy,
};

/** One icon per request or run status. */
export const STATUS_ICON: Record<string, LucideIcon> = {
  drafting: PenLine,
  questions: MessageCircleQuestion,
  preview: Eye,
  story_review: ClipboardCheck,
  tech_review: Compass,
  ready: Rocket,
  building: Hammer,
  code_review: GitPullRequest,
  qa: FlaskConical,
  uat: UserCheck,
  ready_to_merge: GitMerge,
  done: CircleCheckBig,
  escalated: LifeBuoy,
  build_questions: MessageCircleQuestion,
  rejected: Ban,
  discarded: Trash2,
  failed: CircleAlert,
  queued: CircleDashed,
  running: Bot,
  pr_opened: GitPullRequest,
  blocked: CircleAlert,
  needs_clarification: MessageCircleQuestion,
  dry_run: CircleDashed,
};

/** Statuses where Claude (not a person) is working right now: shown with a moving ring. */
export const BUSY_STATUSES = new Set(["drafting", "ready", "building", "queued", "running"]);

/**
 * The stage's icon. When `busy`, a ring spins around it so "Claude is working on this" is visible at a glance;
 * the ring is decorative (the status text says it too) and stops for people who prefer reduced motion.
 */
export function StageIcon({
  icon: Icon,
  busy = false,
  size = 16,
  className = "",
}: {
  icon: LucideIcon;
  busy?: boolean;
  size?: number;
  className?: string;
}) {
  return (
    <span className={`relative inline-flex shrink-0 items-center justify-center ${className}`} aria-hidden="true">
      <Icon size={size} strokeWidth={2} />
      {busy ? (
        <span
          className="absolute -inset-1 rounded-full border-2 border-current border-t-transparent opacity-60 motion-safe:animate-spin"
          data-testid="busy-ring"
        />
      ) : null}
    </span>
  );
}

export function StatusIcon({ status, size, className }: { status: string; size?: number; className?: string }) {
  return <StageIcon icon={STATUS_ICON[status] ?? CircleDashed} busy={BUSY_STATUSES.has(status)} size={size} className={className} />;
}
