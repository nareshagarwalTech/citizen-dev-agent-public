import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/** The same header on every screen: section, icon, title, one-paragraph description and the page's main actions. */
export function PageHeader({
  icon: Icon,
  section,
  title,
  children,
  actions,
}: {
  icon?: LucideIcon;
  section?: string;
  title: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div className="flex min-w-0 items-start gap-3.5">
        {Icon ? (
          <span className="mt-0.5 hidden size-10 shrink-0 items-center justify-center rounded-xl border border-brand/20 bg-brand/10 text-brand sm:inline-flex">
            <Icon size={20} aria-hidden="true" />
          </span>
        ) : null}
        <div className="min-w-0 space-y-1">
          {section ? <p className="text-xs font-medium uppercase tracking-wider text-muted">{section}</p> : null}
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          {children ? <div className="max-w-3xl text-sm text-muted">{children}</div> : null}
        </div>
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}
