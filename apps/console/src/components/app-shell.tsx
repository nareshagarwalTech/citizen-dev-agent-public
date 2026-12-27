"use client";

import { Menu, PanelLeftClose, PanelLeftOpen, Plus, X } from "lucide-react";
import Link from "next/link";
import { Suspense, useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { AskLauncher } from "./ask/ask-launcher";
import { LogoMark, Wordmark } from "./brand";

const COLLAPSED_KEY = "citizen-dev.sidebar.collapsed";

/**
 * The app frame: a sidebar on wide screens (collapsible to an icon rail, remembered per browser), a top bar with a
 * slide-in menu on narrow ones, and the floating Ask button everywhere. `nav`, `bell` and `persona` are server-rendered
 * for the acting persona's role. The frame never reads the URL itself (that would block prerendering). The sign-in page
 * hides the frame with CSS (see `[data-auth-page]` in globals.css).
 */
export function AppShell({ persona, nav, bell, mobileBell, children }: { persona: ReactNode; nav: ReactNode; bell: ReactNode; mobileBell: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    // Read once after mount: the server can't know it, and a brief expanded first paint is better than a mismatch.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCollapsed(localStorage.getItem(COLLAPSED_KEY) === "1");
  }, []);
  const toggle = () =>
    setCollapsed((c) => {
      localStorage.setItem(COLLAPSED_KEY, c ? "0" : "1");
      return !c;
    });

  // Following a link in the mobile menu closes it.
  const closeOnLink = (e: MouseEvent) => {
    if ((e.target as HTMLElement).closest("a")) setOpen(false);
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const sidebar = (rail: boolean, drawer = false) => (
    <div className="flex h-full flex-col gap-5 px-3 py-5">
      <div className={`flex items-center gap-1 ${rail ? "flex-col" : ""}`}>
        <Link href="/" className="min-w-0 flex-1 rounded-lg px-2 focus-visible:outline-2 focus-visible:outline-brand" aria-label="Citizen Dev home: the board">
          {rail ? <LogoMark size={32} /> : <Wordmark />}
        </Link>
        {/* In the slide-in menu the close button sits here; the bell is in the top bar behind it. */}
        {drawer ? null : bell}
      </div>
      <Link href="/requests/new" className={`btn ${rail ? "mx-auto size-10 p-0" : "mx-1 w-auto"}`} aria-label="New request" title="New request">
        <Plus size={16} aria-hidden="true" /> {rail ? null : "New request"}
      </Link>
      <nav aria-label="Main" className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        {nav}
      </nav>
      <div className="mx-1 space-y-2 border-t border-line pt-4">
        {persona}
        <button
          type="button"
          onClick={toggle}
          className={`hidden w-full items-center gap-2 rounded-lg px-2 py-1.5 text-xs text-muted hover:bg-foreground/[0.04] hover:text-foreground lg:flex ${rail ? "justify-center" : ""}`}
          aria-label={rail ? "Expand sidebar" : "Collapse sidebar"}
          aria-pressed={rail}
          title={rail ? "Expand sidebar" : "Collapse sidebar"}
        >
          {rail ? <PanelLeftOpen size={16} aria-hidden="true" /> : <PanelLeftClose size={16} aria-hidden="true" />}
          {rail ? null : "Collapse"}
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-full flex-1">
      <a href="#main" className="sr-only z-50 rounded-md bg-surface px-3 py-2 focus:not-sr-only focus:fixed focus:left-3 focus:top-3">
        Skip to content
      </a>

      <aside
        data-collapsed={collapsed}
        className={`app-frame group/side sticky top-0 hidden h-dvh shrink-0 border-r border-line bg-surface/70 backdrop-blur transition-[width] duration-200 lg:block ${collapsed ? "w-[4.5rem]" : "w-64"}`}
      >
        {sidebar(collapsed)}
      </aside>

      {open ? (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <button type="button" className="absolute inset-0 bg-black/30 backdrop-blur-[2px]" aria-label="Close menu" onClick={() => setOpen(false)} />
          <div data-collapsed="false" className="group/side absolute inset-y-0 left-0 w-72 max-w-[85vw] border-r border-line bg-surface shadow-xl" onClick={closeOnLink}>
            <button type="button" onClick={() => setOpen(false)} className="absolute right-2 top-4 z-10 inline-flex size-11 items-center justify-center rounded-md text-muted hover:bg-background" aria-label="Close menu">
              <X size={18} aria-hidden="true" />
            </button>
            {sidebar(false, true)}
          </div>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="app-frame sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-line bg-surface/80 px-4 py-2.5 backdrop-blur lg:hidden">
          <button type="button" onClick={() => setOpen(true)} className="-ml-2 inline-flex size-11 items-center justify-center rounded-md text-muted hover:bg-background" aria-label="Open menu" aria-expanded={open}>
            <Menu size={20} aria-hidden="true" />
          </button>
          <Link href="/" aria-label="Citizen Dev home: the board">
            <Wordmark compact />
          </Link>
          <div className="flex items-center gap-1">
            {mobileBell}
            <Link href="/requests/new" className="btn size-11 p-0" aria-label="New request">
              <Plus size={16} aria-hidden="true" />
            </Link>
          </div>
        </header>
        <main id="main" className="mx-auto w-full max-w-[1440px] flex-1 px-4 pb-28 pt-6 sm:px-6 lg:px-10 lg:pt-8">
          {children}
        </main>
      </div>
      <Suspense fallback={null}>
        <AskLauncher />
      </Suspense>
    </div>
  );
}
