"use client";

import { LoaderCircle, WashingMachine } from "lucide-react";
import { useState, ViewTransition, type CSSProperties } from "react";
import { cloth, itemName } from "@/components/garment";
import { useItems } from "@/components/item-provider";
import { Picture } from "@/components/picture";
import { CARRY } from "@/components/screen";
import { wornAs } from "@/lib/looks";
import { ON_SCREEN, stands, useReady } from "@/lib/pictures";
import type { Item } from "@/lib/types";
import { Hanger } from "./rail";

const REARRANGE = { rearrange: "auto", default: "none" } as const;

/** The closet as a closet: clothes hang from rails, and shoes and accessories stand on shelves below. */
export function Hanging({ items, note, atWork, arriving, ready }: { items: Item[]; note: (item: Item) => string; atWork: number | null; arriving: boolean; ready: boolean }) {
  const hung = items.filter((item) => !stands(item));
  const standing = items.filter(stands);
  const place = (item: Item, n: number) => (
    <Piece key={item.id} item={item} note={note(item)} busy={atWork === item.id} arriving={arriving && n < ON_SCREEN} ready={ready} wait={n * 55} />
  );
  return (
    <div className="stage -mx-5 px-4 pt-6 pb-7 text-[#260d13] sm:mx-0 sm:rounded-[1.75rem] sm:px-6" style={cloth("")}>
      {hung.length > 0 && <ul className={`${ROWS} gap-y-9`}>{hung.map(place)}</ul>}
      {standing.length > 0 && <ul className={`${ROWS} gap-y-7 ${hung.length > 0 ? "mt-8" : ""}`}>{standing.map(place)}</ul>}
    </div>
  );
}

/** A rail or shelf starts in every piece and runs on past the end of its row, where the list cuts it off. */
const ROWS = "-mx-4 px-4 sm:-mx-6 sm:px-6 grid grid-cols-2 gap-x-2 overflow-x-clip sm:grid-cols-3 sm:gap-x-4 lg:grid-cols-4 xl:grid-cols-5";

function Piece({ item, note, busy, arriving, ready, wait }: { item: Item; note: string; busy: boolean; arriving: boolean; ready: boolean; wait: number }) {
  const { open, openFrom } = useItems();
  const from = `closet-${item.id}`;
  const shelf = stands(item);
  const picture = useReady(item.hungUrl);
  const [moving] = useState(arriving); // also when its picture comes late
  const here = picture !== null && (ready || !moving);
  return (
    <ViewTransition default={REARRANGE} enter={REARRANGE} exit={REARRANGE}>
      <li className="relative">
        {!shelf && <span aria-hidden className="rod absolute top-[5px] -left-6 h-2 w-[200vw]" />}
        <button type="button" onClick={() => open(item, from)} className={`group relative block w-full text-left ${!here ? "opacity-0" : moving ? "slide-in" : "appear"}`} style={{ "--wait": `${wait}ms` } as CSSProperties}>
          <span className={`relative block transition-transform duration-300 group-active:scale-[0.97] ${shelf ? "aspect-square" : `aspect-[640/900] origin-top ${here && moving ? "swing" : ""}`}`}>
            {!shelf && wornAs(item) !== "bottom" && <Hanger part="behind" />}
            {picture && openFrom !== from && (
              <ViewTransition name={from} share={CARRY} default="none">
                <Picture src={picture} alt="" draggable={false} className={`hung absolute bottom-0 left-0 w-full ${shelf ? "px-[8%]" : ""} ${item.inWash ? "opacity-45" : ""}`} />
              </ViewTransition>
            )}
            {!shelf && wornAs(item) === "bottom" && <Hanger part="clips" />}
            {busy && (
              <span className="absolute bottom-3 left-3 inline-flex items-center gap-1.5 rounded-full bg-white/90 px-3 py-1.5 text-[0.8125rem] font-semibold text-[#5c1226]">
                <LoaderCircle className="size-3.5 animate-spin" aria-hidden /> Smoothing
              </span>
            )}
            {item.inWash && !busy && (
              <span className="absolute bottom-3 left-3 flex size-9 items-center justify-center rounded-full bg-white/90 text-[#5c1226]"><WashingMachine className="size-4.5" aria-hidden /></span>
            )}
          </span>
          {shelf && <span aria-hidden className="shelf relative -left-6 block h-3 w-[200vw]" />}
          <span className="mt-2 block truncate px-1 text-center font-semibold">{itemName(item)}</span>
          <span className="block truncate px-1 text-center text-sm text-[#5f4a4e]">{note}</span>
        </button>
      </li>
    </ViewTransition>
  );
}
