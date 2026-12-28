"use client";

import { createContext, startTransition, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ApiError, api } from "@/lib/api";
import { t } from "@/lib/i18n";
import type { Outfit, TryOnJob } from "@/lib/types";
import { useToast } from "./toast";
import { TryOnSheet } from "./try-on-sheet";

interface TryOnApi {
  /** The latest preview of each outfit made since the app was opened. */
  jobs: Readonly<Record<number, TryOnJob>>;
  /** The outfit whose preview is open. */
  openId: number | null;
  open: (outfit: Outfit) => void;
  start: (outfit: Outfit, avatarId: number | null) => Promise<void>;
}

const Context = createContext<TryOnApi | null>(null);

/** Follows try-ons while they're made, so they carry on when the sheet is closed or the page changes. */
export function TryOnProvider({ children }: { children: ReactNode }) {
  const { notify, fail } = useToast();
  const [jobs, setJobs] = useState<Record<number, TryOnJob>>({});
  const [shown, setShown] = useState<Outfit | null>(null);
  const shownId = useRef<number | null>(null);
  const outfits = useRef(new Map<number, Outfit>());

  const open = useCallback((outfit: Outfit) => {
    outfits.current.set(outfit.id, outfit);
    shownId.current = outfit.id;
    startTransition(() => setShown(outfit));
  }, []);
  const close = useCallback(() => {
    shownId.current = null;
    startTransition(() => setShown(null));
  }, []);

  const start = useCallback(async (outfit: Outfit, avatarId: number | null) => {
    outfits.current.set(outfit.id, outfit);
    const job = await api.startTryOn(outfit.id, avatarId);
    setJobs((all) => ({ ...all, [outfit.id]: job }));
  }, []);

  // Pick up previews that were started before a reload, or on another device.
  useEffect(() => {
    let active = true;
    api
      .runningTryOns()
      .then((list) => active && setJobs((all) => ({ ...Object.fromEntries(list.map((job) => [job.outfitId, job])), ...all })))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const running = Object.values(jobs).filter((job) => job.status === "running").map((job) => job.id).join(",");
  useEffect(() => {
    if (!running) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;

    function finish(job: TryOnJob) {
      if (shownId.current === job.outfitId) return; // the open sheet shows it
      const outfit = outfits.current.get(job.outfitId);
      if (job.status === "done") {
        notify(outfit ? t("{name} is ready", { name: outfit.name }) : t("Your try-on is ready"), outfit && { label: t("See it"), run: () => open(outfit) });
      } else if (job.status === "failed") {
        fail(new Error(job.message));
      }
    }

    async function poll() {
      for (const id of running.split(",")) {
        try {
          const next = await api.tryOnJob(id);
          if (!active) return;
          setJobs((all) => ({ ...all, [next.outfitId]: next }));
          if (next.status !== "running") finish(next);
        } catch (error) {
          if (!active) return;
          // Phones drop Wi-Fi for a moment when they wake. Only a real answer ends the wait.
          if (error instanceof ApiError && error.status === 404) {
            setJobs((all) => {
              const lost = Object.values(all).find((job) => job.id === id);
              return lost ? { ...all, [lost.outfitId]: { ...lost, status: "failed", message: error.message } } : all;
            });
          }
        }
      }
      timer = setTimeout(() => void poll(), 1000);
    }
    timer = setTimeout(() => void poll(), 500);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [running, notify, fail, open]);

  const value = useMemo(() => ({ jobs, openId: shown?.id ?? null, open, start }), [jobs, shown, open, start]);
  return (
    <Context value={value}>
      {children}
      {shown && <TryOnSheet key={shown.id} outfit={shown} onClose={close} />}
    </Context>
  );
}

/** The state of one outfit's preview, and the newest picture of it. */
export function useTryOn(outfit: Outfit) {
  const value = useContext(Context);
  if (!value) throw new Error(t("useTryOn must be used inside TryOnProvider"));
  const job = value.jobs[outfit.id] ?? null;
  return {
    job,
    isOpen: value.openId === outfit.id,
    running: job?.status === "running",
    percent: Math.round((job?.progress ?? 0) * 100),
    image: (job?.status === "done" && job.renderUrl) || outfit.tryOnRenderUrl,
    open: () => value.open(outfit),
    start: (avatarId: number | null) => value.start(outfit, avatarId),
  };
}
