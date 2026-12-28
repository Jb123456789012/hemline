"use client";

import { useRouter } from "next/navigation";
import {
  addTransitionType, createContext, startTransition, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode,
} from "react";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { prepareCloset } from "@/lib/pictures";
import { pickLooks, refresh, useStore, warmUp } from "@/lib/store";
import type { FlattenStatus, Item } from "@/lib/types";
import { ItemSheet } from "./item-sheet";
import { useToast } from "./toast";

interface Flatten {
  status: FlattenStatus | null;
  running: boolean;
  start: (ids: number[]) => Promise<void>;
  stop: () => void;
}

interface ItemsApi {
  flatten: Flatten;
  /** Which picture on the screen the open item came from. That one is hidden, since it's now in the sheet. */
  openFrom: string | null;
  open: (item: Item, from: string) => void;
}

const Context = createContext<ItemsApi | null>(null);

/** Follows the background flattening job. New pictures appear wherever the item is shown. */
function useFlatten(): Flatten {
  const { notify, fail } = useToast();
  const [status, setStatus] = useState<FlattenStatus | null>(null);
  const seen = useRef<FlattenStatus | null>(null);
  const asked = useRef(false); // only work that was asked for reports back
  const running = status?.running ?? false;

  const receive = useCallback(
    (next: FlattenStatus) => {
      const before = seen.current;
      seen.current = next;
      if (JSON.stringify(before) !== JSON.stringify(next)) setStatus(next);
      if (!before?.running) return;
      if (next.done !== before.done || !next.running) for (const key of ["items", "outfits", "favorites"] as const) void refresh(key);
      if (next.running || !asked.current) return;
      asked.current = false;
      if (next.error) fail(new Error(next.error));
      else if (next.done > 0) notify(next.done === 1 ? t("Photo smoothed out") : t("{done} photos smoothed out", { done: next.done }));
    },
    [notify, fail],
  );

  useEffect(() => {
    let active = true;
    const check = () => {
      if (!document.hidden) void api.flattenStatus().then((next) => active && receive(next)).catch(() => undefined);
    };
    check();
    // It also starts by itself after a scan, here or on another device.
    const timer = setInterval(check, running ? 2000 : 10_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [running, receive]);

  const start = useCallback(
    async (ids: number[]) => {
      try {
        asked.current = true;
        receive(await api.flatten(ids));
      } catch (error) {
        asked.current = false;
        fail(error);
      }
    },
    [receive, fail],
  );
  const stop = useCallback(() => void api.stopFlatten().catch(fail), [fail]);
  return useMemo(() => ({ status, running, start, stop }), [status, running, start, stop]);
}

/** Has the closet's clothes ready before it is opened, also after new ones were added. */
function ClosetPictures() {
  const { data: items } = useStore("items");
  useEffect(() => {
    if (items) void prepareCloset(items);
  }, [items]);
  return null;
}

/** Opens an item from any screen it appears on. */
export function ItemProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const flatten = useFlatten();
  const [shown, setShown] = useState<{ id: number; item: Item; from: string } | null>(null);

  useEffect(() => warmUp(), []);

  const open = useCallback((item: Item, from: string) => startTransition(() => setShown({ id: item.id, item, from })), []);
  const close = useCallback(() => startTransition(() => setShown(null)), []);
  const value = useMemo(() => ({ flatten, openFrom: shown?.from ?? null, open }), [flatten, shown, open]);

  return (
    <Context value={value}>
      {children}
      <ClosetPictures />
      {shown && (
        <ItemSheet
          key={shown.id}
          initial={shown.item}
          from={shown.from}
          onClose={close}
          onMix={(item) =>
            startTransition(() => {
              addTransitionType("forward");
              setShown(null);
              router.push(`/create?item=${item.id}`);
            })
          }
          onStyle={(item) => {
            void pickLooks("", "", item);
            startTransition(() => {
              addTransitionType("back");
              setShown(null);
              router.push("/");
            });
          }}
        />
      )}
    </Context>
  );
}

export function useItems(): ItemsApi {
  const value = useContext(Context);
  if (!value) throw new Error(t("useItems must be used inside ItemProvider"));
  return value;
}
