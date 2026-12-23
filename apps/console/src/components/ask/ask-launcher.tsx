"use client";

import { Maximize2, MessagesSquare, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { AskChat } from "./ask-chat";

/**
 * Ask, everywhere: a floating button (bottom right, or Ctrl/⌘ + J) that opens the conversation in a panel over the
 * current page, so a question never costs you your place. Hidden on the full /ask page.
 */
export function AskLauncher() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false); // keep the conversation once opened

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "j") {
        e.preventDefault();
        setOpen((o) => !o);
        setMounted(true);
      } else if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (pathname === "/ask" || pathname === "/login") return null;
  return (
    <>
      {mounted ? (
        <section
          className={`app-frame fixed inset-0 z-50 flex-col overflow-hidden bg-surface sm:inset-auto sm:bottom-24 sm:right-6 sm:h-[min(680px,calc(100vh-8rem))] sm:w-[440px] sm:rounded-2xl sm:border sm:border-line sm:shadow-[0_24px_64px_rgb(16_24_40/0.22)] ${
            open ? "ask-panel-in flex" : "hidden"
          }`}
          role="dialog"
          aria-label="Ask Claude"
          aria-hidden={!open}
          data-testid="ask-panel"
        >
          <header className="flex items-center gap-2.5 bg-gradient-to-r from-brand to-brand-2 px-4 py-3 text-white">
            <MessagesSquare size={18} aria-hidden="true" />
            <div className="min-w-0 flex-1 leading-tight">
              <p className="text-sm font-semibold">Ask Claude</p>
              <p className="text-[11px] text-white/80">Product, board and customer feedback · read-only</p>
            </div>
            <Link href="/ask" onClick={() => setOpen(false)} className="rounded-md p-1.5 text-white/90 hover:bg-white/15" aria-label="Open Ask full page" title="Open full page">
              <Maximize2 size={16} aria-hidden="true" />
            </Link>
            <button type="button" onClick={() => setOpen(false)} className="rounded-md p-1.5 text-white/90 hover:bg-white/15" aria-label="Close Ask">
              <X size={18} aria-hidden="true" />
            </button>
          </header>
          <div className="min-h-0 flex-1">
            <AskChat variant="panel" />
          </div>
        </section>
      ) : null}
      <button
        type="button"
        onClick={() => {
          setOpen((o) => !o);
          setMounted(true);
        }}
        className={`app-frame brand-mark fixed bottom-6 right-6 z-40 inline-flex size-14 items-center justify-center rounded-full text-white shadow-[0_12px_32px_rgb(79_70_229/0.45)] transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${
          open ? "max-sm:hidden" : ""
        }`}
        aria-label={open ? "Close Ask" : "Ask Claude"}
        aria-expanded={open}
        title="Ask Claude (Ctrl/⌘ + J)"
        data-testid="ask-launcher"
      >
        {open ? <X size={22} aria-hidden="true" /> : <MessagesSquare size={22} aria-hidden="true" />}
      </button>
    </>
  );
}
