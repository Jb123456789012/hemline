"use client";

import { ChevronDown, ChevronLeft, ChevronRight, LoaderCircle, X, type LucideIcon } from "lucide-react";
import Link from "next/link";
import {
  startTransition, useLayoutEffect, useRef, useState, ViewTransition,
  type ButtonHTMLAttributes, type PointerEvent, type ReactNode, type SelectHTMLAttributes,
} from "react";
import { t } from "@/lib/i18n";
import { PROVIDER_LABELS, type Provider } from "@/lib/types";
import { Picture } from "./picture";

const VARIANTS = {
  primary: "bg-accent text-accent-ink hover:brightness-115",
  secondary: "bg-tile text-ink hover:brightness-95 dark:hover:brightness-115",
  quiet: "text-muted hover:bg-tile hover:text-ink",
  danger: "bg-bad-soft text-bad hover:brightness-95",
} as const;

/** The look of a button, for a link that acts like one. */
export const buttonClass = (variant: keyof typeof VARIANTS = "secondary", className = "") =>
  `inline-flex min-h-12 items-center justify-center gap-2 rounded-full px-5 text-[0.9375rem] font-semibold whitespace-nowrap transition active:scale-[0.97] disabled:opacity-55 ${VARIANTS[variant]} ${className}`;

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: keyof typeof VARIANTS;
  busy?: boolean;
  icon?: ReactNode;
}

export function Button({ variant = "secondary", busy = false, icon, className = "", children, disabled, ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={buttonClass(variant, className)}
    >
      {busy ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  );
}

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
}

export function IconButton({ label, className = "", children, ...rest }: IconButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      {...rest}
      className={`inline-flex size-11 shrink-0 items-center justify-center rounded-full text-muted transition hover:bg-tile hover:text-ink active:scale-90 disabled:opacity-35 ${className}`}
    >
      {children}
    </button>
  );
}

interface PillProps {
  selected: boolean;
  onClick: () => void;
  children: ReactNode;
}

export function Pill({ selected, onClick, children }: PillProps) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full px-4.5 text-[0.9375rem] font-medium transition active:scale-95 ${
        selected ? "bg-accent text-accent-ink" : "bg-tile text-ink hover:brightness-95 dark:hover:brightness-115"
      }`}
    >
      {children}
    </button>
  );
}

/** A line of a menu: what it is, what state it's in, and where it leads. */
interface RowProps {
  icon: LucideIcon;
  title: string;
  detail?: ReactNode;
  tone?: "bad";
  busy?: boolean;
  disabled?: boolean;
  href?: string;
  onClick?: () => void;
  /** It opens something, instead of doing it right away. Links always do. */
  opens?: boolean;
}

export function Row({ icon: Icon, title, detail, tone, busy = false, disabled, href, onClick, opens = Boolean(href) }: RowProps) {
  const look = `flex min-h-16 w-full items-center gap-4 rounded-2xl px-3 py-2.5 text-left transition hover:bg-tile active:scale-[0.99] disabled:opacity-55 ${tone === "bad" ? "text-bad" : ""}`;
  const inside = (
    <>
      <span className={`flex size-11 shrink-0 items-center justify-center rounded-full ${tone === "bad" ? "bg-bad-soft" : "bg-accent-soft text-accent"}`}>
        {busy ? <LoaderCircle className="size-5 animate-spin" aria-hidden /> : <Icon className="size-5" strokeWidth={1.9} aria-hidden />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{title}</span>
        {detail && <span className="block text-sm text-muted">{detail}</span>}
      </span>
      {opens && <ChevronRight className="size-5 shrink-0 text-muted" aria-hidden />}
    </>
  );
  if (href) return <Link href={href} transitionTypes={["forward"]} className={look}>{inside}</Link>;
  return <button type="button" disabled={disabled || busy} aria-busy={busy || undefined} onClick={onClick} className={look}>{inside}</button>;
}

interface SwitchProps {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

export function Switch({ label, checked, onChange }: SwitchProps) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)} className="flex size-11 shrink-0 items-center justify-center">
      <span className={`flex h-6 w-10 rounded-full p-0.5 transition-colors ${checked ? "bg-accent" : "bg-line"}`}>
        <span className={`size-5 rounded-full bg-panel transition-transform ${checked ? "translate-x-4" : ""}`} />
      </span>
    </button>
  );
}

const TONES = {
  neutral: "bg-tile text-muted",
  good: "bg-good-soft text-good",
  warn: "bg-warn-soft text-warn",
  bad: "bg-bad-soft text-bad",
} as const;

export function Badge({ tone = "neutral", children, title }: { tone?: keyof typeof TONES; children: ReactNode; title?: string }) {
  return (
    <span title={title} className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium ${TONES[tone]}`}>
      {children}
    </span>
  );
}

export function ProviderBadge({ provider, model }: { provider: Provider | ""; model: string | null }) {
  if (!provider) return null;
  return <Badge title={model ?? undefined}>{t("via {provider}", { provider: PROVIDER_LABELS[provider] })}</Badge>;
}

export const inputClass =
  "min-h-12 w-full rounded-2xl border border-line bg-canvas px-4 text-base text-ink placeholder:text-muted";

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-xs text-muted">{hint}</span>}
    </label>
  );
}

export function Select({ className = "", children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className={`relative block ${className}`}>
      <select {...rest} className={`${inputClass} appearance-none truncate pr-10`}>{children}</select>
      <ChevronDown className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted" aria-hidden />
    </span>
  );
}

interface SegmentedProps<T extends string> {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  className?: string;
}

/** Two or three views of the same thing, of which one is always chosen. */
export function Segmented<T extends string>({ label, value, options, onChange, className = "" }: SegmentedProps<T>) {
  return (
    <div role="group" aria-label={label} className={`flex rounded-full bg-tile p-1 ${className}`}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          className={`min-h-10 flex-1 rounded-full px-4 text-sm font-semibold whitespace-nowrap transition ${
            option.value === value ? "bg-raised text-ink shadow-sm" : "text-muted hover:text-ink"
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** Says how things stand while it's closed, and opens to the rest. Of those with the same `group`, only one is open at a time. */
export function Fold({ title, detail, group, children }: { title: string; detail?: ReactNode; group?: string; children: ReactNode }) {
  return (
    <details
      name={group}
      className="group"
      onToggle={(event) => {
        const fold = event.currentTarget;
        if (!fold.open) return;
        // What just opened can be below the edge of the screen. When it's too long to fit, it starts at its title.
        fold.scrollIntoView({ block: fold.offsetHeight > innerHeight * 0.7 ? "start" : "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      }}
    >
      <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 rounded-3xl px-5 py-2 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{title}</span>
          {detail && <span className="block truncate text-sm text-muted group-open:hidden">{detail}</span>}
        </span>
        <ChevronDown className="size-5 shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="px-5 pt-1 pb-5">{children}</div>
    </details>
  );
}

/** A page that isn't loaded yet keeps its place, so nothing jumps. */
export function Loading({ error }: { error: string | null }) {
  return error ? <Notice tone="bad">{error}</Notice> : <div className="h-96" aria-busy />;
}

export function PageTitle({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-[2.75rem] leading-[1.05] font-medium md:text-6xl">{title}</h1>
      {children}
    </div>
  );
}

export function Notice({ tone = "warn", children }: { tone?: "warn" | "bad" | "good"; children: ReactNode }) {
  return <div className={`rounded-2xl px-4 py-3 text-sm ${TONES[tone]}`}>{children}</div>;
}

/** Leads back to the screen or step before, looking the same everywhere. */
export function BackButton({ label = t("Back"), className = "", onClick }: { label?: string; className?: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={`-ml-2 inline-flex min-h-11 items-center gap-1 pr-3 font-semibold text-accent transition active:scale-[0.97] ${className}`}>
      <ChevronLeft className="size-5" aria-hidden /> {label}
    </button>
  );
}

interface SheetProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}

let openModals = 0;

/** Opens a dialog in front of everything and keeps the page behind it still. */
export function useModal() {
  const ref = useRef<HTMLDialogElement>(null);
  // Before the screen is drawn, so a picture can travel straight to its place in the dialog.
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    openModals += 1;
    document.body.style.overflow = "hidden";
    return () => {
      openModals -= 1;
      if (openModals === 0) document.body.style.overflow = ""; // one can open another, and they can close in any order
      dialog?.close();
    };
  }, []);
  return ref;
}

/** A picture on the whole screen. Tapping it zooms in and out. */
export function Viewer({ src, alt, onClose }: { src: string; alt: string; onClose: () => void }) {
  const ref = useModal();
  const [near, setNear] = useState(false);
  const spot = useRef({ x: 0.5, y: 0.5 });

  // Zoom in on the spot that was tapped.
  useLayoutEffect(() => {
    const box = ref.current;
    if (near) box?.scrollTo(spot.current.x * box.scrollWidth - box.clientWidth / 2, spot.current.y * box.scrollHeight - box.clientHeight / 2);
  }, [near, ref]);

  return (
    <dialog
      ref={ref}
      aria-label={alt}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation(); // or React would close the sheet behind it too
        onClose();
      }}
      className="m-0 h-dvh max-h-none w-screen max-w-none overflow-auto overscroll-contain bg-black p-0"
    >
      <button
        type="button"
        aria-label={near ? t("Zoom out") : t("Zoom in")}
        onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          // The keyboard reports 0, 0, which means the middle.
          if (event.clientX || event.clientY) spot.current = { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height };
          setNear(!near);
        }}
        className={`block ${near ? "h-[250dvh] w-[250vw] cursor-zoom-out" : "size-full cursor-zoom-in"}`}
      >
        <Picture src={src} alt={alt} className="size-full object-contain" />
      </button>
      <button type="button" aria-label={t("Close")} onClick={onClose} className="fixed top-[calc(0.75rem+env(safe-area-inset-top))] right-3 flex size-11 items-center justify-center rounded-full bg-black/60 text-white">
        <X className="size-5" aria-hidden />
      </button>
    </dialog>
  );
}

/** A bottom drawer on phones, which can be swiped away, and a centered dialog on larger screens. */
export function Sheet({ title, onClose, children, wide = false }: SheetProps) {
  const ref = useModal();
  const grab = useRef<number | null>(null);
  const close = () => startTransition(onClose);

  function pull(distance: number) {
    if (ref.current) ref.current.style.transform = distance > 0 ? `translateY(${distance}px)` : "";
  }

  function letGo(event: PointerEvent, cancelled: boolean) {
    if (grab.current === null) return;
    const distance = event.clientY - grab.current;
    grab.current = null;
    if (!cancelled && distance > 110) close();
    // Closing can be refused, to ask about unsaved changes.
    requestAnimationFrame(() => pull(0));
  }

  return (
    <ViewTransition enter="sheet-in" exit="sheet-out" default="none">
      <dialog
        ref={ref}
        aria-label={title}
        onCancel={(event) => {
          event.preventDefault();
          event.stopPropagation(); // a sheet can open another one
          close();
        }}
        onClick={(event) => {
          if (event.target === ref.current) close();
        }}
        className={`sheet m-0 mt-auto max-h-[94dvh] [--look:clamp(15rem,94svh-23rem,33rem)] w-full max-w-none scroll-pt-16 scroll-pb-24 overflow-y-auto overscroll-contain rounded-t-[1.75rem] bg-canvas p-0 text-ink dark:border-t dark:border-line sm:m-auto sm:rounded-[1.75rem] sm:dark:border ${
          wide ? "sm:max-w-4xl" : "sm:max-w-lg"
        }`}
      >
        <div
          className="sticky top-0 z-10 flex touch-none items-center justify-between gap-3 bg-canvas pt-4 pr-3 pb-1 pl-5 select-none sm:touch-auto sm:pl-7"
          onPointerDown={(event) => {
            if (event.pointerType === "mouse" || (event.target as Element).closest("button")) return;
            grab.current = event.clientY;
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => grab.current !== null && pull(event.clientY - grab.current)}
          onPointerUp={(event) => letGo(event, false)}
          onPointerCancel={(event) => letGo(event, true)}
        >
          <span className="absolute top-2 left-1/2 h-1 w-9 -translate-x-1/2 rounded-full bg-line sm:hidden" aria-hidden />
          <h2 className="text-2xl leading-tight font-medium">{title}</h2>
          <IconButton label={t("Close")} onClick={close}>
            <X className="size-5" aria-hidden />
          </IconButton>
        </div>
        {/* The room at the top is for the outline of what comes first, which the title would cover. */}
        <div className="px-5 pt-1 pb-(--sheet-end) sm:px-7">{children}</div>
      </dialog>
    </ViewTransition>
  );
}

/** The main button of a sheet, which stays in view while the rest scrolls behind it. */
export function SheetFoot({ children }: { children: ReactNode }) {
  return <div className="sticky bottom-0 z-1 -mx-5 mt-2 -mb-(--sheet-end) bg-canvas px-5 pt-3 pb-(--sheet-end) sm:-mx-7 sm:px-7">{children}</div>;
}
