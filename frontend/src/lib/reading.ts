"use client";

import { useSyncExternalStore } from "react";
import { api, ApiError } from "./api";
import { putItem } from "./store";

interface Reading {
  running: boolean;
  done: number;
  total: number;
}

const IDLE: Reading = { running: false, done: 0, total: 0 };
let now = IDLE;
let stopped = false;
const listeners = new Set<() => void>();

function set(next: Reading) {
  now = next;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** How far reading the clothes is. It carries on while other screens are open. */
export const useReading = () => useSyncExternalStore(subscribe, () => now, () => IDLE);

export const stopReading = () => {
  stopped = true;
  set(IDLE);
};

/** Has AI look for words and graphics on these items, one at a time. Answers with how many have some, and what went wrong. */
export async function readPrints(ids: number[]): Promise<{ found: number; error?: unknown } | null> {
  if (now.running) return null;
  stopped = false;
  let found = 0;
  try {
    for (const [index, id] of ids.entries()) {
      set({ running: true, done: index, total: ids.length });
      try {
        const item = await api.readPrint(id);
        putItem(item);
        if (item.printText || item.printAbout) found++;
      } catch (error) {
        // An item that was deleted meanwhile, or lost its picture, doesn't hold up the others.
        if (!(error instanceof ApiError && [404, 409].includes(error.status))) return { found, error };
      }
      if (stopped) return null;
    }
    return { found };
  } finally {
    set(IDLE);
  }
}
