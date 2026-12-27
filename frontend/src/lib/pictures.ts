import { useEffect, useState } from "react";
import { railOrder, railStart } from "./rails";
import type { Item } from "./types";

/** Pictures the closet needs, fetched and unpacked before it is opened. Kept, so the browser doesn't drop them again. */
const pictures = new Map<string, { image: HTMLImageElement; done: boolean; ready: Promise<void> }>();

export function prepare(url: string): Promise<void> {
  const known = pictures.get(url);
  if (known) return known.ready;
  const image = new Image();
  image.src = url;
  const entry = { image, done: false, ready: Promise.resolve() };
  entry.ready = image.decode().then(
    () => void (entry.done = true),
    () => void pictures.delete(url), // next time it is tried again
  );
  pictures.set(url, entry);
  return entry.ready;
}

/** A picture that can be drawn at once, or null. */
export function pictureNow(url: string): HTMLImageElement | null {
  const known = pictures.get(url);
  return known?.done ? known.image : null;
}

const isReady = (url: string) => pictures.get(url)?.done ?? false;

/** Turns true when all of these are ready, or after `patience` milliseconds, and then stays true. */
export function useAllReady(urls: string[], patience: number): boolean {
  const [ready, setReady] = useState(() => urls.length > 0 && urls.every(isReady));
  const key = urls.join(" ");
  const waiting = !ready && urls.length > 0;
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setReady(true), patience);
    return () => clearTimeout(timer);
  }, [waiting, patience]);
  useEffect(() => {
    if (!waiting) return;
    let active = true;
    void Promise.all(key.split(" ").map(prepare)).then(() => active && setReady(true));
    return () => {
      active = false;
    };
  }, [waiting, key]);
  return ready;
}

/** Whether this device shows the clothes on the rail, which it does until someone chooses the tiles. */
const PLACE = "closet.tiles";
export function onRail(): boolean {
  try {
    return typeof window === "undefined" || localStorage.getItem(PLACE) !== "1";
  } catch {
    return true; // the browser keeps nothing
  }
}
export function keepOnRail(rail: boolean) {
  try {
    localStorage.setItem(PLACE, rail ? "0" : "1");
  } catch {
    // Then it lasts until the page is closed.
  }
}

/** How many pieces come in on the rail. More than these don't fit on a screen. */
export const ON_SCREEN = 10;

/** The pictures that move in when the closet opens. On the rail they are the ones around `start`. */
export function firstPictures(items: Item[], rail: boolean, start = 0): string[] {
  if (!rail) return items.slice(0, ON_SCREEN).map((item) => item.evenUrl);
  return items.slice(Math.max(0, start - ON_SCREEN), start + ON_SCREEN + 1).map((item) => item.hungUrl);
}

const AHEAD = 80; // a few megabytes at most

/** Fetches the closet's pictures while someone is still on another screen: what moves in first, then some of the rest. */
export async function prepareCloset(items: Item[]): Promise<void> {
  const rail = onRail();
  const here = items.filter((item) => !item.leftOut);
  const fits = rail ? railOrder(here) : here;
  const first = firstPictures(fits, rail, railStart(fits.length));
  await Promise.all(first.map(prepare));
  const rest = fits.map((item) => (rail ? item.hungUrl : item.evenUrl)).filter((url) => !first.includes(url));
  for (const url of rest.slice(0, AHEAD - first.length)) await prepare(url);
}
