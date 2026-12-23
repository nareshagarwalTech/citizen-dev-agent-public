"use client";

import { ChevronDown, FilePlus2, Loader2, Plus, Send, Sparkles } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AskMessageRow, AskProposal } from "@/db/schema";
import { LiveSteps, StepList, useElapsed, useLive, type LiveState } from "@/components/live";
import { when } from "@/components/status";

export type ChatMessage = Omit<AskMessageRow, "at"> & { at: string };
type Thread = { id: string; title: string };

export const ASK_EXAMPLES = [
  "How is a trade-in quote priced?",
  "What's waiting on QA, and is anything late?",
  "What are customers asking for most this month?",
  "Draft a request to email customers their quote",
];

const STORAGE_KEY = "citizen-dev.ask.thread";

/**
 * Ask, as a conversation: used by the floating panel on every page and by the full /ask page. Each answer streams
 * in token by token, with Claude's steps (which lookups it makes, what they found, tokens and cost) shown live above it.
 */
export function AskChat({ variant, initialThread = null }: { variant: "panel" | "page"; initialThread?: string | null }) {
  const [threads, setThreads] = useState<Thread[]>([]);
  const [threadId, setThreadId] = useState<string | null>(initialThread);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [missing, setMissing] = useState(false);
  const [asked, setAsked] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);

  const load = useCallback(async (id: string | null) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/ask${id ? `?t=${id}` : ""}`, { cache: "no-store" });
      if (!res.ok) return;
      const body = (await res.json()) as { threads: Thread[]; messages: ChatMessage[]; missing: boolean };
      setThreads(body.threads);
      setMessages(body.messages);
      setMissing(body.missing);
    } finally {
      setLoading(false);
    }
  }, []);

  // The panel remembers the open conversation across pages; the page takes it from the URL.
  useEffect(() => {
    const id = variant === "panel" ? (initialThread ?? localStorage.getItem(STORAGE_KEY)) : initialThread;
    // localStorage only exists after mount, so the panel's remembered conversation is read here.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setThreadId(id);
    void load(id);
  }, [variant, initialThread, load]);

  const choose = (id: string | null) => {
    setThreadId(id);
    setMessages([]);
    if (variant === "panel") {
      if (id) localStorage.setItem(STORAGE_KEY, id);
      else localStorage.removeItem(STORAGE_KEY);
    } else {
      window.history.replaceState(null, "", id ? `/ask?t=${id}` : "/ask");
    }
    void load(id);
  };

  const live = useLive("ask", {
    onDone: (result) => {
      const { threadId: id, message } = result.data as { threadId: string; message: ChatMessage };
      setMessages((m) => [...m, { id: -Date.now(), threadId: id, role: "user", content: asked, trace: null, costUsd: 0, at: new Date().toISOString() }, message]);
      setAsked("");
      if (id !== threadId) {
        setThreadId(id);
        if (variant === "panel") localStorage.setItem(STORAGE_KEY, id);
        else window.history.replaceState(null, "", `/ask?t=${id}`);
      }
      void fetch("/api/ask", { cache: "no-store" })
        .then((r) => r.json())
        .then((b: { threads: Thread[] }) => setThreads(b.threads))
        .catch(() => undefined);
    },
  });
  const { reset } = live;
  const running = live.state.status === "running";
  useEffect(() => {
    if (live.state.status === "done") reset();
  }, [live.state.status, reset]);

  // Keep the newest text in view while it streams.
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [messages.length, live.state.answer, live.state.steps.length]);

  const send = (question: string) => {
    const q = question.trim();
    if (!q || running) return;
    setAsked(q);
    const form = new FormData();
    form.set("question", q);
    if (threadId) form.set("thread", threadId);
    if (box.current) box.current.value = "";
    void live.run(form);
  };

  const conversation = (
    <div className={`space-y-4 ${variant === "panel" ? "min-h-0 flex-1 overflow-y-auto px-4 py-4" : ""}`} data-testid="ask-messages">
      {missing ? (
        <p role="alert" className="text-sm text-danger">
          That conversation isn&apos;t available.
        </p>
      ) : null}
      {!messages.length && !running && !loading ? <Welcome onPick={send} /> : null}
      {loading && !messages.length ? <p className="text-sm text-muted">Loading…</p> : null}
      <ol className="space-y-4">
        {messages.map((m) => (
          <Message key={m.id} m={m} />
        ))}
        {live.state.status !== "idle" ? (
          <>
            <li className="ml-auto max-w-[85%] rounded-2xl rounded-br-md bg-brand/10 px-3 py-2 text-sm" data-testid="ask-question">
              {asked}
            </li>
            <LiveAnswer state={live.state} />
          </>
        ) : null}
      </ol>
      <div ref={end} />
    </div>
  );

  const composer = (
    <form
      className={variant === "panel" ? "border-t border-line bg-surface p-3" : "space-y-2"}
      onSubmit={(e) => {
        e.preventDefault();
        send(box.current?.value ?? "");
      }}
    >
      <label htmlFor={`ask-question-${variant}`} className={variant === "panel" ? "sr-only" : "label"}>
        {threadId ? "Follow-up question" : "Your question"}
      </label>
      <div className="relative">
        <textarea
          ref={box}
          id={`ask-question-${variant}`}
          name="question"
          rows={variant === "panel" ? 2 : 3}
          maxLength={2000}
          required
          disabled={running}
          className="field resize-none pr-12"
          placeholder={threadId ? "Ask a follow-up…" : "Ask about the product, the board or customer feedback…"}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
        />
        <button type="submit" className="btn absolute bottom-2 right-2 px-2.5 py-1.5" disabled={running} aria-label="Ask" aria-busy={running}>
          {running ? <Loader2 size={15} className="motion-safe:animate-spin" aria-hidden="true" /> : <Send size={15} aria-hidden="true" />}
        </button>
      </div>
      {live.error && live.state.status === "error" ? null : (
        <p className="mt-1 text-[11px] text-muted">Read-only lookups with citations. Enter to send, Shift+Enter for a new line.</p>
      )}
    </form>
  );

  if (variant === "panel") {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex items-center gap-2 border-b border-line px-3 py-2">
          <ThreadPicker threads={threads} threadId={threadId} onChoose={choose} />
          <button type="button" className="btn-quiet px-2 py-1 text-xs" onClick={() => choose(null)} disabled={running}>
            <Plus size={14} aria-hidden="true" /> New
          </button>
        </div>
        {conversation}
        {composer}
      </div>
    );
  }
  return (
    <div className="grid gap-6 lg:grid-cols-[14rem_1fr]">
      <aside className="space-y-2" aria-label="Your conversations">
        <button type="button" className="btn w-full" onClick={() => choose(null)} disabled={running}>
          <Plus size={15} aria-hidden="true" /> New conversation
        </button>
        <ul className="space-y-1 text-sm">
          {threads.map((th) => (
            <li key={th.id}>
              <button
                type="button"
                onClick={() => choose(th.id)}
                aria-current={th.id === threadId ? "page" : undefined}
                className={`block w-full truncate rounded-md px-2 py-1.5 text-left ${th.id === threadId ? "bg-brand/10 font-medium text-brand" : "text-muted hover:bg-background"}`}
                title={th.title}
              >
                {th.title}
              </button>
            </li>
          ))}
        </ul>
      </aside>
      <section className="space-y-4">
        {conversation}
        {composer}
      </section>
    </div>
  );
}

function ThreadPicker({ threads, threadId, onChoose }: { threads: Thread[]; threadId: string | null; onChoose: (id: string | null) => void }) {
  const current = threads.find((t) => t.id === threadId);
  return (
    <div className="relative min-w-0 flex-1">
      <label htmlFor="ask-thread" className="sr-only">
        Conversation
      </label>
      <select
        id="ask-thread"
        className="w-full cursor-pointer appearance-none truncate rounded-md bg-transparent py-1 pl-1 pr-6 text-sm font-medium hover:bg-background"
        value={threadId ?? ""}
        onChange={(e) => onChoose(e.target.value || null)}
        title={current?.title}
      >
        <option value="">New conversation</option>
        {threads.map((t) => (
          <option key={t.id} value={t.id}>
            {t.title}
          </option>
        ))}
      </select>
      <ChevronDown size={14} className="pointer-events-none absolute right-1 top-1/2 -translate-y-1/2 text-muted" aria-hidden="true" />
    </div>
  );
}

function Welcome({ onPick }: { onPick: (q: string) => void }) {
  return (
    <div className="space-y-3 py-2 text-sm">
      <p className="flex items-center gap-2 font-medium">
        <Sparkles size={16} className="text-brand" aria-hidden="true" /> Ask Claude
      </p>
      <p className="text-muted">
        Questions about the product, the delivery board or customer feedback. You&apos;ll see each lookup as Claude makes it, then the answer as it&apos;s
        written, with sources.
      </p>
      <ul className="flex flex-wrap gap-2">
        {ASK_EXAMPLES.map((e) => (
          <li key={e}>
            <button type="button" className="pill border-line text-left text-xs hover:border-brand hover:text-brand" onClick={() => onPick(e)}>
              {e}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The answer being written: Claude's steps (open while it works), then the text arriving token by token. */
function LiveAnswer({ state }: { state: LiveState }) {
  const running = state.status === "running";
  const elapsed = useElapsed(state.startedAt, running);
  const lookups = state.steps.filter((s) => s.kind !== "thought" && !s.label.startsWith("Claude (")).length;
  return (
    <li className="max-w-[95%] space-y-2 rounded-2xl rounded-bl-md border border-line bg-surface p-3 text-sm shadow-sm" data-testid="ask-live">
      <details open={running && !state.answer ? true : undefined} className="group rounded-lg border border-line bg-background/60 px-2.5 py-1.5">
        <summary className="flex cursor-pointer list-none items-center gap-2 text-xs text-muted">
          {running ? <Loader2 size={13} className="text-brand motion-safe:animate-spin" aria-hidden="true" /> : <Sparkles size={13} className="text-brand" aria-hidden="true" />}
          <span className="font-medium text-foreground">{running ? (state.answer ? "Writing the answer" : "Working it out") : "Done"}</span>
          <span>
            · {lookups} lookup{lookups === 1 ? "" : "s"} · {elapsed.toFixed(0)}s
          </span>
          <ChevronDown size={13} className="ml-auto transition-transform group-open:rotate-180" aria-hidden="true" />
        </summary>
        <div className="pb-1 pt-2">
          <StepList state={state} />
        </div>
      </details>
      {state.answer ? (
        <div aria-live="polite">
          <AnswerText text={state.answer} caret={running} />
        </div>
      ) : null}
      {state.error ? (
        <p role="alert" className="text-sm text-danger">
          {state.error}
        </p>
      ) : null}
    </li>
  );
}

/**
 * Renders an answer: **bold**, "- " bullets and [kb:id] citations (also lists like [kb:a, kb:b]) as small tags. Plain
 * React text, never HTML, so nothing in a model answer can inject markup.
 */
export function AnswerText({ text, caret = false }: { text: string; caret?: boolean }) {
  const lines = text.split("\n");
  return (
    <div className="space-y-1.5 leading-relaxed">
      {lines.map((line, i) => {
        const last = i === lines.length - 1;
        const bullet = /^\s*[-*•]\s+/.test(line);
        const body = bullet ? line.replace(/^\s*[-*•]\s+/, "") : line;
        if (!body.trim() && !last) return <div key={i} className="h-1" aria-hidden="true" />;
        return (
          <p key={i} className={bullet ? "relative pl-4 before:absolute before:left-1 before:top-[0.6em] before:size-1.5 before:rounded-full before:bg-brand/50" : ""}>
            <Inline text={body} />
            {last && caret ? <span className="live-caret" aria-hidden="true" /> : null}
          </p>
        );
      })}
    </div>
  );
}

function Inline({ text }: { text: string }) {
  const parts = text.split(/(\[kb:[^\]]+\]|\*\*[^*\n]+\*\*|`[^`\n]+`)/g);
  return (
    <>
      {parts.map((p, i) => {
        if (p.startsWith("[kb:")) {
          const ids = p
            .slice(1, -1)
            .split(/,\s*/)
            .map((x) => x.replace(/^kb:/, "").trim())
            .filter(Boolean);
          return ids.map((id) => (
            <span key={`${i}-${id}`} className="mx-0.5 rounded bg-brand/10 px-1 font-mono text-[11px] text-brand" title="Knowledge base section">
              {id}
            </span>
          ));
        }
        if (/^\*\*.+\*\*$/.test(p)) return <strong key={i}>{p.slice(2, -2)}</strong>;
        if (/^`.+`$/.test(p)) return <code key={i} className="rounded bg-background px-1 font-mono text-[12px]">{p.slice(1, -1)}</code>;
        return <span key={i}>{p}</span>;
      })}
    </>
  );
}

function Message({ m }: { m: ChatMessage }) {
  if (m.role === "user") {
    return (
      <li className="ml-auto max-w-[85%] rounded-2xl rounded-br-md bg-brand/10 px-3 py-2 text-sm" data-testid="ask-question">
        {m.content}
      </li>
    );
  }
  const trace = m.trace;
  return (
    <li className="max-w-[95%] space-y-2.5 rounded-2xl rounded-bl-md border border-line bg-surface p-3 text-sm shadow-sm" data-testid="ask-answer">
      {trace?.tools.length ? (
        <details className="group rounded-lg border border-line bg-background/60 px-2.5 py-1.5 text-xs text-muted">
          <summary className="flex cursor-pointer list-none items-center gap-2">
            <Sparkles size={13} className="text-brand" aria-hidden="true" />
            What Claude looked at · {trace.tools.length} lookup{trace.tools.length === 1 ? "" : "s"}
            <ChevronDown size={13} className="ml-auto transition-transform group-open:rotate-180" aria-hidden="true" />
          </summary>
          <ol className="mt-1.5 list-decimal space-y-0.5 pb-1 pl-5">
            {trace.tools.map((t, i) => (
              <li key={i}>
                <span className="font-mono">{t.name}</span> · {t.note}
              </li>
            ))}
          </ol>
        </details>
      ) : null}
      <AnswerText text={m.content} />
      {trace?.proposal ? <ProposalCard messageId={m.id} proposal={trace.proposal} /> : null}
      {trace?.sources.length ? (
        <div className="flex flex-wrap gap-1.5 text-xs">
          {trace.sources.map((s) =>
            s.href ? (
              <Link key={`${s.kind}:${s.id}`} href={s.href} className="pill border-line text-brand hover:underline">
                {s.label}
              </Link>
            ) : (
              <span key={`${s.kind}:${s.id}`} className="pill border-line text-muted" title={s.id}>
                {s.label}
              </span>
            ),
          )}
        </div>
      ) : null}
      <p className="text-[11px] text-muted">
        ${m.costUsd.toFixed(4)} · {when(new Date(m.at))}
      </p>
    </li>
  );
}

/** A proposed request. Nothing exists until a person clicks Create request; then the story agent drafts it, live. */
function ProposalCard({ messageId, proposal }: { messageId: number; proposal: AskProposal }) {
  const live = useLive("ask-create");
  if (live.busy) return <LiveSteps state={live.state} title="Claude is drafting the story for this request" doneLabel="Story drafted. Opening the request…" compact />;
  return (
    <div className="space-y-2 rounded-lg border border-brand/40 bg-brand/5 p-3" data-testid="ask-proposal">
      <p className="text-xs font-medium uppercase tracking-wide text-brand">Proposed request</p>
      <p className="whitespace-pre-line">{proposal.text}</p>
      {proposal.reason ? <p className="text-xs text-muted">{proposal.reason}</p> : null}
      {proposal.createdRequestId ? (
        <p className="text-sm">
          Created:{" "}
          <Link href={`/requests/${proposal.createdRequestId}`} className="text-brand hover:underline">
            open the request
          </Link>
        </p>
      ) : (
        <form onSubmit={live.submit}>
          <input type="hidden" name="message" value={messageId} />
          <button type="submit" className="btn">
            <FilePlus2 size={16} aria-hidden="true" /> Create request
          </button>
        </form>
      )}
      {live.error ? (
        <p role="alert" className="text-sm text-danger">
          {live.error}
        </p>
      ) : null}
    </div>
  );
}
