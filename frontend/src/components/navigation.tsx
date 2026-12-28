"use client";

import { CalendarDays, CirclePlus, CircleUserRound, Shirt, Sparkles } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { Logo } from "@/components/brand";
import { PersonButton } from "@/components/wardrobe-gate";
import { visit } from "@/lib/came-from";
import { t } from "@/lib/i18n";

const LINKS = [
  { href: "/", get label() { return t("Today"); }, icon: Sparkles },
  { href: "/plan", get label() { return t("Plan"); }, icon: CalendarDays },
  { href: "/scan", get label() { return t("Add"); }, icon: CirclePlus },
  { href: "/closet", get label() { return t("Closet"); }, icon: Shirt },
  { href: "/settings", get label() { return t("You"); }, icon: CircleUserRound },
] as const;

/** The tab a page belongs to, or -1. A page inside one, such as /settings/weather, keeps its tab lit. */
function tabOf(pathname: string): number {
  return LINKS.findIndex(({ href }) => href === pathname || (href !== "/" && pathname.startsWith(`${href}/`)));
}

/** Each tab opens where you left it. */
function useScrollMemory(pathname: string) {
  const places = useRef(new Map<string, number>());
  const switching = useRef(false);
  useLayoutEffect(() => {
    if (!switching.current) return;
    switching.current = false;
    window.scrollTo(0, places.current.get(pathname) ?? 0);
  }, [pathname]);
  /** Whether this tap opens another page here. */
  return (event: MouseEvent, href: string): boolean => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return false;
    if (href === pathname) {
      event.preventDefault();
      window.scrollTo({ top: 0, behavior: "smooth" });
      return false;
    }
    places.current.set(pathname, window.scrollY);
    switching.current = true;
    return true;
  };
}

export function Navigation() {
  const pathname = usePathname();
  const go = useScrollMemory(pathname);
  // The highlight answers the tap, even when the page takes a moment to come from the computer.
  const [tapped, setTapped] = useState<number | null>(null);
  const [seen, setSeen] = useState(pathname);
  // Mix and match can be opened from several tabs, and belongs to the one it was opened from.
  const [home, setHome] = useState(Math.max(0, tabOf(pathname)));
  if (seen !== pathname) {
    setSeen(pathname);
    setTapped(null);
    if (tabOf(pathname) >= 0) setHome(tabOf(pathname));
  }
  const here = tapped ?? (pathname === "/create" ? home : tabOf(pathname));
  useLayoutEffect(() => visit(pathname), [pathname]);

  return (
    <header className="bar pointer-events-none fixed inset-x-0 bottom-0 z-40 px-4 pb-(--under-bar) md:pointer-events-auto md:sticky md:top-0 md:bottom-auto md:bg-canvas md:px-0 md:pb-0">
      <div className="relative mx-auto flex max-w-7xl items-center justify-between md:px-8 md:py-3">
        <Link href="/" className="group hidden min-h-11 items-center md:flex">
          <Logo />
        </Link>
        <div className="pointer-events-auto mx-auto flex w-full max-w-md items-center md:mx-0 md:w-auto md:max-w-none md:gap-3">
          <nav aria-label={t("Main")} className="relative grid w-full grid-cols-5 rounded-full bg-bar p-1.5 shadow-[0_0.75rem_2rem_rgb(38_13_19/0.3)] md:w-[34rem] md:shadow-none">
            {here >= 0 && (
              <span
                aria-hidden
                className="absolute inset-y-1.5 left-1.5 w-[calc((100%-0.75rem)/5)] rounded-full bg-bar-on transition-transform duration-400 ease-[cubic-bezier(0.22,0.8,0.2,1)]"
                style={{ transform: `translateX(${here * 100}%)` }}
              />
            )}
            {LINKS.map(({ href, label, icon: Icon }, index) => (
              <Link
                key={href}
                href={href}
                scroll={false}
                transitionTypes={["tab"]}
                onClick={(event) => {
                  if (go(event, href)) setTapped(index);
                }}
                aria-current={href === pathname ? "page" : index === here ? "true" : undefined}
                className={`relative flex min-h-13 flex-col items-center justify-center gap-0.5 rounded-full text-xs font-semibold transition-colors duration-300 md:min-h-10 md:flex-row md:gap-2 md:text-sm ${
                  index === here ? "text-[#4d1525]" : "text-bar-ink hover:text-white"
                }`}
              >
                <Icon className="size-5 md:size-4" strokeWidth={1.9} aria-hidden />
                {label}
              </Link>
            ))}
          </nav>
          <PersonButton className="hidden md:inline-flex" />
        </div>
      </div>
    </header>
  );
}
