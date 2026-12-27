"use client";

import { useEffect, useImperativeHandle, useLayoutEffect, useRef, type Ref } from "react";
import { ClothRail, PITCH, type Look, type Piece } from "@/lib/cloth-rail";
import { wornAs } from "@/lib/looks";
import { prepare } from "@/lib/pictures";
import { softness, stands } from "@/lib/rails";
import type { Item } from "@/lib/types";
import { fullName } from "./garment";

export interface RailHandle {
  /** Slides to a piece, or jumps there. */
  go: (index: number, jump?: boolean) => void;
}

interface Props extends Look {
  ref?: Ref<RailHandle>;
  label: string;
  /** From left to right. Null is an empty place, for wearing nothing from this rail. */
  items: (Item | null)[];
  /** What an empty place is called, such as "No hat". */
  none?: string;
  /** Which one belongs in the middle. */
  index: number;
  /** Another one stopped in the middle. */
  onStop: (index: number) => void;
  /** Another one passes the middle. */
  onPass?: (index: number) => void;
  /** The one in the middle was tapped. */
  onOpen: (item: Item) => void;
  /** Stays where it is. */
  locked?: boolean;
  /** Whether the clothes may be seen yet, and whether they slide in then. */
  ready?: boolean;
  arriving?: boolean;
  className?: string;
}

const toPiece = (item: Item | null): Piece | null =>
  item && { id: item.id, url: item.hungUrl, stands: stands(item), clips: wornAs(item) === "bottom", soft: softness(item), faded: item.inWash };

/** A rail of clothes to slide through. The browser scrolls an empty strip, so it feels like any other scrolling, and the clothes follow it. */
export function SlidingRail({ ref, label, items, none = "", index, onStop, onPass, onOpen, locked = false, ready = true, arriving = false, kind, fit, className = "" }: Props) {
  const stage = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const rail = useRef<ClothRail>(null);
  const middle = useRef(index);
  const sliding = useRef(0); // the frame of a slide that the app started
  const stopping = useRef<ReturnType<typeof setTimeout>>(undefined);
  const now = { items, index, onStop, onPass, onOpen, locked };
  const latest = useRef(now);
  useLayoutEffect(() => {
    latest.current = now;
  });

  const put = (at: number) => {
    const element = strip.current;
    if (element) element.scrollLeft = at * PITCH;
  };

  function halt() {
    cancelAnimationFrame(sliding.current);
    sliding.current = 0;
    if (strip.current) strip.current.style.scrollSnapType = "";
  }

  function go(to: number, jump = false) {
    const element = strip.current;
    if (!element) return;
    halt();
    const end = Math.max(0, Math.min(latest.current.items.length - 1, to)) * PITCH;
    const start = element.scrollLeft;
    // Where it is going to stop comes first, so it's there on arrival.
    const target = Math.round(end / PITCH);
    for (const item of latest.current.items.slice(Math.max(0, target - 8), target + 9)) if (item) void prepare(item.hungUrl);
    if (jump || Math.abs(end - start) < 1 || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      element.scrollLeft = end;
      return;
    }
    element.style.scrollSnapType = "none";
    const began = performance.now();
    const lasts = Math.min(1000, 280 + Math.abs(end - start) * 0.9);
    const step = (time: number) => {
      const part = Math.min(1, Math.max(0, (time - began) / lasts));
      element.scrollLeft = start + (end - start) * (1 - (1 - part) ** 3);
      if (part < 1) sliding.current = requestAnimationFrame(step);
      else halt();
    };
    sliding.current = requestAnimationFrame(step);
  }
  useImperativeHandle(ref, () => ({ go }));

  useEffect(() => {
    const [host, element] = [stage.current, strip.current];
    if (!host || !element) return;
    const drawn = new ClothRail(host, { kind, fit }, () => element.scrollLeft / PITCH);
    rail.current = drawn;
    drawn.set(latest.current.items.map(toPiece));
    const watch = new ResizeObserver(() => {
      halt();
      put(middle.current);
      drawn.resize();
    });
    watch.observe(host);
    return () => {
      watch.disconnect();
      cancelAnimationFrame(sliding.current);
      clearTimeout(stopping.current);
      drawn.destroy();
      rail.current = null;
    };
  }, [kind, fit]);

  // New clothes on the rail: the one that belongs in the middle is there at once.
  const contents = items.map((item) => (item ? `${item.id}${item.hungUrl}${item.inWash}` : "-")).join();
  const ids = items.map((item) => item?.id ?? "-").join();
  useLayoutEffect(() => {
    rail.current?.set(latest.current.items.map(toPiece));
  }, [contents]);
  useLayoutEffect(() => {
    halt();
    middle.current = latest.current.index;
    put(middle.current);
  }, [ids]);

  // Chosen elsewhere, such as by shuffling.
  useEffect(() => {
    if (index !== middle.current) go(index);
  }, [index]);

  useEffect(() => {
    if (ready) rail.current?.show(arriving);
  }, [ready, arriving, kind, fit]);

  function follow() {
    const element = strip.current;
    if (!element) return;
    rail.current?.wake();
    const at = Math.max(0, Math.min(items.length - 1, Math.round(element.scrollLeft / PITCH)));
    if (at !== middle.current) {
      middle.current = at;
      onPass?.(at);
    }
    clearTimeout(stopping.current);
    stopping.current = setTimeout(() => {
      if (sliding.current) return;
      if (middle.current !== latest.current.index) latest.current.onStop(middle.current);
    }, 130);
  }

  // Fingers scroll by themselves. A mouse can drag and throw the rail too.
  const drag = useRef({ on: false, from: 0, left: 0, last: 0, time: 0, speed: 0, moved: 0 });
  const current = items[index];
  const name = (item: Item | null | undefined) => (item ? fullName(item) : none);

  return (
    <div className={`relative ${className}`}>
      <div ref={stage} className="pointer-events-none absolute inset-0" />
      <div
        ref={strip}
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={1}
        aria-valuemax={items.length}
        aria-valuenow={index + 1}
        aria-valuetext={name(current)}
        aria-disabled={locked || undefined}
        onScroll={follow}
        onKeyDown={(event) => {
          const by = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 8, PageDown: -8, Home: -items.length, End: items.length }[event.key];
          if (by && !locked) {
            event.preventDefault();
            go(middle.current + by);
          } else if (event.key === "Enter" && current) onOpen(current);
        }}
        onPointerDown={(event) => {
          if (sliding.current) halt();
          drag.current.moved = 0;
          if (event.pointerType !== "mouse" || event.button !== 0 || locked) return;
          drag.current = { on: true, from: event.clientX, left: event.currentTarget.scrollLeft, last: event.clientX, time: event.timeStamp, speed: 0, moved: 0 };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const held = drag.current;
          if (!held.on) return;
          held.moved = Math.max(held.moved, Math.abs(event.clientX - held.from));
          if (held.moved < 5) return;
          event.currentTarget.style.scrollSnapType = "none";
          held.speed = 0.6 * held.speed + (0.4 * (event.clientX - held.last)) / Math.max(1, event.timeStamp - held.time);
          held.last = event.clientX;
          held.time = event.timeStamp;
          event.currentTarget.scrollLeft = held.left - (event.clientX - held.from);
        }}
        onPointerUp={(event) => {
          const held = drag.current;
          if (!held.on) return;
          held.on = false;
          if (held.moved < 5) return;
          const thrown = event.timeStamp - held.time > 80 ? 0 : held.speed * 260;
          go(Math.round((event.currentTarget.scrollLeft - thrown) / PITCH));
        }}
        onPointerCancel={() => {
          drag.current.on = false;
          halt();
        }}
        onClick={(event) => {
          if (drag.current.moved >= 5) return;
          const box = event.currentTarget.getBoundingClientRect();
          const by = rail.current?.at(event.clientX - box.left - box.width / 2) ?? 0;
          const tapped = items[middle.current];
          if (by !== 0) {
            if (!locked) go(middle.current + by);
          } else if (tapped) onOpen(tapped);
        }}
        className={`absolute inset-0 z-10 flex snap-x snap-mandatory overflow-y-hidden overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${locked ? "overflow-x-hidden" : "cursor-grab overflow-x-auto active:cursor-grabbing"}`}
      >
        <span className="shrink-0" style={{ width: `calc(50% - ${PITCH / 2}px)` }} />
        {items.map((item, n) => <span key={item?.id ?? `none-${n}`} className="h-full shrink-0 snap-center" style={{ width: PITCH }} />)}
        <span className="shrink-0" style={{ width: `calc(50% - ${PITCH / 2}px)` }} />
      </div>
      {none && !current && <span aria-hidden className="absolute top-1/2 right-[calc(50%-0.75rem)] -translate-y-1/2 text-sm font-semibold text-[#5c1226]">{none}</span>}
    </div>
  );
}
