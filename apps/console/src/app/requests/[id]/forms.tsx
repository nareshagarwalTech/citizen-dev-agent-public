"use client";

import { Bug, CircleCheck, CircleX, MessageCircleQuestion, PencilLine, RotateCcw, Send, ShieldCheck, Sparkles, Split, Trash2 } from "lucide-react";
import { useActionState, useState } from "react";
import { LiveSteps, useLive } from "@/components/live";
import { SubmitButton } from "@/components/processing";
import type { StoryQuestion } from "@/server/story-schema";
import { answerBuildAction, deleteAction, giveSignoffAction, qaSignoffAction, reportBugAction, requestSignoffAction, restoreAction, type FormState } from "../actions";

type ServerAction = (prev: FormState, data: FormData) => Promise<FormState>;
const noop: ServerAction = async () => ({});

function ErrorText({ state }: { state: FormState }) {
  return state.error ? (
    <p role="alert" className="text-sm text-danger">
      {state.error}
    </p>
  ) : null;
}

/**
 * Claude's questions, one numbered card each: the question, one answer box pre-filled with Claude's suggestion, and a
 * tag saying whether the answer is still Claude's suggestion or yours (with a way back to the suggestion).
 */
export function AnswerForm({ id, questions, earlier = [] }: { id: string; questions: StoryQuestion[]; earlier?: Array<{ question: string; answer: string }> }) {
  const live = useLive("answer");
  const [answers, setAnswers] = useState(() => questions.map((q) => q.suggestedDefault ?? ""));
  if (live.busy) return <LiveSteps state={live.state} title="Claude is drafting the story from your answers" doneLabel="Done. Refreshing the request…" />;
  const answered = answers.filter((a) => a.trim()).length;
  const edited = answers.filter((a, i) => a.trim() !== (questions[i].suggestedDefault ?? "").trim()).length;
  return (
    <form onSubmit={live.submit} className="space-y-4" data-testid="answer-form">
      <input type="hidden" name="id" value={id} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm">
          <MessageCircleQuestion size={16} className="text-brand" aria-hidden="true" />
          {earlier.length ? (
            <span>
              <strong>New questions.</strong> Claude read your {earlier.length} earlier answer{earlier.length === 1 ? "" : "s"} and needs{" "}
              <strong>{questions.length} more</strong> before it writes the story. Each comes with a suggested answer: keep it or change it.
            </span>
          ) : (
            <span>
              Claude has <strong>{questions.length} question{questions.length === 1 ? "" : "s"}</strong> before it writes the story. Each comes with a
              suggested answer: keep it or change it.
            </span>
          )}
        </p>
        <span className="pill border-line text-xs text-muted" aria-live="polite">
          {answered} of {questions.length} answered{edited ? ` · ${edited} edited` : ""}
        </span>
      </div>
      {earlier.length ? (
        <details className="rounded-lg border border-line bg-background px-3 py-2 text-sm" data-testid="earlier-answers">
          <summary className="cursor-pointer text-muted">Your earlier answers ({earlier.length})</summary>
          <ol className="mt-2 space-y-2">
            {earlier.map((a) => (
              <li key={a.question}>
                <p className="font-medium">{a.question}</p>
                <p className="text-muted">{a.answer}</p>
              </li>
            ))}
          </ol>
        </details>
      ) : null}
      <ol className="space-y-3">
        {questions.map((q, i) => {
          const suggestion = (q.suggestedDefault ?? "").trim();
          const isSuggestion = !!suggestion && answers[i].trim() === suggestion;
          return (
            <li key={q.question} className="rounded-xl border border-line bg-surface p-4 shadow-[0_1px_2px_rgb(16_24_40/0.04)] focus-within:border-brand/50 focus-within:ring-2 focus-within:ring-brand/15">
              <input type="hidden" name="question" value={q.question} />
              <div className="flex gap-3">
                <span className="brand-mark mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white" aria-hidden="true">
                  {i + 1}
                </span>
                <div className="min-w-0 flex-1 space-y-2.5">
                  <label htmlFor={`answer-${i}`} className="block text-[15px] font-semibold leading-snug">
                    {q.question}
                  </label>
                  <textarea
                    id={`answer-${i}`}
                    name="answer"
                    rows={2}
                    className={`field min-h-16 resize-y text-sm leading-relaxed [field-sizing:content] ${isSuggestion ? "bg-brand/[0.03]" : ""}`}
                    value={answers[i]}
                    onChange={(e) => setAnswers((a) => a.map((v, j) => (j === i ? e.target.value : v)))}
                    placeholder="Your answer (leave empty if you don't know)"
                    aria-describedby={`answer-${i}-source`}
                  />
                  <div id={`answer-${i}-source`} className="flex flex-wrap items-center gap-2 text-xs">
                    {isSuggestion ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-brand/10 px-2 py-0.5 font-medium text-brand">
                        <Sparkles size={12} aria-hidden="true" /> Claude&apos;s suggestion
                      </span>
                    ) : answers[i].trim() ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-ok/10 px-2 py-0.5 font-medium text-ok">
                        <PencilLine size={12} aria-hidden="true" /> Your answer
                      </span>
                    ) : (
                      <span className="text-muted">No answer: Claude will make a reasonable assumption and note it</span>
                    )}
                    {suggestion && !isSuggestion ? (
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 text-muted underline-offset-2 hover:text-brand hover:underline"
                        onClick={() => setAnswers((a) => a.map((v, j) => (j === i ? suggestion : v)))}
                        title={suggestion}
                      >
                        <RotateCcw size={12} aria-hidden="true" /> Use Claude&apos;s suggestion
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      <ErrorText state={{ error: live.error }} />
      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton pending={false} label={`Send ${questions.length === 1 ? "answer" : "answers"}`} icon={Send} />
        <span className="text-xs text-muted">Claude redrafts the story and the preview with these, about a minute. You can watch each step.</span>
      </div>
    </form>
  );
}

/** One decision button, optionally with a note (required notes are enforced on the server too). */
export function DecisionForm(props: {
  id: string;
  action?: ServerAction;
  /** A Claude operation streamed live (see /api/live) instead of a plain Server Action. */
  live?: { op: string; title: string };
  label: string;
  pendingLabel: string;
  primary?: boolean;
  note?: "optional" | "required";
  notePlaceholder?: string;
  /** Text the note starts with (the person edits it before submitting). */
  noteDefault?: string;
}) {
  const [actionState, action, actionPending] = useActionState(props.action ?? noop, {});
  const live = useLive(props.live?.op ?? "none");
  const noteId = `note-${props.label.replace(/\W+/g, "-").toLowerCase()}`;
  if (props.live && live.busy) return <LiveSteps state={live.state} title={props.live.title} doneLabel="Done. Refreshing the request…" />;
  const state = props.live ? { error: live.error } : actionState;
  const pending = props.live ? false : actionPending;
  return (
    <form {...(props.live ? { onSubmit: live.submit } : { action })} className="space-y-2">
      <input type="hidden" name="id" value={props.id} />
      {props.note ? (
        <div>
          <label htmlFor={noteId} className="sr-only">
            {props.label} note
          </label>
          <textarea
            id={noteId}
            name="note"
            rows={props.noteDefault ? 4 : 2}
            className="field [field-sizing:content]"
            defaultValue={props.noteDefault}
            required={props.note === "required"}
            placeholder={props.notePlaceholder ?? (props.note === "required" ? "Note (required)" : "Note (optional)")}
          />
        </div>
      ) : null}
      <SubmitButton pending={pending} label={props.label} pendingLabel={props.pendingLabel} variant={props.primary ? "primary" : "quiet"} />
      <ErrorText state={state} />
    </form>
  );
}

export function BugForm({ id, who, title = "", details = "", open = false }: { id: string; who: string; title?: string; details?: string; open?: boolean }) {
  const [state, action, pending] = useActionState(reportBugAction, {});
  return (
    <details className="text-sm" open={open || undefined}>
      <summary className="flex cursor-pointer items-center gap-2 font-medium">
        <Bug size={16} aria-hidden="true" />
        Report a bug for Claude to fix
      </summary>
      <form action={action} className="mt-3 space-y-3" key={`${title}|${details}`}>
        <input type="hidden" name="id" value={id} />
        <div>
          <label htmlFor="bug-title" className="label">
            Title
          </label>
          <input id="bug-title" name="title" className="field" required defaultValue={title} />
        </div>
        <div>
          <label htmlFor="bug-details" className="label">
            Steps, expected and actual
          </label>
          <textarea id="bug-details" name="details" rows={4} className="field [field-sizing:content]" required defaultValue={details} />
        </div>
        <ErrorText state={state} />
        <SubmitButton pending={pending} label={`Report as ${who} and let Claude fix it`} pendingLabel="Handing it to Claude…" icon={Bug} />
      </form>
    </details>
  );
}

/**
 * QA's test sheet: pass or fail each acceptance criterion on the preview. Sign-off needs every criterion passed (the
 * results go into the sign-off note); any failure opens a bug report with the failing criteria filled in.
 */
export function QaChecklist({ id, who, criteria }: { id: string; who: string; criteria: string[] }) {
  const [results, setResults] = useState<Array<"pass" | "fail" | null>>(() => criteria.map(() => null));
  const [state, action, pending] = useActionState(qaSignoffAction, {});
  const failed = criteria.map((c, i) => ({ c, i })).filter(({ i }) => results[i] === "fail");
  const done = results.filter(Boolean).length;
  const allPass = done === criteria.length && !failed.length;
  const set = (i: number, v: "pass" | "fail") => setResults((r) => r.map((x, j) => (j === i ? (x === v ? null : v) : x)));
  const note = criteria.map((c, i) => `AC${i + 1} ${results[i] === "pass" ? "passed" : results[i] === "fail" ? "FAILED" : "not tested"}`).join(", ");
  return (
    <div className="space-y-3" data-testid="qa-checklist">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-medium">Test each acceptance criterion on the preview</p>
        <span className="pill text-xs tabular-nums">
          {done} of {criteria.length} tested{failed.length ? ` · ${failed.length} failed` : ""}
        </span>
      </div>
      <ol className="space-y-2">
        {criteria.map((c, i) => (
          <li key={c} className={`rounded-lg border p-2.5 text-sm ${results[i] === "pass" ? "border-ok/40 bg-ok/[0.04]" : results[i] === "fail" ? "border-danger/40 bg-danger/[0.04]" : "border-line"}`}>
            <p className="flex gap-2">
              <span className="font-mono text-xs text-muted">AC{i + 1}</span>
              <span>{c}</span>
            </p>
            <div className="mt-2 flex gap-2" role="group" aria-label={`AC${i + 1} result`}>
              <button type="button" aria-pressed={results[i] === "pass"} onClick={() => set(i, "pass")} className={`btn-quiet px-2.5 py-1 text-xs ${results[i] === "pass" ? "border-ok text-ok" : ""}`}>
                <CircleCheck size={14} aria-hidden="true" /> Pass
              </button>
              <button type="button" aria-pressed={results[i] === "fail"} onClick={() => set(i, "fail")} className={`btn-quiet px-2.5 py-1 text-xs ${results[i] === "fail" ? "border-danger text-danger" : ""}`}>
                <CircleX size={14} aria-hidden="true" /> Fail
              </button>
            </div>
          </li>
        ))}
      </ol>
      {failed.length ? (
        <BugForm
          id={id}
          who={who}
          open
          title={failed.length === 1 ? `AC${failed[0].i + 1} fails on the preview` : `${failed.map((f) => `AC${f.i + 1}`).join(", ")} fail on the preview`}
          details={failed.map((f) => `AC${f.i + 1}: ${f.c}\nWhat happened: `).join("\n\n")}
        />
      ) : (
        <form action={action} className="space-y-2">
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="note" value={`QA results: ${note}.`} />
          <SubmitButton pending={pending} label="QA passed: send to UAT" pendingLabel="Signing off…" disabled={!allPass} />
          {!allPass ? <p className="text-xs text-muted">Mark every criterion Pass to sign off. A Fail opens a bug report for Claude.</p> : null}
          <ErrorText state={state} />
        </form>
      )}
    </div>
  );
}

/** Tech review: ask another person to sign off the plan before approving it (e.g. a privacy or data decision). */
export function SignoffRequestForm({ id, people, question }: { id: string; people: Array<{ name: string; label: string }>; question: string }) {
  const [state, action, pending] = useActionState(requestSignoffAction, {});
  return (
    <details className="text-sm">
      <summary className="flex cursor-pointer items-center gap-2 font-medium">
        <ShieldCheck size={16} aria-hidden="true" /> Ask someone to sign off first
      </summary>
      <form action={action} className="mt-3 space-y-3">
        <input type="hidden" name="id" value={id} />
        <div>
          <label htmlFor="signoff-to" className="label">
            Who signs off
          </label>
          <select id="signoff-to" name="to" className="field" defaultValue={people[0]?.name}>
            {people.map((p) => (
              <option key={p.name} value={p.name}>
                {p.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="signoff-question" className="label">
            What they are signing off
          </label>
          <textarea id="signoff-question" name="note" rows={3} className="field [field-sizing:content]" required defaultValue={question} />
        </div>
        <p className="text-xs text-muted">It goes to their queue and bell. You can approve the plan once they answer.</p>
        <ErrorText state={state} />
        <SubmitButton pending={pending} label="Ask for sign-off" pendingLabel="Asking…" icon={ShieldCheck} variant="quiet" />
      </form>
    </details>
  );
}

/** The person asked signs off the plan, or declines with a reason. */
export function SignoffAnswerForm({ id }: { id: string }) {
  const [state, action, pending] = useActionState(giveSignoffAction, {});
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="id" value={id} />
      <label htmlFor="signoff-note" className="sr-only">
        Note
      </label>
      <textarea id="signoff-note" name="note" rows={2} className="field" placeholder="Note (required if you decline)" />
      <div className="flex flex-wrap gap-2">
        <button type="submit" name="decision" value="approved" className="btn" disabled={pending}>
          <ShieldCheck size={16} aria-hidden="true" /> Sign off
        </button>
        <button type="submit" name="decision" value="declined" className="btn-quiet text-danger" disabled={pending}>
          <CircleX size={16} aria-hidden="true" /> Decline
        </button>
      </div>
      <ErrorText state={state} />
    </form>
  );
}

/** Delete a story at any stage. Two steps, so a stray tap can't remove it. */
export function DeleteButton({ id, hasPr, merged }: { id: string; hasPr: boolean; merged: boolean }) {
  const [state, action, pending] = useActionState(deleteAction, {});
  const [confirming, setConfirming] = useState(false);
  if (!confirming) {
    return (
      <button type="button" className="btn-quiet text-danger" onClick={() => setConfirming(true)}>
        <Trash2 size={15} aria-hidden="true" /> Delete story
      </button>
    );
  }
  return (
    <form action={action} className="w-full space-y-2 rounded-md border border-danger/40 bg-danger/5 p-3 text-sm" data-testid="delete-confirm">
      <input type="hidden" name="id" value={id} />
      <p className="font-medium text-danger">Delete this story?</p>
      <p className="text-muted">
        It leaves the board and everyone&apos;s queue. You can restore it from Deleted stories, under the board.
        {merged ? " The code that was already merged stays live." : hasPr ? " Its pull request stays open in GitHub." : ""}
      </p>
      <label htmlFor="delete-note" className="sr-only">
        Reason (optional)
      </label>
      <input id="delete-note" name="note" className="field" placeholder="Reason (optional), e.g. duplicate" />
      <ErrorText state={state} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn bg-danger" disabled={pending} aria-busy={pending}>
          <Trash2 size={15} aria-hidden="true" /> {pending ? "Deleting…" : "Yes, delete it"}
        </button>
        <button type="button" className="btn-quiet" onClick={() => setConfirming(false)} disabled={pending}>
          Keep it
        </button>
      </div>
    </form>
  );
}

/** Puts a deleted story back at the stage it was in. */
export function RestoreButton({ id }: { id: string }) {
  const [state, action, pending] = useActionState(restoreAction, {});
  return (
    <form action={action} className="space-y-1">
      <input type="hidden" name="id" value={id} />
      <button type="submit" className="btn-quiet" disabled={pending} aria-busy={pending}>
        <RotateCcw size={15} aria-hidden="true" /> {pending ? "Restoring…" : "Restore"}
      </button>
      <ErrorText state={state} />
    </form>
  );
}

/** Turn the request into the smaller requests Claude suggested (each is drafted in parallel). */
export function SplitButton({ id, count }: { id: string; count: number }) {
  const live = useLive("split");
  if (live.busy) return <LiveSteps state={live.state} title={`Claude is drafting ${count} smaller stories in parallel`} doneLabel="Done. Opening the first one…" />;
  return (
    <form onSubmit={live.submit} className="space-y-2">
      <input type="hidden" name="id" value={id} />
      <SubmitButton pending={false} label={`Split into these ${count} requests`} icon={Split} />
      <ErrorText state={{ error: live.error }} />
    </form>
  );
}

/** Claude's questions on a build, one answer box each. Submitting starts the build with the answers. */
export function BuildQuestionsForm({ id, questions }: { id: string; questions: string[] }) {
  const [state, action, pending] = useActionState(answerBuildAction, {});
  const [answers, setAnswers] = useState(() => questions.map(() => ""));
  const answered = answers.filter((a) => a.trim()).length;
  return (
    <form action={action} className="space-y-4" data-testid="build-questions-form">
      <input type="hidden" name="id" value={id} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm">
          <MessageCircleQuestion size={16} className="text-brand" aria-hidden="true" />
          <span>
            Claude needs <strong>{questions.length === 1 ? "one answer" : `${questions.length} answers`}</strong> before it builds. Your answers are kept with
            the request and sent with every build.
          </span>
        </p>
        <span className="pill border-line text-xs text-muted" aria-live="polite">
          {answered} of {questions.length} answered
        </span>
      </div>
      <ol className="space-y-3">
        {questions.map((q, i) => (
          <li key={i} className="space-y-1.5">
            <input type="hidden" name={`question_${i}`} value={q} />
            <label htmlFor={`build-answer-${i}`} className="block text-sm font-medium">
              {i + 1}. {q}
            </label>
            <textarea
              id={`build-answer-${i}`}
              name={`answer_${i}`}
              rows={2}
              required
              className="field [field-sizing:content]"
              placeholder="Your answer"
              value={answers[i]}
              onChange={(e) => setAnswers((a) => a.map((v, j) => (j === i ? e.target.value : v)))}
            />
          </li>
        ))}
      </ol>
      <SubmitButton pending={pending} label="Send answers and build" pendingLabel="Starting Claude…" variant="primary" />
      <ErrorText state={state} />
    </form>
  );
}
