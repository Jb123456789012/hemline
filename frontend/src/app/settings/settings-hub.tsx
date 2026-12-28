"use client";

import { Archive, CloudSun, Compass, Gift, HandHeart, Heart, Images, Languages, MonitorDown, Ruler, Smartphone, Sparkles, Tag, Trash2, UsersRound, WandSparkles } from "lucide-react";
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
import { languageCode, LANGUAGES, locale, plural, t } from "@/lib/i18n";
import releases from "@/lib/releases.json";
import { useStore } from "@/lib/store";

/** Of the app that is running. The first in the list is the newest. */
const VERSION = releases[0]?.version ?? "";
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

  const ai = !status || !settings ? "" : !status.aiReady ? t("Not connected") : status.providers.gemini ? t("{names} is connected", { names: "Google Gemini" }) : status.providers.openrouter ? t("{names} is connected", { names: "OpenRouter" }) : t("Running on this computer");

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
          <p className="mt-1 min-h-[1.5em] text-muted">{items && saved && `${plural(items.length, "{n} item", "{n} items")}, ${plural(saved.length, "{n} saved outfit", "{n} saved outfits")}`}</p>
        </div>
      </header>
      {people.length > 1 && <Button className="mt-4 w-full sm:w-auto" icon={<UsersRound className="size-4" aria-hidden />} onClick={wardrobe.openPeople}>{t("Switch person")}</Button>}

      <UpdateCard className="mt-7" />
      <div className={`mt-7 ${GROUP}`}>
        <Row href="/settings/style" icon={Heart} title={t("My style")} detail={person.style?.line || (person.taste.styles.length ? listed(person.taste.styles) : t("Pick some outfits you like"))} />
        <Row href="/settings/fit" icon={Ruler} title={t("My measurements")} detail={!fit || !items ? "\u00a0" : leftOut > 0 ? plural(leftOut, "{n} item doesn't fit right now", "{n} items don't fit right now") : measured ? t("Nothing is left out") : t("Hide clothes that don't fit right now")} />
        <Row href="/settings/clearout" icon={Tag} title={t("Clear out")} detail={!items ? "\u00a0" : leaving > 0 ? plural(leaving, "{n} item to sell, donate or recycle", "{n} items to sell, donate or recycle") : unworn > 0 ? plural(unworn, "{n} item you haven't worn in a year", "{n} items you haven't worn in a year") : t("Check for stains and damage, and sell or donate clothes")} />
        <Row href="/settings/photos" icon={Images} title={t("My photos")} detail={!photos ? "\u00a0" : photos.length ? plural(photos.length, "{n} photo for trying on outfits", "{n} photos for trying on outfits") : t("Add a photo to see outfits on you")} />
      </div>

      <h2 className="mt-9 mb-3 text-2xl font-medium">{t("Settings")}</h2>
      <div className={GROUP}>
        <Row href="/settings/ai" icon={Sparkles} title={t("AI helper")} detail={ai || "\u00a0"} />
        <Row href="/settings/weather" icon={CloudSun} title={t("Weather")} detail={!settings ? "\u00a0" : settings.weatherLocationName ? t("{city}, in °{tempUnit}", { city: settings.weatherLocationName.split(",")[0] ?? "", tempUnit: settings.tempUnit }) : t("Set your city")} />
        <Row href="/settings/tryon" icon={WandSparkles} title={t("Try-on and smoothing")} detail={!settings ? "\u00a0" : settings.vtonMode === "mock" ? t("A collage next to your photo") : settings.vtonMode === "cloudflare" ? t("Realistic, with Cloudflare") : t("Realistic, on this computer")} />
        <Row href="/settings/language" icon={Languages} title={t("Language")} detail={LANGUAGES.find(({ code }) => code === languageCode())?.name} />
        <Row href="/settings/people" icon={UsersRound} title={t("People and password")} detail={`${plural(people.length, "{n} person", "{n} people")}, ${hasPassword ? t("password on") : t("no password")}`} />
      </div>
      <div className={`mt-3 ${GROUP}`}>
        <Row href="/settings/tour" icon={Compass} title={t("How {NAME} works", { NAME })} detail={t("Take a one-minute tour")} />
        <Row href="/settings/phone" icon={Smartphone} title={t("Open on your phone")} detail={t("Scan a code with your phone")} />
        {install && <Row icon={MonitorDown} title={t("Install the app here")} detail={t("Get an icon and a window of its own")} onClick={() => void install()} />}
        <SpreadsheetRow />
        <Row href="/settings/backup" icon={Archive} title={t("Backup")} detail={t("Save a copy or move to a new computer")} />
        <Row href="/settings/share" icon={Gift} title={t("Give it to a friend")} detail={t("Share the app, without your clothes or photos")} />
        {status?.remover && <Row href="/settings/remove" icon={Trash2} title={t("Remove {NAME}", { NAME })} detail={t("Take it off the computer")} />}
      </div>
      <div className="mt-12 text-center">
        {DONATE && (
          <div className="mb-10">
            <p className="mx-auto max-w-sm text-balance text-muted">{t("{NAME} is free. If you enjoy it, you can help keep it going.", { NAME })}</p>
            <a href={DONATE} target="_blank" rel="noopener noreferrer" className={buttonClass("secondary", "mt-3")}><HandHeart className="size-4" aria-hidden /> {t("Donate")}</a>
          </div>
        )}
        <Signature line className="mb-3" />
        <Button variant="quiet" title={t("What's new")} onClick={() => setNews(true)}>{t("Version {VERSION}", { VERSION })}</Button>
        <LookForUpdate />
        {status?.version && status.version !== VERSION && (update?.installed ? (
          <p className="text-sm text-muted">{t("The computer has version {version}.", { version: status.version })} <button type="button" className="font-semibold text-accent underline underline-offset-4" onClick={() => window.location.reload()}>{t("Show it here")}</button></p>
        ) : (
          <p className="text-sm text-muted">{t("Version {version} is ready. Restart the app on the computer to get it.", { version: status.version })}</p>
        ))}
      </div>
      {news && (
        <Sheet title={t("What's new")} onClose={() => setNews(false)}>
          <ol className="space-y-6 pt-1">
            {releases.map((release) => (
              <li key={release.version}>
                <h3 className="text-xl font-medium">{t("Version {version}", { version: release.version })}</h3>
                <p className="text-sm text-muted">{fromKey(release.date).toLocaleDateString(locale(), { dateStyle: "long" })}</p>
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
