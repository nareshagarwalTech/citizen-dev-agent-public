import Link from "next/link";
import { money } from "@/components/status";
import type { LlmCallTextRow } from "@/db/schema";
import { cacheWorking, costWorking, fusionWorking, type Price } from "@/lib/score-working";
import type { CallFacts } from "@/lib/trace";
import type { Hood } from "@/lib/trace-hood";
import type { RetrievalTrace } from "@/server/kb-index";

export function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 space-y-1">
      <h4 className="text-xs font-semibold uppercase tracking-wide text-muted">{title}</h4>
      {children}
    </div>
  );
}

/** Why a call has no saved text, in words. */
export function noTextReason(agent: string, saving: boolean): string {
  if (agent === "ask") return "Ask conversations are private to the person who asked, so their text isn't kept here.";
  if (!saving) return "Saving prompts is off on this deployment, so only the numbers were kept. Set SAVE_PROMPTS=1 to save the text of new calls.";
  return "The text of this call wasn't saved. It ran before saving was turned on, or it is more than 30 days old.";
}

/** A long text in its own scroll box, reachable by keyboard. */
export function TextBox({ label, text, total, tall = false }: { label: string; text: string; total?: number; tall?: boolean }) {
  return (
    <div className="space-y-1">
      <pre
        tabIndex={0}
        role="region"
        aria-label={label}
        className={`${tall ? "max-h-[32rem]" : "max-h-40"} overflow-auto whitespace-pre-wrap break-words rounded-lg border border-line bg-background p-3 font-mono text-xs`}
      >
        {text || "(empty)"}
      </pre>
      {total && total > text.length ? (
        <p className="text-xs text-muted">
          Showing the first {text.length.toLocaleString("en-US")} of {total.toLocaleString("en-US")} characters.
        </p>
      ) : null}
    </div>
  );
}

const PREVIEW = 500;

/** The start of what went in and what came back, with a link to all of it. */
export function ExchangePreview({ callId, agent, text, saving }: { callId: number; agent: string; text: LlmCallTextRow | undefined; saving: boolean }) {
  if (!text) return <p className="text-sm text-muted">{noTextReason(agent, saving)}</p>;
  return (
    <div className="space-y-2">
      <div className="grid gap-3 lg:grid-cols-2">
        <Block title="Went in">
          <TextBox label="Start of the message sent to the model" text={text.input.slice(0, PREVIEW)} total={text.chars.input} />
        </Block>
        <Block title="Came back">
          <TextBox label="Start of the model's reply" text={text.output.slice(0, PREVIEW)} total={text.chars.output} />
        </Block>
      </div>
      <Link href={`/under-the-hood/calls/${callId}`} className="btn-quiet">
        Read the full prompt and reply
      </Link>
    </div>
  );
}

const usd = (n: number) => `${n < 0 ? "-" : ""}$${Math.abs(n).toFixed(5)}`;
const count = (n: number) => n.toLocaleString("en-US");
const cell = "py-1.5 pr-3 align-top";

/** Prompt cache: what was reused on this call and what that saved. */
export function CacheDetail({ c, price }: { c: CallFacts; price: Price }) {
  const w = cacheWorking(c, price);
  const text = {
    hit: "Part of this prompt was still in Anthropic's prompt cache from an earlier call, so it was read at the lower price.",
    written: "Nothing was reused. The fixed part of the prompt was saved to the cache, and a call that starts the same way within a few minutes can read it.",
    none: "The cache wasn't used. The fixed part of the prompt may be too short to cache.",
  }[w.status];
  return (
    <div className="space-y-1 text-sm">
      <p>{text}</p>
      {w.hitShare !== null ? (
        <p className="break-words font-mono text-xs">
          {count(c.cacheReadTokens)} read ÷ {count(w.promptTokens)} prompt tokens = {(w.hitShare * 100).toFixed(1)}% from cache
        </p>
      ) : null}
      {w.status !== "none" ? (
        <p className="text-xs text-muted">
          {w.savedUsd >= 0 ? `Saved ${usd(w.savedUsd)} on this call, after the cost of writing to the cache.` : `Cost ${usd(-w.savedUsd)} extra on this call, to write to the cache.`}
        </p>
      ) : null}
      <p className="text-xs text-muted">This cache holds prompt text, not answers. The model still wrote a new reply.</p>
    </div>
  );
}

/** The call's cost, line by line. */
export function CostDetail({ c, price }: { c: CallFacts; price: Price }) {
  const w = costWorking(c, price);
  return (
    <div className="space-y-1">
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <caption className="sr-only">How this call&apos;s cost is worked out</caption>
          <thead>
            <tr>
              {["Part", "Tokens", "$ per million", "Cost"].map((h) => (
                <th key={h} scope="col" className="py-1 pr-3">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {w.lines.map((l) => (
              <tr key={l.label} className="border-t border-line">
                <td className={cell}>{l.label}</td>
                <td className={cell}>{count(l.tokens)}</td>
                <td className={cell}>{l.price}</td>
                <td className={cell}>{usd(l.usd)}</td>
              </tr>
            ))}
            <tr className="border-t border-line font-medium">
              <td className={cell} colSpan={3}>
                Total
              </td>
              <td className={cell}>{usd(w.total)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      {w.drifted ? (
        <p className="text-xs text-muted">This uses today&apos;s price table. The call was recorded at {money(c.costUsd)}, so the prices or the model&apos;s entry have changed since.</p>
      ) : null}
    </div>
  );
}

/** The knowledge search behind a call: every section that went into the prompt, with the sum behind its rank. */
export function SearchDetail({ t }: { t: RetrievalTrace }) {
  const n = (v: number | undefined, digits: number) => (v === undefined ? "–" : v.toFixed(digits));
  return (
    <div className="space-y-2 text-sm">
      <p>
        {t.stages.vector ? "Searched by keyword and by meaning (semantic search)" : "Searched by keyword only: semantic search was off for this call"}
        {t.stages.rerank ? ", then a reranking model set the final order." : "."}
      </p>
      <p className="break-words text-xs text-muted">Searched for: “{t.query.length > 240 ? `${t.query.slice(0, 240)}…` : t.query}”</p>
      {t.hits.length ? (
        <ol className="space-y-2" aria-label="Sections found, best first">
          {t.hits.map((h, i) => (
            <li key={h.id} className="rounded-lg border border-line p-2.5">
              <p className="break-words font-medium">
                {i + 1}. {h.docTitle}
                {h.heading ? <span className="font-normal text-muted"> › {h.heading}</span> : null}
              </p>
              <dl className="mt-1 grid gap-x-4 gap-y-0.5 text-xs sm:grid-cols-2">
                <Pair k="Keyword" v={h.keyword ? `#${h.keyword}${h.scores ? ` (text match ${n(h.scores.keyword, 3)})` : ""}` : "not found"} />
                {t.stages.vector ? <Pair k="Meaning" v={h.vector ? `#${h.vector}${h.scores ? ` (similarity ${n(h.scores.vector, 3)})` : ""}` : "not in the top 20"} /> : null}
                <Pair k="Combined" v={fusionWorking(h).formula} />
                {t.stages.rerank ? <Pair k="Reranked" v={`${n(h.scores?.rerank ?? h.score, 3)}, was #${h.fused}`} /> : null}
              </dl>
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-muted">Nothing matched.</p>
      )}
    </div>
  );
}

function Pair({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex gap-2">
      <dt className="w-20 shrink-0 text-muted">{k}</dt>
      <dd className="min-w-0 break-words tabular-nums">{v}</dd>
    </div>
  );
}

/** How a kind of step is built: code, payload, guards, and what production would change. */
export function HoodDetail({ h }: { h: Hood }) {
  const lists: Array<[string, string[] | undefined, boolean]> = [
    ["Code path", h.code, true],
    ["Sent over the wire", h.sent, false],
    ["Guards", h.guards, false],
    ["Change at design time (git, reviewed)", h.designTime, false],
    ["Change at run time (no code change)", h.runTime, false],
    ["In a production system", h.production, false],
  ];
  return (
    <div className="space-y-3 break-words">
      {lists.map(([title, items, mono]) =>
        items?.length ? (
          <Block key={title} title={title}>
            <ul className={`list-disc space-y-1 pl-5 ${mono ? "font-mono text-xs" : ""}`}>
              {items.map((i) => (
                <li key={i}>{i}</li>
              ))}
            </ul>
          </Block>
        ) : null,
      )}
      {h.returns ? (
        <Block title="Returns">
          <p>{h.returns}</p>
        </Block>
      ) : null}
      {h.asks?.length ? (
        <Block title="If they ask">
          <dl className="space-y-2">
            {h.asks.map((a) => (
              <div key={a.q}>
                <dt className="font-medium">{a.q}</dt>
                <dd className="text-muted">{a.a}</dd>
              </div>
            ))}
          </dl>
        </Block>
      ) : null}
    </div>
  );
}
