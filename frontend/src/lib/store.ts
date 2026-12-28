"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { api, errorText } from "./api";
import { addDays, dayKey } from "./format";
import type { Again, Avatar, Buying, DiaryDay, FitProfile, Item, Outfit, PlanDay, Settings, Status, Trip, Update, Weather } from "./types";

/** How far ahead looks can be planned. */
export const PLAN_DAYS = 14;

/** What the screens share. Kept in memory, so going back to one shows it at once while it's brought up to date. */
interface Data {
  items: Item[];
  /** What was sold, donated or recycled. */
  gone: Item[];
  outfits: Outfit[];
  favorites: Outfit[];
  weather: Weather | null;
  status: Status;
  settings: Settings;
  avatars: Avatar[];
  fit: FitProfile;
  /** Today and the days after it. */
  plan: PlanDay[];
  /** What was worn yesterday and today. */
  lately: DiaryDay[];
  again: Again | null;
  buying: Buying;
  trips: Trip[];
  update: Update;
}
type Key = keyof Data;

const LOAD: { [K in Key]: () => Promise<Data[K]> } = {
  items: api.items,
  gone: api.gone,
  outfits: api.outfits,
  favorites: api.favoriteOutfits,
  weather: api.weather,
  status: api.status,
  settings: api.settings,
  avatars: api.avatars,
  fit: api.fit,
  plan: () => api.plan(dayKey(new Date()), PLAN_DAYS),
  lately: () => api.diary(dayKey(addDays(new Date(), -1)), dayKey(new Date())),
  again: api.again,
  buying: api.buying,
  trips: api.trips,
  update: () => api.update(),
};

interface Entry<T> {
  data: T | undefined;
  error: string | null;
}

const EMPTY: Entry<never> = { data: undefined, error: null };
const entries = new Map<Key, Entry<unknown>>();
const changes = new Map<Key, number>();
const loading = new Map<Key, Promise<void>>();
const listeners = new Set<() => void>();

function read<K extends Key>(key: K): Entry<Data[K]> {
  return (entries.get(key) as Entry<Data[K]> | undefined) ?? EMPTY;
}

function write<K extends Key>(key: K, entry: Entry<Data[K]>) {
  entries.set(key, entry);
  for (const listener of listeners) listener();
}

/** Changes what is on screen now, without asking the server. */
export function put<K extends Key>(key: K, next: Data[K] | ((current: Data[K]) => Data[K])) {
  const { data } = read(key);
  if (typeof next === "function" && data === undefined) return;
  changes.set(key, (changes.get(key) ?? 0) + 1);
  write(key, { data: typeof next === "function" ? next(data as Data[K]) : next, error: null });
}

export function refresh(key: Key): Promise<void> {
  const running = loading.get(key);
  if (running) return running;
  const load = async <K extends Key>(name: K) => {
    const version = changes.get(name) ?? 0;
    try {
      const data = await LOAD[name]();
      // Something changed here while the server was answering, so its answer is already old.
      if ((changes.get(name) ?? 0) !== version) return;
      const now = read(name);
      if (now.error || JSON.stringify(now.data) !== JSON.stringify(data)) write(name, { data, error: null });
    } catch (error) {
      write(name, { data: read(name).data, error: errorText(error) });
    }
  };
  const promise = load(key).finally(() => loading.delete(key));
  loading.set(key, promise);
  return promise;
}

/** For after a change on the server, when an answer that is already on its way would be too old. */
export async function reload(key: Key): Promise<void> {
  await loading.get(key);
  await refresh(key);
}

/** A look from any screen that has it. */
export function findLook(id: number): Outfit | undefined {
  const planned = (read("plan").data ?? []).flatMap((day) => day.looks.map((look) => look.outfit));
  return [...(read("outfits").data ?? []), ...(read("favorites").data ?? []), ...planned].find((look) => look.id === id);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** One of the shared lists, brought up to date when the screen opens. */
export function useStore<K extends Key>(key: K): Entry<Data[K]> {
  const entry = useSyncExternalStore(subscribe, () => read(key), () => EMPTY as Entry<Data[K]>);
  useEffect(() => void refresh(key), [key]);
  return entry;
}

/** Loads the other screens in the background, so the first visit to them is instant too. */
export function warmUp() {
  for (const key of ["status", "outfits", "weather", "items", "plan", "lately", "again", "favorites", "settings", "avatars", "fit", "trips"] as const) void refresh(key);
}

/** Changes a look everywhere it is shown. */
function eachLook(change: (look: Outfit) => Outfit) {
  put("outfits", (looks) => looks.map(change));
  put("favorites", (looks) => looks.map(change));
  put("plan", (days) => days.map((day) => ({ ...day, looks: day.looks.map((planned) => ({ ...planned, outfit: change(planned.outfit) })) })));
  put("trips", (trips) => trips.map((trip) => ({ ...trip, days: trip.days.map((day) => (day.look ? { ...day, look: change(day.look) } : day)) })));
}

/** An item also appears inside looks. */
export function putItem(next: Item) {
  const swap = (list: Item[]) => list.map((item) => (item.id === next.id ? next : item));
  put("items", (list) => (list.some((item) => item.id === next.id) ? swap(list) : [next, ...list]));
  put("trips", (trips) => trips.map((trip) => ({ ...trip, items: swap(trip.items) })));
  eachLook((look) => (look.itemIds.includes(next.id) ? { ...look, items: swap(look.items) } : look));
}

export function dropItem(id: number) {
  const without = (list: Item[]) => list.filter((item) => item.id !== id);
  put("items", without);
  put("trips", (trips) => trips.map((trip) => ({ ...trip, items: without(trip.items) })));
  eachLook((look) => (look.itemIds.includes(id) ? { ...look, items: without(look.items) } : look));
}

export function putLook(next: Outfit) {
  eachLook((look) => (look.id === next.id ? next : look));
  if (next.isFavorite) put("favorites", (list) => (list.some((look) => look.id === next.id) ? list : [next, ...list]));
  for (const item of next.items) putItem(item);
}

/** Takes a look off every screen. Returns what puts it back, and the days it was planned for. */
export function hideLook(id: number): { restore: () => void; days: string[] } {
  const before = (["outfits", "favorites", "plan"] as const).map((key) => [key, read(key).data] as const);
  const days = (read("plan").data ?? []).filter((day) => day.looks.some((look) => look.outfit.id === id)).map((day) => day.day);
  put("outfits", (looks) => looks.filter((look) => look.id !== id));
  put("favorites", (looks) => looks.filter((look) => look.id !== id));
  put("plan", (plan) => plan.map((day) => ({ ...day, looks: day.looks.filter((planned) => planned.outfit.id !== id) })));
  return {
    days,
    restore: () => {
      for (const [key, data] of before) if (data !== undefined) put(key, data as never);
    },
  };
}

/** After clothes were added in bulk or the days moved on. */
export function refreshAll() {
  for (const key of entries.keys()) void refresh(key);
}

// ---- Choosing outfits. It goes on when you leave the screen. ----

export interface Picking {
  busy: boolean;
  error: string | null;
  /** Why the built-in stylist answered instead of the AI. */
  notice: string | null;
  /** The piece every look is built around. */
  around: Item | null;
}

let picking: Picking = { busy: false, error: null, notice: null, around: null };

function setPicking(next: Picking) {
  picking = next;
  for (const listener of listeners) listener();
}

export function usePicking(): Picking {
  return useSyncExternalStore(subscribe, () => picking, () => picking);
}

/** Without a mood, the last one is used again. */
export async function pickLooks(mood: string, note: string, around: Item | null): Promise<void> {
  if (picking.busy) return;
  setPicking({ busy: true, error: null, notice: null, around });
  try {
    const result = await api.generate(mood || read("outfits").data?.[0]?.mood || "Relaxed", note, around?.id ?? null);
    put("outfits", result.outfits);
    setPicking({ busy: false, error: null, notice: result.notice, around: null });
  } catch (error) {
    setPicking({ busy: false, error: errorText(error), notice: null, around });
  }
}

export const clearAround = () => setPicking({ ...picking, around: null });

// ---- Small choices, such as a filter, that should still be there when you come back. ----

const kept = new Map<string, unknown>();

/** Sets such a choice for a screen that isn't open yet. */
export const keep = (key: string, value: unknown) => void kept.set(key, value);

export function useKept<T>(key: string, initial: T): readonly [T, (next: T) => void] {
  const [value, setValue] = useState<T>(() => (kept.has(key) ? (kept.get(key) as T) : initial));
  const set = useCallback(
    (next: T) => {
      kept.set(key, next);
      setValue(next);
    },
    [key],
  );
  return [value, set];
}

/** Like useState, for work that goes on when its screen is closed. */
export function shared<T>(initial: T) {
  let value = initial;
  const set = (next: T | ((current: T) => T)) => {
    value = typeof next === "function" ? (next as (current: T) => T)(value) : next;
    for (const listener of listeners) listener();
  };
  const use = () => useSyncExternalStore(subscribe, () => value, () => initial);
  return { get: () => value, set, use };
}
