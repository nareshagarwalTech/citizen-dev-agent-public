"use client";

import {
  ImageUp,
  Send,
  Maximize2,
  MessageSquareText,
  Minimize2,
  Monitor,
  PencilLine,
  Smartphone,
  Tablet,
  ThumbsUp,
  type LucideIcon,
} from "lucide-react";
import { useActionState, useEffect, useRef, useState } from "react";
import { LiveSteps, useLive } from "@/components/live";
import { SubmitButton } from "@/components/processing";
import { acceptPreviewAction, type FormState } from "../actions";

const WIDTHS: Array<{ id: string; label: string; icon: LucideIcon; px?: number }> = [
  { id: "desktop", label: "Desktop", icon: Monitor },
  { id: "tablet", label: "Tablet", icon: Tablet, px: 768 },
  { id: "phone", label: "Phone", icon: Smartphone, px: 390 },
];

/**
 * The mockup in a fully sandboxed frame (sandbox="" : no scripts, forms, network or same-origin), with a device
 * width switch and an expand toggle so the requester can look at it the way they will use it.
 */
export function MockupViewer({ html, title }: { html: string; title: string }) {
  const [width, setWidth] = useState("desktop");
  const [tall, setTall] = useState(false);
  const px = WIDTHS.find((w) => w.id === width)?.px;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label="Preview width" className="inline-flex rounded-md border border-line bg-surface p-0.5">
          {WIDTHS.map((w) => (
            <button
              key={w.id}
              type="button"
              onClick={() => setWidth(w.id)}
              aria-pressed={width === w.id}
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs ${
                width === w.id ? "bg-brand text-brand-contrast" : "text-muted hover:text-foreground"
              }`}
            >
              <w.icon size={14} aria-hidden="true" />
              {w.label}
            </button>
          ))}
        </div>
        <button type="button" className="btn-quiet text-xs" onClick={() => setTall((t) => !t)} aria-pressed={tall}>
          {tall ? <Minimize2 size={14} aria-hidden="true" /> : <Maximize2 size={14} aria-hidden="true" />}
          {tall ? "Shorter" : "Taller"}
        </button>
      </div>
      <div className="flex justify-center rounded-lg border border-line bg-background p-2">
        <iframe
          title={`Preview: ${title}`}
          sandbox=""
          srcDoc={html}
          style={px ? { width: px } : undefined}
          className={`w-full max-w-full rounded-md border border-line bg-white shadow-sm transition-[width,height] duration-300 ${
            tall ? "h-[900px]" : "h-[520px]"
          }`}
        />
      </div>
    </div>
  );
}

type Mode = "feedback" | "edit" | "redraw";

const MODES: Array<{ id: Mode; label: string; icon: LucideIcon; hint: string }> = [
  { id: "feedback", label: "Change something", icon: MessageSquareText, hint: "Claude redrafts the story and the preview from your note." },
  { id: "edit", label: "Edit my request", icon: PencilLine, hint: "Rewrite what you asked for and send it again. Claude starts the story fresh." },
  { id: "redraw", label: "Redraw the picture only", icon: ImageUp, hint: "The story is right but the picture is off: same story, new preview." },
];

const QUICK_FEEDBACK = [
  "Put it at the top of the page",
  "Keep it simpler",
  "Show it as a table",
  "Use clearer labels",
  "It should also work on a phone",
];

const FIXES_EVENT = "cda:preview-fixes";

/** In Claude's advice at Preview: turns its fixes into a "Change something" note for Claude, ready to edit and send. */
export function SendFixesButton({ fixes }: { fixes: string[] }) {
  const note = `Before I accept the preview, please fix these:\n${fixes.map((f) => `- ${f}`).join("\n")}`;
  return (
    <button
      type="button"
      className="btn mt-3 text-sm"
      onClick={() => window.dispatchEvent(new CustomEvent(FIXES_EVENT, { detail: note }))}
      title="Opens “Change something” below with these fixes filled in. You can edit them before sending."
    >
      <Send size={15} aria-hidden="true" /> Send these fixes to Claude
    </button>
  );
}

/** The requester's move on the Preview step: accept, or one of three easy ways to change and resend. */
export function PreviewActions({ id, requestText, screenTitle }: { id: string; requestText: string; screenTitle: string }) {
  const [mode, setMode] = useState<Mode | null>(null);
  const [accept, acceptAction, accepting] = useActionState(acceptPreviewAction, {});
  const revise = useLive("revise-preview");
  const root = useRef<HTMLDivElement>(null);
  const edit = useLive("edit-request");
  const redraw = useLive("redraw-preview");
  const [feedback, setFeedback] = useState("");
  const [text, setText] = useState(requestText);
  // "Send these fixes to Claude" in Claude's advice opens "Change something" with the fixes filled in.
  useEffect(() => {
    const onFixes = (e: Event) => {
      setMode("feedback");
      setFeedback((e as CustomEvent<string>).detail);
      requestAnimationFrame(() => {
        root.current?.scrollIntoView({ behavior: "smooth", block: "start" });
        document.getElementById("preview-feedback")?.focus();
      });
    };
    window.addEventListener(FIXES_EVENT, onFixes);
    return () => window.removeEventListener(FIXES_EVENT, onFixes);
  }, []);

  const busy = revise.busy ? revise : edit.busy ? edit : redraw.busy ? redraw : null;
  if (busy) {
    return (
      <LiveSteps
        state={busy.state}
        title={busy === redraw ? `Redrawing ${screenTitle}` : "Claude is redrafting the story and the preview"}
        doneLabel="Done. Refreshing the preview…"
      />
    );
  }

  return (
    <div ref={root} className="scroll-mt-24 space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <form action={acceptAction}>
          <input type="hidden" name="id" value={id} />
          <SubmitButton pending={accepting} label="Looks right: send for approval" icon={ThumbsUp} />
        </form>
        <span className="text-xs text-muted">or</span>
        <div role="group" aria-label="Change and resend" className="flex flex-wrap gap-2">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              className={`btn-quiet ${mode === m.id ? "border-brand text-brand" : ""}`}
              aria-expanded={mode === m.id}
              aria-controls={`resend-${m.id}`}
              onClick={() => setMode(mode === m.id ? null : m.id)}
            >
              <m.icon size={16} aria-hidden="true" />
              {m.label}
            </button>
          ))}
        </div>
      </div>
      <Err state={accept} />

      {mode ? (
        <div id={`resend-${mode}`} className="rounded-lg border border-brand/30 bg-brand/5 p-4">
          <p className="mb-3 text-xs text-muted">{MODES.find((m) => m.id === mode)!.hint}</p>
          {mode === "feedback" ? (
            <form onSubmit={revise.submit} className="space-y-3">
              <input type="hidden" name="id" value={id} />
              <label htmlFor="preview-feedback" className="label">
                What should be different?
              </label>
              <textarea
                id="preview-feedback"
                name="note"
                rows={3}
                className="field"
                required
                minLength={5}
                value={feedback}
                onChange={(e) => setFeedback(e.target.value)}
                placeholder="e.g. Show the totals above the table, not below it"
              />
              <div className="flex flex-wrap gap-1.5" aria-label="Quick feedback">
                {QUICK_FEEDBACK.map((q) => (
                  <button
                    key={q}
                    type="button"
                    className="rounded-full border border-line bg-surface px-2.5 py-1 text-xs hover:border-brand hover:text-brand"
                    onClick={() => setFeedback((f) => (f.trim() ? `${f.trim()}. ${q}` : q))}
                  >
                    + {q}
                  </button>
                ))}
              </div>
              <Err state={{ error: revise.error }} />
              <SubmitButton pending={false} label="Send to Claude" icon={MessageSquareText} />
            </form>
          ) : mode === "edit" ? (
            <form onSubmit={edit.submit} className="space-y-3">
              <input type="hidden" name="id" value={id} />
              <label htmlFor="edit-request" className="label">
                Your request
              </label>
              <textarea id="edit-request" name="text" rows={5} className="field" required value={text} onChange={(e) => setText(e.target.value)} />
              <Err state={{ error: edit.error }} />
              <div className="flex flex-wrap items-center gap-2">
                <SubmitButton pending={false} label="Resend request" icon={PencilLine} />
                {text !== requestText ? (
                  <button type="button" className="btn-quiet text-xs" onClick={() => setText(requestText)}>
                    Undo my changes
                  </button>
                ) : null}
              </div>
            </form>
          ) : (
            <form onSubmit={redraw.submit} className="space-y-3">
              <input type="hidden" name="id" value={id} />
              <label htmlFor="redraw-hint" className="label">
                Anything to keep in mind? <span className="font-normal text-muted">(optional)</span>
              </label>
              <input id="redraw-hint" name="note" className="field" placeholder="e.g. Use the same colours as the rest of the page" />
              <Err state={{ error: redraw.error }} />
              <SubmitButton pending={false} label="Redraw preview" icon={ImageUp} />
            </form>
          )}
        </div>
      ) : null}
    </div>
  );
}

/** While Claude is asking questions: rewrite the request instead of answering, and resend it. */
export function EditRequestDisclosure({ id, requestText }: { id: string; requestText: string }) {
  const live = useLive("edit-request");
  const [text, setText] = useState(requestText);
  if (live.busy) return <LiveSteps state={live.state} title="Claude is drafting from your edited request" doneLabel="Done. Refreshing the request…" />;
  return (
    <details className="rounded-lg border border-line p-3 text-sm">
      <summary className="flex cursor-pointer items-center gap-2 font-medium">
        <PencilLine size={16} aria-hidden="true" />
        Rather reword your request? Edit and resend it
      </summary>
      <form onSubmit={live.submit} className="mt-3 space-y-3">
        <input type="hidden" name="id" value={id} />
        <label htmlFor="edit-request-q" className="sr-only">
          Your request
        </label>
        <textarea id="edit-request-q" name="text" rows={4} className="field" required value={text} onChange={(e) => setText(e.target.value)} />
        <Err state={{ error: live.error }} />
        <SubmitButton pending={false} label="Resend request" icon={PencilLine} />
      </form>
    </details>
  );
}

function Err({ state }: { state: FormState }) {
  return state.error ? (
    <p role="alert" className="text-sm text-danger">
      {state.error}
    </p>
  ) : null;
}
