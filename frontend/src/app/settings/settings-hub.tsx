"use client";

import { Archive, CloudSun, Compass, Gift, HandHeart, Heart, Images, MonitorDown, Ruler, Smartphone, Sparkles, Tag, Trash2, UsersRound, WandSparkles } from "lucide-react";
import { useState } from "react";
import { Signature } from "@/components/brand";
import { DONATE, NAME } from "@/lib/brand";
import { useInstall } from "@/components/service-worker";
import { Button, buttonClass, Row, Sheet } from "@/components/ui";
import { SpreadsheetRow } from "@/components/spreadsheet-button";
import { LookForUpdate, UpdateCard } from "@/components/update";
import { PersonDot, useWardrobe } from "@/components/wardrobe-gate";
import { unwornForAYear } from "@/lib/condition";
import { fromKey, listed } from "@/lib/format";
import releases from "@/lib/releases.json";
import { useStore } from "@/lib/store";

/** Of the app that is running. The first in the list is the newest. */
const VERSION = releases[0]?.version ?? "";
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const GROUP = "rounded-[1.75rem] bg-panel p-2 sm:p-3";

/** Everything about the person and the app, each with its current state, so few pages need opening. */
export function SettingsHub() {
  const wardrobe = useWardrobe();
  const { data: settings } = useStore("settings");
  const { data: status } = useStore("status");
  const { data: update } = useStore("update");
  const { data: photos } = useStore("avatars");
  const { data: items } = useStore("items");
  const { data: fit } = useStore("fit");
  const { data: saved } = useStore("favorites");
  const install = useInstall();
  const [news, setNews] = useState(false);
  if (!wardrobe?.session.person) return null;
  const { person, people, hasPassword } = wardrobe.session;

  const ai = !status || !settings ? "" : !status.aiReady ? "Not connected" : status.providers.gemini ? "Google Gemini is connected" : status.providers.openrouter ? "OpenRouter is connected" : "Running on this computer";

  const measured = fit && (fit.chest || fit.waist || fit.hips || fit.inseam || fit.shoe);
  const leftOut = items?.filter((item) => item.leftOut).length ?? 0;

  const leaving = items?.filter((item) => item.leaving).length ?? 0;
  const unworn = items?.filter(unwornForAYear).length ?? 0;

  return (
    <div className="mx-auto max-w-3xl">
      <header className="flex items-center gap-4">
        <PersonDot name={person.name} className="size-16 text-2xl md:size-20 md:text-3xl" />
        <div className="min-w-0 flex-1">
          <h1 className="-my-2 truncate py-2 text-[2.75rem] leading-[1.05] font-medium md:text-6xl">{person.name}</h1>
          <p className="mt-1 min-h-[1.5em] text-muted">{items && saved && `${count(items.length, "item", "items")}, ${count(saved.length, "saved outfit", "saved outfits")}`}</p>
        </div>
      </header>
      {people.length > 1 && <Button className="mt-4 w-full sm:w-auto" icon={<UsersRound className="size-4" aria-hidden />} onClick={wardrobe.openPeople}>Switch person</Button>}

      <UpdateCard className="mt-7" />
      <div className={`mt-7 ${GROUP}`}>
        <Row href="/settings/style" icon={Heart} title="My style" detail={person.style?.line || (person.taste.styles.length ? listed(person.taste.styles) : "Pick some outfits you like")} />
        <Row href="/settings/fit" icon={Ruler} title="My measurements" detail={!fit || !items ? "\u00a0" : leftOut > 0 ? `${count(leftOut, "item doesn't fit", "items don't fit")} right now` : measured ? "Nothing is left out" : "Hide clothes that don't fit right now"} />
        <Row href="/settings/clearout" icon={Tag} title="Clear out" detail={!items ? "\u00a0" : leaving > 0 ? `${count(leaving, "item", "items")} to sell, donate or recycle` : unworn > 0 ? `${count(unworn, "item", "items")} you haven't worn in a year` : "Check for stains and damage, and sell or donate clothes"} />
        <Row href="/settings/photos" icon={Images} title="My photos" detail={!photos ? "\u00a0" : photos.length ? `${count(photos.length, "photo", "photos")} for trying on outfits` : "Add a photo to see outfits on you"} />
      </div>

      <h2 className="mt-9 mb-3 text-2xl font-medium">Settings</h2>
      <div className={GROUP}>
        <Row href="/settings/ai" icon={Sparkles} title="AI helper" detail={ai || "\u00a0"} />
        <Row href="/settings/weather" icon={CloudSun} title="Weather" detail={!settings ? "\u00a0" : settings.weatherLocationName ? `${settings.weatherLocationName.split(",")[0]}, in °${settings.tempUnit}` : "Set your city"} />
        <Row href="/settings/tryon" icon={WandSparkles} title="Try-on and smoothing" detail={!settings ? "\u00a0" : settings.vtonMode === "mock" ? "A collage next to your photo" : settings.vtonMode === "cloudflare" ? "Realistic, with Cloudflare" : "Realistic, on this computer"} />
        <Row href="/settings/people" icon={UsersRound} title="People and password" detail={`${count(people.length, "person", "people")}, ${hasPassword ? "password on" : "no password"}`} />
      </div>
      <div className={`mt-3 ${GROUP}`}>
        <Row href="/settings/tour" icon={Compass} title={`How ${NAME} works`} detail="Take a one-minute tour" />
        <Row href="/settings/phone" icon={Smartphone} title="Open on your phone" detail="Scan a code with your phone" />
        {install && <Row icon={MonitorDown} title="Install the app here" detail="Get an icon and a window of its own" onClick={() => void install()} />}
        <SpreadsheetRow />
        <Row href="/settings/backup" icon={Archive} title="Backup" detail="Save a copy or move to a new computer" />
        <Row href="/settings/share" icon={Gift} title="Give it to a friend" detail="Share the app, without your clothes or photos" />
        {status?.remover && <Row href="/settings/remove" icon={Trash2} title={`Remove ${NAME}`} detail="Take it off the computer" />}
      </div>
      <div className="mt-12 text-center">
        {DONATE && (
          <div className="mb-10">
            <p className="mx-auto max-w-sm text-balance text-muted">{NAME} is free. If you enjoy it, you can help keep it going.</p>
            <a href={DONATE} target="_blank" rel="noopener noreferrer" className={buttonClass("secondary", "mt-3")}><HandHeart className="size-4" aria-hidden /> Donate</a>
          </div>
        )}
        <Signature line className="mb-3" />
        <Button variant="quiet" title="What's new" onClick={() => setNews(true)}>Version {VERSION}</Button>
        <LookForUpdate />
        {status?.version && status.version !== VERSION && (update?.installed ? (
          <p className="text-sm text-muted">The computer has version {status.version}. <button type="button" className="font-semibold text-accent underline underline-offset-4" onClick={() => window.location.reload()}>Show it here</button></p>
        ) : (
          <p className="text-sm text-muted">Version {status.version} is ready. Restart the app on the computer to get it.</p>
        ))}
      </div>
      {news && (
        <Sheet title="What's new" onClose={() => setNews(false)}>
          <ol className="space-y-6 pt-1">
            {releases.map((release) => (
              <li key={release.version}>
                <h3 className="text-xl font-medium">Version {release.version}</h3>
                <p className="text-sm text-muted">{fromKey(release.date).toLocaleDateString(undefined, { dateStyle: "long" })}</p>
                <ul className="mt-2 list-disc space-y-1 pl-5 marker:text-muted">
                  {release.changes.map((change) => <li key={change}>{change}</li>)}
                </ul>
              </li>
            ))}
          </ol>
        </Sheet>
      )}
    </div>
  );
}
