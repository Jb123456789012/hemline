"use client";

import { CircleArrowUp } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { NAME } from "@/lib/brand";
import { t } from "@/lib/i18n";
import { put, useStore } from "@/lib/store";
import type { Update } from "@/lib/types";
import { useToast } from "./toast";
import { Button, buttonClass } from "./ui";

const LATER = "hemline:later"; // the version someone doesn't want to hear about on Today again
const EVERY = 1500;
/** Restarting takes seconds. Longer means that something is wrong on the PC. */
const PATIENCE = 180_000;

const isBusy = (update: Update) => update.phase === "downloading" || update.phase === "installing";

/**
 * A new version, with a button that installs it. The PC does the work, so it can be pressed on a phone too, and the
 * page comes back by itself in the new version. On Today it can be put off; under You it stays.
 */
export function UpdateCard({ canWait = false, className = "" }: { canWait?: boolean; className?: string }) {
  const { fail } = useToast();
  const { data: update } = useStore("update");
  const mac = useStore("status").data?.mac ?? false;
  const [later, setLater] = useState<string | null>(() => (typeof window === "undefined" ? null : localStorage.getItem(LATER)));
  const [starting, setStarting] = useState(false);
  const [silentSince, setSilentSince] = useState<number | null>(null);
  const busy = update !== undefined && isBusy(update);
  const target = update?.newest;

  useEffect(() => {
    if (!busy || !target) return;
    const timer = setInterval(() => {
      api.update().then((next) => {
        if (next.current === target) window.location.reload();
        else {
          setSilentSince(null);
          put("update", next);
        }
      }).catch(() => setSilentSince((since) => since ?? Date.now()));
    }, EVERY);
    return () => clearInterval(timer);
  }, [busy, target]);

  if (!update || !target || (canWait && !busy && later === target)) return null;

  async function start() {
    setStarting(true);
    try {
      put("update", await api.startUpdate());
    } catch (e) {
      fail(e);
    } finally {
      setStarting(false);
    }
  }

  function putOff() {
    localStorage.setItem(LATER, target ?? "");
    setLater(target ?? null);
  }

  const restarting = busy && silentSince !== null;
  return (
    <section aria-label={t("Update")} className={`rounded-[1.75rem] bg-accent-soft p-5 md:p-6 ${className}`}>
      <div className="flex items-start gap-4">
        <CircleArrowUp className="mt-1 size-7 shrink-0 text-accent" strokeWidth={1.7} aria-hidden />
        <div className="min-w-0 flex-1">
          <h2 className="text-2xl font-medium">{busy ? t("Updating to {NAME} {target}", { NAME, target }) : t("{NAME} {target} is ready", { NAME, target })}</h2>
          {busy ? (
            <>
              <div role="progressbar" aria-label={t("Update")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(update.progress * 100)} className="mt-4 h-1.5 overflow-hidden rounded-full bg-accent/15">
                <div className="h-full rounded-full bg-accent transition-[width] duration-700" style={{ width: `${restarting ? 100 : Math.max(3, update.progress * 100)}%` }} />
              </div>
              <p role="status" className="mt-3">
                {!restarting ? t("{message}. You can keep using {NAME}.", { message: update.message, NAME }) : Date.now() - silentSince < PATIENCE ? t("Restarting {NAME}. This page will reload on its own.", { NAME }) : mac ? t("This is taking longer than usual. On the computer, open {NAME} from Applications.", { NAME }) : t("This is taking longer than usual. On the computer, open {NAME} with the hanger icon on the desktop.", { NAME })}
              </p>
            </>
          ) : (
            <>
              {update.phase === "failed" ? <p role="alert" className="mt-1">{update.message}</p> : update.changes.length > 0 ? (
                <ul className="mt-2 list-disc space-y-1 pl-5">{update.changes.slice(0, 4).map((change) => <li key={change}>{change}</li>)}</ul>
              ) : null}
              {update.setupFile && <p className="mt-3">{mac ? t("This update needs the setup file. Download it on the computer and open it, then drag {NAME} to Applications. You'll keep your clothes and settings.", { NAME }) : t("This update needs the setup file. Download it on the computer and open it. You'll keep your clothes and settings.")}</p>}
              <div className="mt-4 flex flex-wrap gap-2.5">
                {update.setupFile ? <a href={update.setupFile} className={buttonClass("primary")}>{t("Download it")}</a> : <Button variant="primary" busy={starting} onClick={() => void start()}>{update.phase === "failed" ? t("Try again") : t("Update now")}</Button>}
                {canWait && <Button variant="quiet" onClick={putOff}>{t("Later")}</Button>}
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

/** For the version number: looks for a new version right away. */
export function LookForUpdate() {
  const { notify, fail } = useToast();
  const { data: update } = useStore("update");
  const [looking, setLooking] = useState(false);
  if (!update?.installed || update.newest) return null;

  async function look() {
    setLooking(true);
    try {
      const next = await api.update(true);
      put("update", next);
      notify(next.newest ? t("{NAME} {newest} is ready", { NAME, newest: next.newest }) : t("You have the newest version"));
      if (next.newest) window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) {
      fail(e);
    } finally {
      setLooking(false);
    }
  }
  return <Button variant="quiet" busy={looking} onClick={() => void look()}>{t("Check for updates")}</Button>;
}
