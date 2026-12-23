import { ChangeTip } from "@/components/change-tip";
import { CheckCircle2, CircleAlert, CircleX } from "lucide-react";
import type { ClaudeAnswer, PrebuildCheck } from "@/lib/prebuild";
import { when } from "@/components/status";

const ICON = {
  ok: <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-ok" aria-label="Passed" />,
  warn: <CircleAlert size={16} className="mt-0.5 shrink-0 text-warn" aria-label="Check" />,
  bad: <CircleX size={16} className="mt-0.5 shrink-0 text-danger" aria-label="Blocks the build" />,
};

/** What is checked before Claude starts building, and whether it all passes. Blocking items stop the button. */
export function PrebuildChecklist({ checks }: { checks: PrebuildCheck[] }) {
  if (!checks.length) return null;
  const bad = checks.filter((c) => c.tone === "bad").length;
  const warn = checks.filter((c) => c.tone === "warn").length;
  const verdict = bad
    ? { text: `${bad} ${bad === 1 ? "check blocks" : "checks block"} the build`, tone: "text-danger", border: "border-danger/50" }
    : warn
      ? { text: `Ready to build, ${warn} to look at first`, tone: "text-warn", border: "border-warn/50" }
      : { text: "All checks pass: ready to build", tone: "text-ok", border: "border-ok/50" };
  return (
    <section className={`space-y-2 rounded-lg border p-3 text-sm ${verdict.border}`} aria-label="Checks before Claude builds" data-testid="prebuild-checks">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="flex items-center gap-2 font-medium">
          Before Claude builds <ChangeTip k="prebuild" />
        </h4>
        <span className={`font-medium ${verdict.tone}`} data-testid="prebuild-verdict">
          {verdict.text}
        </span>
      </div>
      <ul className="space-y-1.5">
        {checks.map((c) => (
          <li key={c.key} className="flex gap-2" data-tone={c.tone}>
            {ICON[c.tone]}
            <span>
              <span className="font-medium">{c.label}</span>
              <span className="text-muted"> · {c.detail}</span>
            </span>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted">The console checks these again when you press the button. A red item stops the build; amber ones let it start.</p>
    </section>
  );
}

/** Claude's question from the stopped build, and what people already answered (every answer goes to every later build). */
export function ClaudeQuestion({ question, text, answers, hideStop }: { question: boolean; text: string | null; answers: ClaudeAnswer[]; hideStop?: boolean }) {
  return (
    <div className="space-y-2">
      {hideStop ? null : text ? (
        <div className="rounded-lg border border-warn/50 bg-warn/5 p-3 text-sm" data-testid="stop-reason">
          <p className="mb-1 font-medium">{question ? "Claude asked" : "Why Claude stopped"}</p>
          <p className="whitespace-pre-line">{text}</p>
        </div>
      ) : (
        <p className="text-sm">Claude stopped and handed this to a person. Read the run for why.</p>
      )}
      {answers.length ? (
        <div className="rounded-lg border border-line p-3 text-sm" data-testid="earlier-answers">
          <p className="mb-1 font-medium">Already answered (sent with every build)</p>
          <ul className="space-y-1">
            {answers.map((a, i) => (
              <li key={i}>
                <span className="text-muted">
                  {a.by} · {when(new Date(a.at))}:
                </span>{" "}
                <span className="whitespace-pre-line">{a.text}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
