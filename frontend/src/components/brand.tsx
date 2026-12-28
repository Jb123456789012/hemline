import { HANGER, LINE, NAME } from "@/lib/brand";
import { t } from "@/lib/i18n";

/** The hanger, in the color of the text around it. */
export function Mark({ weight = "medium", className = "" }: { weight?: keyof typeof HANGER; className?: string }) {
  return (
    <svg viewBox="0 0 100 86" fill="currentColor" className={`shrink-0 ${className}`} aria-hidden>
      <path d={HANGER[weight]} />
    </svg>
  );
}

/** The hanger and the name on one line. */
export function Logo({ className = "text-2xl" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-[0.4em] font-brand leading-none font-semibold [font-variation-settings:'opsz'_11] tracking-tight whitespace-nowrap ${className}`}>
      <Mark weight="small" className="hanger w-[1.2em] text-accent" />
      {NAME}
    </span>
  );
}

/** The hanger above the name, for the screens where the app introduces itself. */
export function Signature({ line = false, className = "" }: { line?: boolean; className?: string }) {
  return (
    <div className={`flex flex-col items-center text-center ${className}`}>
      <Mark className="hanger settle w-20 text-accent" />
      <p className="mt-4 font-brand text-4xl leading-none font-semibold tracking-tight">{NAME}</p>
      {line && <p className="mt-2.5 text-muted">{t(LINE)}</p>}
    </div>
  );
}
