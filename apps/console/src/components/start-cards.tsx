import { ArrowRight, Bug, Lightbulb } from "lucide-react";
import Link from "next/link";

const STARTS = [
  { href: "/requests/new", icon: Lightbulb, title: "I have an idea", body: "Say it in your own words. Once people approve it, Claude builds it.", tint: "bg-spark text-[#1b1300]" },
  { href: "/requests/new?type=bug", icon: Bug, title: "Something is broken", body: "Say what went wrong. Once people approve, Claude finds the cause and fixes it.", tint: "bg-brand text-brand-contrast" },
];

/** The two ways in, first on the board: an idea to build or a bug to fix. People approve both before anything ships. */
export function StartCards() {
  return (
    <section aria-label="Start something" className="grid gap-3 sm:grid-cols-2" data-testid="start-cards">
      {STARTS.map((s) => (
        <Link key={s.href} href={s.href} className="card card-link group flex items-center gap-4 p-4 sm:p-5">
          <span className={`inline-flex size-11 shrink-0 items-center justify-center rounded-xl ${s.tint}`}>
            <s.icon size={22} aria-hidden="true" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-display text-lg font-bold leading-snug">{s.title}</span>
            <span className="block text-sm text-muted">{s.body}</span>
          </span>
          <ArrowRight size={18} className="shrink-0 text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-brand" aria-hidden="true" />
        </Link>
      ))}
    </section>
  );
}
