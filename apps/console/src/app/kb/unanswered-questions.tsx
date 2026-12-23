import { ArrowRight, CircleCheck, Lightbulb, MessageCircleQuestion } from "lucide-react";
import Link from "next/link";
import { when } from "@/components/status";
import { sectionLabel, type GapGroup } from "@/server/chat-gaps";
import { GapActions } from "./gap-actions";

/** Questions Ask couldn't answer from the knowledge base, grouped by question, with a way to fix each gap. */
export function UnansweredQuestions({ groups }: { groups: GapGroup[] }) {
  const open = groups.filter((g) => g.status === "open");
  const handled = groups.filter((g) => g.status !== "open");
  const openAsks = open.reduce((n, g) => n + g.count, 0);

  return (
    <section id="unanswered" aria-labelledby="unanswered-title" className="card scroll-mt-40 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id="unanswered-title" className="flex items-center gap-2 text-lg font-semibold">
            <MessageCircleQuestion size={20} className="text-warn" aria-hidden="true" />
            Unanswered questions
            {open.length ? (
              <span className="pill border-warn/40 bg-warn/10 text-warn" data-testid="unanswered-count">
                {open.length} open
              </span>
            ) : null}
          </h2>
          <p className="text-sm text-muted">
            When Ask can&apos;t answer a question from the knowledge base, the question lands here (personal details removed).
            Repeats are grouped. Fix the knowledge to send it to the board as a request for the missing documentation.
          </p>
        </div>
        {open.length ? (
          <span className="text-xs text-muted">
            {openAsks} {openAsks === 1 ? "ask" : "asks"} in the last 90 days
          </span>
        ) : null}
      </div>

      {open.length === 0 ? (
        <p className="flex items-center gap-2 text-sm text-muted">
          <CircleCheck size={16} className="text-ok" aria-hidden="true" />
          Nothing open. Every question in the last 90 days was answered or handled.
        </p>
      ) : (
        <ul className="space-y-3">
          {open.map((g) => (
            <li key={g.key} className="space-y-2 rounded-lg border border-line p-3" data-testid="gap">
              <div className="flex flex-wrap items-center gap-2">
                <q className="font-medium">{g.question}</q>
                <span className="pill">Asked {g.count === 1 ? "once" : `${g.count}×`}</span>
                {g.kind === "feature" ? (
                  <span className="pill gap-1 border-brand/40 text-brand">
                    <Lightbulb size={12} aria-hidden="true" /> Wants something new
                  </span>
                ) : (
                  <span className="pill border-warn/40 text-warn">Not in the knowledge</span>
                )}
                <span className="ml-auto text-xs text-muted">last {when(g.lastAt)}</span>
              </div>
              {g.variants.length ? (
                <p className="text-xs text-muted">Also asked as: {g.variants.map((v) => `“${v}”`).join(", ")}</p>
              ) : null}
              {g.featureRequest ? <p className="text-sm">{g.featureRequest}</p> : null}
              <details className="text-sm text-muted">
                <summary className="cursor-pointer">What the chat said and what it found</summary>
                <p className="mt-1">Reply: {g.answer}</p>
                <p className="mt-1">
                  Closest sections:{" "}
                  {g.nearest.length ? g.nearest.map(sectionLabel).join("; ") : "none found"}
                </p>
              </details>
              <GapActions gapKey={g.key} />
            </li>
          ))}
        </ul>
      )}

      {handled.length ? (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted">Handled ({handled.length})</summary>
          <ul className="mt-2 space-y-1.5">
            {handled.map((g) => (
              <li key={`${g.status}:${g.requestId}:${g.key}`} className="flex flex-wrap items-center gap-2">
                <q>{g.question}</q>
                <span className="text-xs text-muted">×{g.count}</span>
                {g.status === "sent" && g.requestId ? (
                  <Link href={`/requests/${g.requestId}`} className="inline-flex items-center gap-1 text-brand underline">
                    Request on the board <ArrowRight size={12} aria-hidden="true" />
                  </Link>
                ) : (
                  <span className="text-xs text-muted">dismissed by {g.dismissedBy}</span>
                )}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}
