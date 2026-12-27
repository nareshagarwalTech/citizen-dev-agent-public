/** The promise, in one line. Used wherever the product introduces itself. */
export const TAGLINE = "Ideas become projects. Bugs get fixed.";

/**
 * Citizen Dev brand mark: an open "C" (Citizen) with a spark arriving in the gap, for the idea or bug someone brings.
 * Flat colours, so it stays sharp at 16px and prints. The same drawing is in app/icon.svg and the PNG app icons.
 */
export function LogoMark({ size = 32, className = "" }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" className={`shrink-0 ${className}`} aria-hidden="true" focusable="false">
      <rect width="32" height="32" rx="8" fill="var(--mark)" />
      <path d="M23.73 18.07A8 8 0 1 1 13.93 8.27" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" />
      <circle cx="21.7" cy="10.3" r="3.2" fill="var(--spark)" />
    </svg>
  );
}

export function Wordmark({ compact = false }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <LogoMark size={compact ? 28 : 32} />
      <span className="leading-tight">
        <span className="block whitespace-nowrap font-display text-[17px] font-bold tracking-tight">Citizen Dev</span>
        {compact ? null : <span className="block text-[11px] text-muted">Idea to shipped</span>}
      </span>
    </span>
  );
}
