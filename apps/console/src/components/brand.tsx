import { useId } from "react";

/**
 * Citizen Dev brand: a speech bubble (someone asks in plain words) holding a check (it ships). Drawn inline so it
 * follows the theme and needs no image request.
 */
export function LogoMark({ size = 32, className = "" }: { size?: number; className?: string }) {
  // Each copy needs its own gradient id: the sidebar's copy is hidden on phones, and a url(#id) pointing into a hidden
  // SVG paints nothing.
  const id = `cd-mark-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" className={className} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="32" y2="32" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#6366f1" />
          <stop offset="1" stopColor="#9333ea" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="9" fill={`url(#${id})`} />
      <path
        d="M9.5 9h13a2.5 2.5 0 0 1 2.5 2.5v7a2.5 2.5 0 0 1-2.5 2.5H15l-4.2 3.3a.6.6 0 0 1-1-.5V21h-.3A2.5 2.5 0 0 1 7 18.5v-7A2.5 2.5 0 0 1 9.5 9Z"
        fill="none"
        stroke="#fff"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path d="m12.2 15.1 2.4 2.4 5-5" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Wordmark({ compact = false }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <LogoMark size={compact ? 28 : 32} />
      <span className="leading-tight">
        <span className="block text-[15px] font-semibold tracking-tight">
          Citizen <span className="brand-text">Dev</span>
        </span>
        {compact ? null : <span className="block text-[11px] text-muted">Request to release · ABC Co</span>}
      </span>
    </span>
  );
}
