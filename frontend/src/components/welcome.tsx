"use client";

import { Camera, ChevronLeft, Compass, Shirt } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { refresh, useStore } from "@/lib/store";
import type { Person, Session, Taste } from "@/lib/types";
import { BasicTile } from "./basic-tile";
import { Logo } from "./brand";
import { AiPrivacy, GeminiKey } from "./gemini-key";
import { PlaceSearch } from "./place-search";
import { StylePicker } from "./style-picker";
import { useToast } from "./toast";
import { Button, inputClass } from "./ui";

type Step = "hello" | "style" | "city" | "ai" | "clothes";

/**
 * The first few minutes. Every step can be skipped, and only asks what the app doesn't know yet:
 * the city and the AI are shared, so the second person in a home has fewer of them.
 */
export function Welcome({ person, alone, onDone }: { person: Person; alone: boolean; onDone: (session: Session) => void }) {
  const router = useRouter();
  const { fail } = useToast();
  const { data: status } = useStore("status");
  const { data: items } = useStore("items");
  const unnamed = person.name === "Me" && alone;
  const [name, setName] = useState(unnamed ? "" : person.name);
  const [taste, setTaste] = useState(person.taste);
  const undo = useRef<(() => boolean) | null>(null);
  const [at, setAt] = useState(0);
  const [busy, setBusy] = useState(false);
  const top = useRef<HTMLDivElement>(null);
  // Settled at the first answer, or a step would vanish from under the person who just completed it.
  const steps = useRef<Step[] | null>(null);
  if (!steps.current && status) steps.current = ["hello", "style", ...(status.locationSet ? [] : ["city" as const]), ...(status.aiReady ? [] : ["ai" as const]), "clothes"];
  const all = steps.current ?? ["hello"];
  const step = all[at] ?? "hello";

  useEffect(() => {
    window.scrollTo(0, 0);
    if (at > 0) top.current?.focus({ preventScroll: true });
  }, [at]);

  const next = () => setAt((n) => n + 1);

  async function run(action: () => Promise<unknown>, then: () => void = next) {
    setBusy(true);
    try {
      await action();
      then();
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  }

  /** Every way out leads into the app, and this isn't shown again. */
  const finish = (path: string) =>
    run(async () => {
      await api.updatePerson(person.id, { setUp: true });
      const session = await api.session();
      router.push(path);
      onDone(session);
    }, () => undefined);

  function start(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      if (name.trim() && name.trim() !== person.name) await api.updatePerson(person.id, { name });
      if (!steps.current) await refresh("status");
    });
  }

  /** Kept even when they stop halfway: a few picks say more than none. */
  const learn = (picked: Taste | null) =>
    picked
      ? run(async () => {
          await api.updatePerson(person.id, { taste: picked });
          setTaste(picked);
        })
      : next();

  const skip = <Button variant="quiet" className="min-w-0 grow" onClick={next}>{t("Skip for now")}</Button>;

  return (
    <div className="mx-auto flex min-h-svh w-full max-w-xl flex-col px-6 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-[max(1.25rem,calc(env(safe-area-inset-bottom)+0.5rem))]">
      {at === 0 && <div className="flex min-h-11 items-center"><Logo className="text-xl" /></div>}
      <div className={`min-h-11 items-center ${at === 0 ? "hidden" : "flex"}`}>
        <button type="button" aria-label={t("Back")} onClick={() => undo.current?.() || setAt(at - 1)} className="-ml-2.5 flex size-11 items-center justify-center rounded-full text-accent"><ChevronLeft className="size-6" aria-hidden /></button>
        <div role="img" aria-label={t("Step {at} of {total}", { at, total: all.length - 1 })} className="mx-auto flex gap-2 pr-8">
          {all.slice(1).map((name, n) => <span key={name} className={`h-1.5 rounded-full transition-all duration-500 ${n + 1 === at ? "w-9 bg-accent" : n + 1 < at ? "w-5 bg-accent/45" : "w-5 bg-line"}`} />)}
        </div>
      </div>
      <main ref={top} tabIndex={-1} key={step} className="rise flex flex-1 flex-col pt-4 outline-none short:pt-2">
        {step === "hello" && (
          <form onSubmit={start} className="flex flex-1 flex-col justify-center">
            <Rack />
            <h1 className="mt-8 text-5xl leading-[1.02] font-medium text-balance sm:text-6xl max-sm:short:mt-4 max-sm:short:text-4xl">{unnamed ? t("Know what to wear every day") : t("Hi {name}, this is your closet", { name: person.name })}</h1>
            <p className="mt-4 text-lg leading-snug text-muted max-sm:short:mt-2.5 max-sm:short:text-base">{t("Keep track of your clothes and get outfit ideas for the weather and your style. Setup takes a couple of minutes.")}</p>
            {unnamed && (
              <label className="mt-6 block max-sm:short:mt-4">
                <span className="mb-1.5 block font-medium">{t("What should we call you?")}</span>
                <input className={inputClass} value={name} maxLength={40} autoComplete="given-name" placeholder={t("Your first name")} onChange={(e) => setName(e.target.value)} />
              </label>
            )}
            <Button type="submit" variant="primary" className="mt-6 w-full max-sm:short:mt-4" busy={busy} disabled={unnamed && !name.trim()}>{t("Get started")}</Button>
          </form>
        )}
        {step === "style" && <StylePicker taste={taste} undo={undo} doneLabel={t("Next")} busy={busy} onDone={(picked) => void learn(picked)} onQuit={(picked) => void learn(picked)} />}
        {step === "city" && (
          <Page title={t("Where do you live?")} text={t("This is only used to check the weather, so your outfits match it.")} actions={skip}>
            <PlaceSearch
              label={t("City or ZIP code")}
              onChoose={async (place) => {
                try {
                  await api.updateSettings({ weatherLat: place.lat, weatherLon: place.lon, weatherLocationName: place.name });
                  for (const key of ["weather", "settings", "plan"] as const) void refresh(key);
                  next();
                  return true;
                } catch (error) {
                  fail(error);
                  return false;
                }
              }}
            />
          </Page>
        )}
        {step === "ai" && (
          <Page title={t("Let AI fill in the details")} text={t("This is optional. Google's free AI can fill in the type, color, brand and size from your photos.")} actions={skip}>
            <GeminiKey
              onConnected={() => {
                for (const key of ["status", "settings"] as const) void refresh(key);
                next();
              }}
            />
            <AiPrivacy />
          </Page>
        )}
        {step === "clothes" && (
          <Page title={items && items.length > 0 ? t("You're all set") : t("Now add your clothes")} text={items && items.length > 0 ? t("Your closet is ready. Add more whenever you like.") : t("Start with what you wore this week. Five or six items is plenty.")} actions={<Button variant={items && items.length > 0 ? "primary" : "quiet"} className="w-full" busy={busy} onClick={() => void finish("/")}>{items && items.length > 0 ? t("Open my closet") : t("Look around first")}</Button>}>
            <div className="grid gap-3">
              <Choice icon={<Camera className="size-7" strokeWidth={1.7} aria-hidden />} title={t("Take photos")} text={t("Lay an item flat and Hemline removes the background.")} disabled={busy} onClick={() => void finish("/scan")} />
              <Choice icon={<Shirt className="size-7" strokeWidth={1.7} aria-hidden />} title={t("Start with basics")} text={t("Tap the clothes you own. No photos needed.")} disabled={busy} onClick={() => void finish("/scan#basics")} />
              <Choice icon={<Compass className="size-7" strokeWidth={1.7} aria-hidden />} title={t("See how it works")} text={t("Take a one-minute tour first.")} disabled={busy} onClick={() => void finish("/settings/tour")} />
            </div>
          </Page>
        )}
      </main>
    </div>
  );
}

function Page({ title, text, children, actions }: { title: string; text: string; children: ReactNode; actions: ReactNode }) {
  return (
    <>
      <h1 className="text-[2.75rem] leading-[1.05] font-medium text-balance max-sm:short:text-4xl">{title}</h1>
      <p className="mt-3 mb-6 text-muted max-sm:short:mb-4">{text}</p>
      <div className="flex-1">{children}</div>
      {/* The way on stays in view on a step that is longer than the screen. */}
      <div className="sticky bottom-0 mt-3 -mb-[max(1.25rem,calc(env(safe-area-inset-bottom)+0.5rem))] flex gap-2 bg-canvas pt-3 pb-[max(1.25rem,calc(env(safe-area-inset-bottom)+0.5rem))]">{actions}</div>
    </>
  );
}

function Choice({ icon, title, text, onClick, disabled }: { icon: ReactNode; title: string; text: string; onClick: () => void; disabled: boolean }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} className="flex items-center gap-4 rounded-[1.75rem] bg-panel p-3 text-left transition hover:brightness-97 active:scale-[0.98] dark:hover:brightness-115">
      <span className="flex size-14 shrink-0 items-center justify-center rounded-2xl bg-accent-soft text-accent">{icon}</span>
      <span>
        <span className="block text-lg leading-snug font-semibold">{title}</span>
        <span className="mt-0.5 block text-sm text-muted">{text}</span>
      </span>
    </button>
  );
}

const OUTFITS = [
  [["sweater", "green"], ["jeans", "blue"], ["boots", "brown"]],
  [["t-shirt", "white"], ["chinos", "navy"], ["sneakers", "red"]],
  [["blouse", "pink"], ["skirt", "burgundy"], ["heels", "black"]],
  [["denim jacket", "light blue"], ["leggings", "black"], ["running shoes", "yellow"]],
] as const;

/** Goes through a few outfits by itself, which says what the app does faster than words. */
function Rack() {
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = setInterval(() => setTurn((n) => n + 1), 2400);
    return () => clearInterval(timer);
  }, []);
  const outfit = OUTFITS[turn % OUTFITS.length] ?? OUTFITS[0];
  return (
    <div className="grid grid-cols-3 gap-2.5 max-sm:short:mx-auto max-sm:short:w-64" aria-hidden>
      {outfit.map(([name, color], n) => (
        <span key={name} className={`appear block ${n === 1 ? "mt-7" : "mb-7"}`} style={{ "--wait": `${n * 110}ms` } as CSSProperties}>
          <BasicTile name={name} color={color} className="aspect-[3/4] p-3.5" />
        </span>
      ))}
    </div>
  );
}
