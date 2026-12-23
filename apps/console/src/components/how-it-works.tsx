import { BookOpenText, FileCode2, Lightbulb, ListOrdered, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { ScreenGuide } from "@/lib/screen-guides";

/**
 * The "How this works" panel at the top of each under-the-hood screen: the steps in order, the terms a viewer meets
 * on the screen, things to try, and the files that implement it. Collapsed to one line so the screen's own content comes
 * first; a presenter opens it to walk through.
 * `live` adds facts read from the database at request time (counts, last run).
 */
export function HowItWorks({ guide, live }: { guide: ScreenGuide; live?: Array<{ label: string; value: ReactNode }> }) {
  return (
    <details className="card group border-dashed border-brand/30 bg-brand/[0.03] py-3 open:space-y-4 open:border-solid open:py-5" data-testid="how-it-works">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3">
        <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
          <BookOpenText size={17} className="shrink-0 text-brand" aria-hidden="true" />
          How this works
          <span className="hidden truncate font-normal text-muted group-open:hidden md:inline">· steps, terms and where the code is</span>
        </span>
        <span className="pill shrink-0 border-brand/30 text-brand group-open:hidden">Show</span>
        <span className="hidden text-xs text-muted group-open:inline">Hide</span>
      </summary>

      <p className="max-w-3xl text-sm">{guide.summary}</p>

      {live?.length ? (
        <dl className="flex flex-wrap gap-2 text-xs" aria-label="Live facts">
          {live.map((f) => (
            <div key={f.label} className="rounded-md border border-line bg-surface px-2.5 py-1.5">
              <dt className="text-muted">{f.label}</dt>
              <dd className="font-medium tabular-nums">{f.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr_1fr]">
        <Block icon={ListOrdered} title="Step by step">
          <ol className="space-y-2.5 text-sm">
            {guide.steps.map((s, i) => (
              <li key={s.title} className="flex gap-2.5">
                <span className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-brand text-[11px] font-semibold text-brand-contrast">
                  {i + 1}
                </span>
                <span className="min-w-0">
                  <span className="font-medium">{s.title}.</span> <span className="text-muted">{s.body}</span>
                  {s.code ? <span className="mt-0.5 block font-mono text-[11px] text-muted">{s.code}</span> : null}
                </span>
              </li>
            ))}
          </ol>
        </Block>
        <Block icon={BookOpenText} title="Terms on this screen">
          <dl className="space-y-2 text-sm">
            {guide.terms.map((t) => (
              <div key={t.term}>
                <dt className="font-medium">{t.term}</dt>
                <dd className="text-muted">{t.meaning}</dd>
              </div>
            ))}
          </dl>
        </Block>
        <div className="space-y-5">
          <Block icon={Lightbulb} title="Try this">
            <ul className="list-disc space-y-1.5 pl-4 text-sm text-muted">
              {guide.tryIt.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          </Block>
          <Block icon={FileCode2} title="Where the code is">
            <ul className="space-y-1 font-mono text-[11px] text-muted">
              {guide.code.map((c) => (
                <li key={c} className="break-all">
                  {c}
                </li>
              ))}
            </ul>
          </Block>
        </div>
      </div>
    </details>
  );
}

function Block({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children: ReactNode }) {
  return (
    <section className="min-w-0 space-y-2">
      <h2 className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-muted uppercase">
        <Icon size={14} aria-hidden="true" />
        {title}
      </h2>
      {children}
    </section>
  );
}
