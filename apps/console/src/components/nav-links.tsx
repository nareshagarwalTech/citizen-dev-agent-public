"use client";

import {
  BookOpen,
  Bot,
  FlaskConical,
  Inbox,
  KanbanSquare,
  Layers,
  Map as MapIcon,
  MessageSquareText,
  Play,
  Receipt,
  Route,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { Role } from "@/lib/personas";

type NavItem = { href: string; label: string; icon: LucideIcon; hint: string; roles?: Role[]; badge?: "queue" | "feedback" };

const BUILDERS: Role[] = ["product_owner", "tech_lead", "developer", "qa"];

/**
 * Delivery work first, then the pages that explain how it works. Each role sees what it works with (no `roles` = everyone);
 * pages stay reachable by URL, the menu just stays short. Ask is the floating button, New request the sidebar's main button.
 */
export const NAV_GROUPS: Array<{ label: string; items: NavItem[] }> = [
  {
    label: "Work",
    items: [
      { href: "/", label: "Board", icon: KanbanSquare, hint: "Every request by stage" },
      { href: "/queue", label: "My queue", icon: Inbox, hint: "Waiting for you", badge: "queue" },
      { href: "/feedback", label: "Feedback", icon: MessageSquareText, hint: "From customers", roles: ["product_owner"], badge: "feedback" },
      { href: "/runs", label: "Runs", icon: Play, hint: "Claude building code", roles: BUILDERS },
    ],
  },
  {
    label: "Under the hood",
    items: [
      { href: "/under-the-hood", label: "Follow a request", icon: Route, hint: "What each agent saw, did and scored", roles: ["admin"] },
      { href: "/blueprint", label: "Blueprint", icon: MapIcon, hint: "How it fits together", roles: BUILDERS },
      { href: "/kb", label: "Knowledge", icon: BookOpen, hint: "What grounds the agents" },
      { href: "/evals", label: "Evals", icon: FlaskConical, hint: "Quality, with numbers", roles: BUILDERS },
      { href: "/agents", label: "Agent catalog", icon: Bot, hint: "What each agent does and its guardrails", roles: ["product_owner", "tech_lead", "developer"] },
      { href: "/llm-calls", label: "LLM calls", icon: Receipt, hint: "Tokens and cost", roles: ["product_owner", "tech_lead", "developer"] },
      { href: "/security", label: "Security", icon: ShieldCheck, hint: "Controls and attacks", roles: ["tech_lead", "developer"] },
      { href: "/architecture", label: "Architecture", icon: Layers, hint: "Every step and agent, now and in production", roles: ["admin"] },
    ],
  },
];

/** The menu for a role (null while it is not known yet: only what everyone sees). The platform admin sees every page. */
export function navFor(role: Role | null) {
  const sees = (i: NavItem) => !i.roles || role === "admin" || (role !== null && i.roles.includes(role));
  return NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter(sees) })).filter((g) => g.items.length);
}

export function isActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/" || (pathname.startsWith("/requests/") && pathname !== "/requests/new");
  if (href === "/requests/new") return pathname === "/requests/new" || pathname === "/intake";
  return pathname === href || pathname.startsWith(`${href}/`);
}

type Counts = { queue: number; feedback: number };

/** Sidebar navigation for the acting role, with the current page marked and counts of what's waiting. */
export function NavLinks({ role, counts }: { role: Role | null; counts: Counts }) {
  return <NavList pathname={usePathname()} role={role} counts={counts} />;
}

/** The same links with nothing marked: shown while the current URL and role are not known yet (prerendering). */
export function StaticNavLinks() {
  return <NavList pathname={null} role={null} counts={{ queue: 0, feedback: 0 }} />;
}

function NavList({ pathname, role, counts }: { pathname: string | null; role: Role | null; counts: Counts }) {
  return (
    <div className="space-y-6">
      {navFor(role).map((group) => (
        <div key={group.label}>
          <p className="px-3 pb-1.5 text-[11px] font-medium uppercase tracking-wider text-muted group-data-[collapsed=true]/side:sr-only">{group.label}</p>
          <ul className="space-y-0.5 text-sm">
            {group.items.map((item) => {
              const active = pathname !== null && isActive(pathname, item.href);
              const count = item.badge ? counts[item.badge] : 0;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    title={`${item.label}: ${item.hint}${count ? ` (${count} waiting)` : ""}`}
                    aria-current={active ? "page" : undefined}
                    className={`group relative flex items-center gap-2.5 rounded-lg px-3 py-2 transition-colors max-lg:min-h-11 group-data-[collapsed=true]/side:justify-center group-data-[collapsed=true]/side:px-0 ${
                      active ? "bg-brand/10 font-medium text-brand" : "text-muted hover:bg-foreground/[0.04] hover:text-foreground"
                    }`}
                  >
                    {active ? <span className="absolute inset-y-1.5 left-0 w-0.5 rounded-full bg-brand" aria-hidden="true" /> : null}
                    <item.icon size={17} aria-hidden="true" className={`shrink-0 ${active ? "" : "text-muted group-hover:text-foreground"}`} />
                    <span className="flex-1 group-data-[collapsed=true]/side:sr-only">{item.label}</span>
                    {count ? (
                      <span
                        className="min-w-5 rounded-full bg-brand px-1.5 text-center text-[11px] font-semibold leading-5 text-brand-contrast group-data-[collapsed=true]/side:absolute group-data-[collapsed=true]/side:right-1 group-data-[collapsed=true]/side:top-0.5 group-data-[collapsed=true]/side:min-w-4 group-data-[collapsed=true]/side:px-1 group-data-[collapsed=true]/side:text-[10px] group-data-[collapsed=true]/side:leading-4"
                        aria-label={`${count} waiting`}
                      >
                        {count > 99 ? "99+" : count}
                      </span>
                    ) : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}
