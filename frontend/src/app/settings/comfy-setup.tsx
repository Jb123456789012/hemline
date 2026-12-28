"use client";

import { Download, LoaderCircle } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useToast } from "@/components/toast";
import { Badge, Button, Notice } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { t } from "@/lib/i18n";
import type { ComfySetup, Settings } from "@/lib/types";

const gb = (bytes: number) => (bytes / 1e9 >= 0.1 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`);

/** Installs or finishes ComfyUI with one button. Work continues on the PC if this page is closed. */
export function ComfySetupPanel({ onSettings }: { onSettings: (settings: Settings) => void }) {
  const { notify, fail } = useToast();
  const [state, setState] = useState<ComfySetup | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const wasRunning = useRef(false);
  const running = state?.job.running ?? false;

  const receive = useCallback(
    (next: ComfySetup) => {
      setState(next);
      setError(null);
      if (wasRunning.current && !next.job.running && next.ready) {
        notify(t("ComfyUI is ready"));
        void api.settings().then(onSettings).catch(() => undefined);
      }
      wasRunning.current = next.job.running;
    },
    [notify, onSettings],
  );

  const check = useCallback(() => api.comfySetup().then(receive), [receive]);

  useEffect(() => {
    check().catch((e: unknown) => setError(errorText(e)));
  }, [check]);

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void check().catch(() => undefined), 1500); // a phone may drop Wi-Fi briefly
    return () => clearInterval(timer);
  }, [running, check]);

  async function act(action: () => Promise<unknown>) {
    setBusy(true);
    try {
      await action();
      await check();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  if (error) return <Notice tone="bad">{error}</Notice>;
  if (!state) return <p role="status" className="flex min-h-14 items-center gap-3 rounded-2xl bg-tile p-4 text-sm text-muted"><LoaderCircle className="size-4 animate-spin" aria-hidden /> {t("Checking ComfyUI")}</p>;

  const { job } = state;
  if (job.running) {
    const percent = job.totalBytes ? Math.round((job.doneBytes / job.totalBytes) * 100) : 100;
    return (
      <div className="rounded-2xl bg-tile p-4" role="status">
        <p className="text-sm font-semibold">{job.message}</p>
        {job.totalBytes > 0 && (
          <>
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-line">
              <div className="h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${Math.max(2, percent)}%` }} />
            </div>
            <p className="mt-2 text-sm text-muted tabular-nums">{t("{done} of {total} downloaded", { done: gb(job.doneBytes), total: gb(job.totalBytes) })}</p>
          </>
        )}
        <p className="mt-2 text-sm text-muted">{t("You can leave this page. Just keep Hemline open on your computer.")}</p>
        <Button className="mt-3" busy={busy} onClick={() => void act(api.pauseComfySetup)}>{t("Pause")}</Button>
      </div>
    );
  }

  if (state.ready) {
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-tile p-4 text-sm">
        <Badge tone="good">{t("Ready")}</Badge>
        <span>{state.comfyRunning ? t("ComfyUI is running.") : t("ComfyUI is set up. It starts when it's needed.")}</span>
      </div>
    );
  }

  const started = job.message === "Paused" || job.error !== null;
  return (
    <div className="rounded-2xl bg-tile p-4">
      <p className="text-sm font-semibold">{state.needsInstall ? t("Set up ComfyUI") : t("Finish setting up ComfyUI")}</p>
      <p className="mt-1 max-w-prose text-sm text-muted">
        {t("ComfyUI is a free program that smooths out photos of your clothes and makes realistic try-ons. It uses your own graphics card.")}{" "}
        {state.needsInstall ? t("Hemline installs it for you, along with the AI models it needs.") : t("It's already on this computer, so Hemline only adds what's missing.")}
      </p>
      {state.downloadBytes > 0 && (
        <p className="mt-2 text-sm">
          {t("Downloads up to {download} and uses {disk} of disk space.", { download: gb(state.downloadBytes), disk: gb(state.diskBytes) })}
        </p>
      )}
      {job.error && <div className="mt-3"><Notice tone="bad">{job.error}</Notice></div>}
      {state.problem && <div className="mt-3"><Notice>{state.problem}</Notice></div>}
      <div className="mt-3">
        {state.problem ? (
          <Button busy={busy} onClick={() => void act(check)}>{t("Check again")}</Button>
        ) : (
          <Button variant="primary" busy={busy} icon={<Download className="size-4" aria-hidden />} onClick={() => void act(api.startComfySetup)}>
            {started ? t("Continue setup") : t("Set up ComfyUI")}
          </Button>
        )}
      </div>
    </div>
  );
}
