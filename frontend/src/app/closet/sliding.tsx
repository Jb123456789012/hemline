"use client";

import { ChevronLeft, ChevronRight, Dices, LoaderCircle } from "lucide-react";
import Link from "next/link";
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cloth, fullName, itemName } from "@/components/garment";
import { useItems } from "@/components/item-provider";
import { SlidingRail, type RailHandle } from "@/components/sliding-rail";
import { buttonClass, Pill } from "@/components/ui";
import { swatch } from "@/lib/format";
import { t } from "@/lib/i18n";
import { kindOf } from "@/lib/rails";
import type { Item } from "@/lib/types";
import { Pills } from "./pills";

interface Props {
  /** In the order they hang. */
  items: Item[];
  /** The one in the middle at first. */
  start: number;
  /** The rail stopped at an item. */
  onPlace: (item: Item) => void;
  note: (item: Item) => string;
  atWork: number | null;
  arriving: boolean;
  ready: boolean;
  pills: ReactNode;
  /** There is another row above it on a phone, so it has less room. */
  low: boolean;
}

/** The closet as a closet: everything close together on one rail, by kind and then by color, to slide through. */
export function SlidingCloset({ items, start, onPlace, note, atWork, arriving, ready, pills, low }: Props) {
  const { open } = useItems();
  const rail = useRef<RailHandle>(null);
  const row = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(start); // what is in the middle now, also while it slides
  const current = items[at] ?? items[start];
  const kinds = useMemo(() => [...new Set(items.map(kindOf))], [items]);
  const kind = current ? kindOf(current) : "";
  const alike = useMemo(() => items.filter((item) => kindOf(item) === kind), [items, kind]);

  useEffect(() => setAt(start), [items, start]);

  // The pill of what is in the middle stays in view.
  useEffect(() => {
    const pill = row.current?.querySelector<HTMLElement>("[aria-pressed=true]");
    if (row.current && pill) row.current.scrollLeft = pill.offsetLeft - (row.current.clientWidth - pill.offsetWidth) / 2;
  }, [kind]);

  if (!current) return null;
  const arrow = "hidden size-11 pointer-fine:flex shrink-0 items-center justify-center rounded-full bg-white/70 transition hover:bg-white active:scale-90 disabled:opacity-35";
  return (
    <>
      <Pills ref={row}>
        {kinds.map((name) => <Pill key={name} selected={name === kind} onClick={() => rail.current?.go(items.findIndex((item) => kindOf(item) === name))}>{t(name)}</Pill>)}
        {pills}
      </Pills>
      <div className="stage relative -mx-5 mt-3 -mb-2 overflow-hidden text-[#260d13] sm:mx-0 md:-mb-12 sm:rounded-[1.75rem]" style={cloth("light blue")}>
        <div className="flex items-center gap-3 px-5 pt-3 pb-2.5 short:pt-1.5 short:pb-1 sm:px-6">
          <button type="button" onClick={() => open(current, "rail")} className="min-h-11 min-w-0 flex-1 text-left">
            <span className="block truncate font-display text-[1.375rem] leading-tight font-medium">{itemName(current)}</span>
            <span className="block truncate text-sm text-[#5f4a4e]">
              {atWork === current.id ? <><LoaderCircle className="mr-1.5 inline size-3.5 animate-spin" aria-hidden />{t("Smoothing")}</> : `${t("{place} of {n}", { place: alike.indexOf(current) + 1, n: alike.length })} · ${note(current).replace(/^Last worn/, "Worn")}`}
            </span>
          </button>
          {current.category !== "pajamas" && (
            <Link href={`/create?item=${current.id}`} transitionTypes={["forward"]} className={buttonClass("primary", "shrink-0 max-[374px]:gap-1.5 max-[374px]:px-3.5")}>
              <Dices className="size-5" aria-hidden /> {t("Make an outfit")}
            </Link>
          )}
        </div>
        <div className="relative">
          <span aria-hidden className="rod absolute inset-x-0 top-[5px] h-2" />
          <SlidingRail
            ref={rail}
            label={t("Your clothes")}
            kind="closet"
            fit={1}
            items={items}
            index={start}
            ready={ready}
            arriving={arriving}
            onPass={setAt}
            onStop={(index) => {
              const item = items[index];
              if (item) onPlace(item);
            }}
            onOpen={(item) => open(item, "rail")}
            className={`${low ? "[--above:27.25rem]" : "[--above:23.5rem] short:[--above:21.5rem] sm:[--above:27.25rem]"} h-[clamp(8rem,min(100svh-env(safe-area-inset-top)-var(--bar-top)-var(--above),97vw),40rem)] md:h-[clamp(14rem,100svh-34.25rem,40rem)] lg:h-[clamp(14rem,100svh-31rem,40rem)]`}
          />
          <span aria-hidden className="shelf block h-3" />
        </div>
        <div className="flex items-center gap-2 px-5 py-2.5 short:py-0 sm:px-6">
          <button type="button" aria-label={t("Previous item")} disabled={at === 0} onClick={() => rail.current?.go(at - 1)} className={arrow}><ChevronLeft className="size-5" aria-hidden /></button>
          <ColorStrip items={items} at={at} onSlide={(index) => rail.current?.go(index, true)} />
          <button type="button" aria-label={t("Next item")} disabled={at === items.length - 1} onClick={() => rail.current?.go(at + 1)} className={arrow}><ChevronRight className="size-5" aria-hidden /></button>
        </div>
      </div>
    </>
  );
}

/** Every item as a stripe of its color, to slide through a large closet in one move. */
function ColorStrip({ items, at, onSlide }: { items: Item[]; at: number; onSlide: (index: number) => void }) {
  const item = items[at];
  if (items.length < 2) return null;
  return (
    <div className="relative flex h-11 min-w-0 flex-1 items-center rounded-lg has-focus-visible:outline-2 has-focus-visible:outline-[#5c1226]">
      <Stripes items={items} />
      <span aria-hidden className="pointer-events-none absolute top-1 h-9 w-3.5 -translate-x-1/2 rounded-full border-3 border-[#260d13] bg-white/40" style={{ left: `${((at + 0.5) / items.length) * 100}%` }} />
      <input type="range" aria-label={t("Slide through all clothes")} min={0} max={items.length - 1} value={at} aria-valuetext={item && fullName(item)} onChange={(event) => onSlide(Number(event.target.value))} className="absolute inset-0 size-full cursor-ew-resize touch-pan-y opacity-0" />
    </div>
  );
}

const Stripes = memo(function Stripes({ items }: { items: Item[] }) {
  return (
    <span aria-hidden className="flex h-5 w-full overflow-hidden rounded-md">
      {items.map((item, n) => {
        const before = items[n - 1];
        return <span key={item.id} className={`h-full flex-1 ${before && kindOf(before) !== kindOf(item) ? "shadow-[-2px_0_0_#ffffffd0]" : ""}`} style={{ backgroundColor: swatch(item.primaryColor) ?? "#b9b0b2" }} />;
      })}
    </span>
  );
});
