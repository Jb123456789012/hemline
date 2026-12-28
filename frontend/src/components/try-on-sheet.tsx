"use client";

import { Download, ImagePlus, Maximize2, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useRef, useState, ViewTransition, type ChangeEvent, type CSSProperties } from "react";
import { api, errorText } from "@/lib/api";
import { rich, t } from "@/lib/i18n";
import { reload, useStore } from "@/lib/store";
import type { Outfit } from "@/lib/types";
import { cloth, Garment, lookColor } from "./garment";
import { Picture } from "./picture";
import { CARRY_PHOTO } from "./screen";
import { useTryOn } from "./try-on-provider";
import { Button, Notice, Sheet, Viewer } from "./ui";

export function TryOnSheet({ outfit, onClose }: { outfit: Outfit; onClose: () => void }) {
  const { job, running, percent, image, start } = useTryOn(outfit);
  const { data: avatars, error: photosError } = useStore("avatars");
  const { data: settings } = useStore("settings");
  const [chosen, setChosen] = useState<number | null>(null);
  const mode = settings?.vtonMode ?? null;
  const avatar = avatars?.find((a) => a.id === chosen) ?? avatars?.find((a) => a.isDefault) ?? avatars?.[0];
  const avatarId = avatar?.id ?? null;
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [adding, setAdding] = useState(false);
  const camera = useRef<HTMLInputElement>(null);

  async function create() {
    setError(null);
    setStarting(true);
    try {
      await start(avatarId);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setStarting(false);
    }
  }

  async function addPhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setError(null);
    setAdding(true);
    try {
      await api.addAvatar(file);
      await reload("avatars");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setAdding(false);
    }
  }

  const photo = avatar?.imageUrl;
  const isMock = mode === "mock";
  const isCloud = mode === "cloudflare";
  const needsPhoto = mode !== null && !isMock && avatars?.length === 0;

  return (
    <Sheet title={outfit.name} onClose={onClose} wide>
      <div className="grid gap-5 sm:grid-cols-[1.2fr_1fr] sm:gap-7">
        {/* On a phone the buttons below it stay in view, and before the first try-on so do your photos. */}
        <div className={`stage relative flex items-center justify-center overflow-hidden rounded-3xl text-[#260d13] sm:aspect-[4/5] sm:h-auto ${running || image ? "h-[clamp(13rem,94svh-9.5rem-var(--note),125vw-3.125rem)]" : "h-[clamp(11rem,94svh-21.5rem-var(--note),125vw-3.125rem)]"}`} style={{ ...cloth(lookColor(outfit)), "--note": isMock || isCloud ? "3.5rem" : "0rem" } as CSSProperties}>
          {running ? (
            <>
              {photo && (
                <div className="sweep absolute inset-0">
                  <Picture src={photo} alt="" className="size-full object-cover" />
                </div>
              )}
              <div className="absolute inset-x-4 bottom-4 rounded-2xl bg-white/90 p-4" role="status">
                <p className="flex justify-between gap-3 text-sm font-semibold"><span>{job?.message}</span><span className="tabular-nums">{percent}%</span></p>
                <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-[#5c1226]/15">
                  <div className="h-full rounded-full bg-[#5c1226] transition-[width] duration-700" style={{ width: `${Math.max(3, percent)}%` }} />
                </div>
                {!isMock && <p className="mt-2.5 text-sm">{t("This takes a few minutes. You can close this and keep using Hemline.")}</p>}
              </div>
            </>
          ) : image ? (
            <ViewTransition name={`tryon-${outfit.id}`} share={CARRY_PHOTO} default="none">
            <button type="button" aria-label={t("View larger")} onClick={() => setZoomed(true)} className="size-full cursor-zoom-in overflow-hidden rounded-3xl">
              <Picture src={image} alt={t("Preview of {name}", { name: outfit.name })} className="size-full object-cover" />
              <span className="absolute right-3 bottom-3 flex size-10 items-center justify-center rounded-full bg-white/90 text-[#5c1226]">
                <Maximize2 className="size-4" aria-hidden />
              </span>
            </button>
            </ViewTransition>
          ) : (
            <ul className="grid size-full grid-cols-2 gap-3 p-6">
              {outfit.items.slice(0, 4).map((item) => <li key={item.id} className="min-h-0"><Garment tight item={item} /></li>)}
            </ul>
          )}
        </div>
        <div className="flex flex-col gap-4">
          {avatars && avatars.length > 0 && !running && (
            <fieldset className={image ? "max-sm:order-last" : ""}>
              <legend className="mb-2 font-medium">{t("Your photo")}</legend>
              <div className="flex gap-2 overflow-x-auto p-0.5">
                {avatars.map((avatar) => (
                  <button
                    key={avatar.id}
                    type="button"
                    aria-pressed={avatar.id === avatarId}
                    aria-label={avatar.label}
                    onClick={() => setChosen(avatar.id)}
                    className={`h-28 w-20 shrink-0 overflow-hidden rounded-2xl border-3 transition active:scale-95 ${avatar.id === avatarId ? "border-accent" : "border-transparent"}`}
                  >
                    <Picture src={avatar.imageUrl} alt="" className="size-full object-cover" />
                  </button>
                ))}
              </div>
            </fieldset>
          )}
          {needsPhoto && (
            <div>
              <p className="text-lg font-semibold">{t("First, add a photo of you")}</p>
              <p className="mt-1 mb-4 text-muted">{t("Use a full-length photo of just you, facing the camera.")} {isCloud ? t("When you try on an outfit, it's sent to Cloudflare.") : t("It never leaves this computer.")}</p>
              <input ref={camera} type="file" accept="image/*" hidden onChange={(event) => void addPhoto(event)} />
              <Button variant="primary" className="w-full" busy={adding} icon={<ImagePlus className="size-5" aria-hidden />} onClick={() => camera.current?.click()}>{t("Add a photo")}</Button>
            </div>
          )}
          {(error ?? photosError) && <Notice tone="bad">{error ?? photosError}</Notice>}
          {job?.status === "failed" && <Notice tone="bad">{job.message}</Notice>}
          {job?.note && !running && <p className="text-sm text-muted">{job.note}</p>}
          {isCloud && !needsPhoto && !running && (
            <p className="text-sm text-muted">{t("Sends your photo and these clothes to Cloudflare, which says it doesn't keep them.")}</p>
          )}
          {isMock && (
            <p className="text-sm text-muted">
              {rich("This is a collage. Turn on realistic try-on in <settings>Settings</settings> to see it on you.", {
                settings: (text) => <Link href="/settings/tryon" onClick={onClose} className="font-medium text-accent underline underline-offset-2">{text}</Link>,
              })}
            </p>
          )}
          <div className="mt-auto flex flex-wrap gap-2">
            {running ? (
              <Button className="flex-1" onClick={() => job && void api.cancelTryOn(job.id).catch((e: unknown) => setError(errorText(e)))}>{t("Stop")}</Button>
            ) : !needsPhoto && (
              <Button
                variant="primary"
                className="flex-1"
                busy={starting}
                disabled={mode === null}
                icon={image ? <RefreshCw className="size-4" aria-hidden /> : undefined}
                onClick={() => void create()}
              >
                {image ? t("Try again") : t("Try it on")}
              </Button>
            )}
            {image && !running && (
              <a href={image} download={`${outfit.name}.jpg`} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-tile px-5 text-[0.9375rem] font-semibold transition active:scale-[0.97]">
                <Download className="size-4" aria-hidden /> {t("Save")}
              </a>
            )}
          </div>
        </div>
      </div>
      {zoomed && image && <Viewer src={image} alt={t("Preview of {name}", { name: outfit.name })} onClose={() => setZoomed(false)} />}
    </Sheet>
  );
}
