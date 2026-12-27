import { useEffect, useState } from "react";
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

const isReady = (url: string) => pictures.get(url)?.done ?? false;

/** The address of a picture once it can be drawn at once. A new picture takes the place of the old one when it is ready too. */
export function useReady(url: string): string | null {
  const [ready, setReady] = useState(() => (isReady(url) ? url : null));
  useEffect(() => {
    let active = true;
    void prepare(url).then(() => active && setReady(url));
    return () => {
      active = false;
    };
  }, [url]);
  return ready;
}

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

export const stands = (item: Item) => item.category === "shoes" || item.category === "accessory";

/** The pictures that move in when the closet opens. */
export function firstPictures(items: Item[], rail: boolean): string[] {
  if (!rail) return items.slice(0, ON_SCREEN).map((item) => item.evenUrl);
  return [...items.filter((item) => !stands(item)).slice(0, ON_SCREEN), ...items.filter(stands).slice(0, ON_SCREEN)].map((item) => item.hungUrl);
}

const AHEAD = 40; // a few megabytes at most

/** Fetches the closet's pictures while someone is still on another screen: what moves in first, then some of the rest. */
export async function prepareCloset(items: Item[]): Promise<void> {
  const [rail, fits] = [onRail(), items.filter((item) => !item.leftOut)];
  const first = firstPictures(fits, rail);
  await Promise.all(first.map(prepare));
  const rest = fits.map((item) => (rail ? item.hungUrl : item.evenUrl)).filter((url) => !first.includes(url));
  for (const url of rest.slice(0, AHEAD - first.length)) await prepare(url);
}
