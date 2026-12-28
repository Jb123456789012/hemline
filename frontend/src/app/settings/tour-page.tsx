"use client";

import { CalendarDays, Check, CirclePlus, CircleUserRound, Heart, Smartphone, Sparkles, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { StepList } from "@/components/first-steps";
import { cloth } from "@/components/garment";
import { Picture } from "@/components/picture";
import { Button, buttonClass, Segmented } from "@/components/ui";
import { useWardrobe } from "@/components/wardrobe-gate";
import { WeatherIcon } from "@/components/weather-icon";
import { basicUrl, BASICS } from "@/lib/basics";
import { NAME } from "@/lib/brand";
import { sentenceCase } from "@/lib/format";
import { t } from "@/lib/i18n";
import { useStore } from "@/lib/store";
import type { WeatherIcon as Weather } from "@/lib/types";
import { colorWord, garment } from "@/lib/words";
import { WayBack } from "./section";

const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const onPhone = () => window.matchMedia("(pointer: coarse)").matches && window.innerWidth < 1024;
const isAndroid = () => navigator.userAgent.includes("Android");
const hasIcon = () => window.matchMedia("(display-mode: standalone)").matches;

/** Counts up while its page is in view, and not at all for someone who prefers no movement. */
function useTurns(on: boolean, every: number, start = 0): number {
  const [turn, setTurn] = useState(start);
  useEffect(() => {
    if (!on || still()) return;
    const timer = setInterval(() => setTurn((n) => n + 1), every);
    return () => clearInterval(timer);
  }, [on, every]);
  return turn;
}

function Drawn({ name, color, className = "" }: { name: string; color: string; className?: string }) {
  const basic = BASICS.find((entry) => entry.name === name);
  return basic ? <Picture src={basicUrl(basic, color)} alt="" draggable={false} className={`garment object-contain ${className}`} /> : null;
}

/** On a phone it takes the height the words leave, so a page always fits the screen. */
const STAGE = "stage relative overflow-hidden rounded-[1.75rem] [container:stage/size] md:h-[min(27rem,100svh-23.25rem)] md:min-h-60";
const TAG = "rounded-full bg-white/90 px-3.5 py-1.5 text-sm font-semibold text-[#5c1226]";

const FLOOR = "repeating-linear-gradient(90deg, rgb(62 33 14 / 0.28) 0 2px, transparent 2px 5.5rem), linear-gradient(120deg, #b98d63, #a3754b)";

/** A photo of something on the floor becomes a piece in the closet. */
function ScanScene({ on }: { on: boolean }) {
  const turn = useTurns(on, 1700, 2) % 4;
  const cut = turn >= 2;
  return (
    <div className={STAGE} style={cloth("green")} aria-hidden>
      <span className={`absolute inset-0 transition-opacity duration-700 ${cut ? "opacity-0" : ""}`} style={{ background: FLOOR }} />
      <span className="absolute inset-x-7 top-4 bottom-15 flex items-center justify-center transition-transform duration-700" style={{ transform: cut ? "none" : "rotate(-9deg) scale(0.92)" }}>
        <Drawn name="sweater" color="green" className="size-full" />
      </span>
      {turn === 1 && <span className="sweep absolute inset-0" />}
      <span className={`absolute inset-x-4 bottom-3.5 flex flex-wrap justify-center gap-2 transition duration-500 ${cut ? "" : "translate-y-3 opacity-0"}`}>
        {[sentenceCase(garment("sweater")), sentenceCase(colorWord("green"))].map((tag) => <span key={tag} className={TAG}>{tag}</span>)}
      </span>
    </div>
  );
}

const DAYS: { icon: Weather; weather: string; top: [string, string]; bottom: [string, string]; shoes: [string, string] }[] = [
  { icon: "snow", get weather() { return t("30° and snow"); }, top: ["puffer jacket", "navy"], bottom: ["jeans", "blue"], shoes: ["boots", "brown"] },
  { icon: "sun", get weather() { return t("84° and sunny"); }, top: ["t-shirt", "coral"], bottom: ["shorts", "khaki"], shoes: ["sandals", "brown"] },
  { icon: "rain", get weather() { return t("55° and rain"); }, top: ["rain jacket", "yellow"], bottom: ["chinos", "navy"], shoes: ["boots", "black"] },
];

/** Beside each other where the stage is wide and low. A higher one has the shoes under the rest. */
function Laid({ look }: { look: Pick<(typeof DAYS)[number], "top" | "bottom" | "shoes"> }) {
  return (
    <span className="absolute inset-x-5 top-4 bottom-17 flex justify-center gap-2.5 high:top-5 high:bottom-19 high:gap-2">
      <span className="flex min-w-0 max-w-56 flex-[1.45] items-center high:flex-[1.2]"><Drawn name={look.top[0]} color={look.top[1]} className="size-full" /></span>
      <span className="flex min-w-0 max-w-72 flex-[1.75] gap-2.5 high:max-w-44 high:flex-1 high:flex-col high:gap-2">
        <span className="min-h-0 min-w-0 flex-1 high:flex-[2.2]"><Drawn name={look.bottom[0]} color={look.bottom[1]} className="size-full" /></span>
        <span className="min-h-0 min-w-0 flex-[0.85] high:flex-1"><Drawn name={look.shoes[0]} color={look.shoes[1]} className="size-full not-high:object-bottom" /></span>
      </span>
    </span>
  );
}

/** Other weather, other clothes. */
function PlanScene({ on }: { on: boolean }) {
  const day = DAYS[useTurns(on, 2600) % DAYS.length] ?? DAYS[0];
  if (!day) return null;
  return (
    <div className={`${STAGE} transition-colors duration-700`} style={cloth(day.top[1])} aria-hidden>
      <span key={day.weather} className="appear absolute inset-0">
        <Laid look={day} />
        <span className={`${TAG} absolute bottom-4 left-1/2 inline-flex -translate-x-1/2 items-center gap-2 py-2 text-base whitespace-nowrap`}><WeatherIcon name={day.icon} className="size-5" /> {day.weather}</span>
      </span>
    </div>
  );
}

/** The two buttons to know, to try out. Nothing is saved. */
function WearScene() {
  const [saved, setSaved] = useState(false);
  const [worn, setWorn] = useState(false);
  return (
    <div className={STAGE} style={cloth("pink")}>
      <span aria-hidden><Laid look={{ top: ["blouse", "pink"], bottom: ["skirt", "burgundy"], shoes: ["heels", "black"] }} /></span>
      <button type="button" aria-label={t("Try the heart")} aria-pressed={saved} onClick={() => setSaved(!saved)} className="absolute top-3 right-3 flex size-11 items-center justify-center rounded-full bg-white/85 text-[#5c1226] transition active:scale-85">
        <Heart key={String(saved)} className={`appear size-5 ${saved ? "fill-current" : ""}`} aria-hidden />
      </button>
      <div className="absolute inset-x-4 bottom-3 flex items-center justify-between gap-3 pl-1 md:bottom-4">
        <p role="status" className="text-sm font-semibold text-[#5c1226]">{saved && worn ? t("That's it") : saved || worn ? t("Now try the other one") : t("Try both buttons")}</p>
        <Button variant="primary" aria-pressed={worn} className="min-w-38 bg-[#5c1226]! text-white!" icon={worn ? <Check className="size-4" aria-hidden /> : undefined} onClick={() => setWorn(!worn)}>{worn ? t("Worn today") : t("Wear today")}</Button>
      </div>
    </div>
  );
}

/** The same outfit as clothes and as worn. */
function TryOnScene({ on, men }: { on: boolean; men: boolean }) {
  const [chosen, setChosen] = useState<"you" | "clothes" | null>(null);
  const turn = useTurns(on && chosen === null, 2400);
  const side = chosen ?? (turn % 2 ? "you" : "clothes");
  return (
    <div className={STAGE} style={cloth("yellow")}>
      <span aria-hidden className={`absolute inset-0 transition-opacity duration-500 ${side === "clothes" ? "" : "opacity-0"}`}><Laid look={{ top: ["sweater", "yellow"], bottom: ["jeans", "light blue"], shoes: ["sneakers", "red"] }} /></span>
      <Picture src={men ? "/looks/s07m.webp" : "/looks/s07.webp"} alt="" className={`absolute top-3 left-1/2 h-[calc(100%-5rem)] w-auto max-w-none -translate-x-1/2 rounded-2xl md:top-4 md:h-[calc(100%-5.75rem)] transition-opacity duration-500 ${side === "you" ? "" : "opacity-0"}`} />
      <Segmented label={t("Show")} value={side} onChange={setChosen} options={[{ value: "you", label: t("On you") }, { value: "clothes", label: t("Clothes") }]} className="absolute! bottom-3 left-1/2 -translate-x-1/2 shadow-lg md:bottom-4" />
    </div>
  );
}

function PhoneScene() {
  return (
    <div className={STAGE} style={cloth("blue")} aria-hidden>
      <span className="absolute top-6 left-1/2 block h-[34rem] w-60 -translate-x-1/2 rounded-[2.5rem] border-[7px] border-[#260d13] bg-linear-to-b from-[#f7e9ea] to-[#cfe2f6] p-6 shadow-2xl">
        <span className="grid grid-cols-3 gap-4">
          <span className="aspect-square rounded-2xl bg-white/60" />
          <span className="text-center text-[0.6875rem] font-semibold text-[#260d13]"><Picture src="/icons/icon.svg" alt="" className="mb-1 aspect-square w-full rounded-2xl shadow-lg" />{NAME}</span>
          {[0, 1, 2, 3].map((n) => <span key={n} className="aspect-square rounded-2xl bg-white/60" />)}
        </span>
      </span>
    </div>
  );
}

interface Chapter {
  title: string;
  text: ReactNode;
  tip?: ReactNode;
  /** The tab it happens in. */
  where: { icon: LucideIcon; label: string };
  scene: (on: boolean) => ReactNode;
}

/** The tab a page is about, with the same icon as in the bar. */
function Where({ icon: Icon, label }: Chapter["where"]) {
  return <p className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold text-accent md:mb-2 max-md:short:hidden"><Icon className="size-4" aria-hidden /> {t("Under {label}", { label })}</p>;
}

/** The line under the logo, one page at a time, and then what to do first. Every page moves by itself, and some answer to a tap. */
export function TourPage() {
  const { data: status } = useStore("status");
  const men = useWardrobe()?.session.person?.taste.who === "men";
  const [phone] = useState(onPhone);
  const row = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(0);

  const chapters: Chapter[] = [
    {
      title: t("Scan it."),
      text: t("Lay an item flat and take a photo. Hemline removes the background for you."),
      tip: t("The free AI helper fills in the type, color and brand. No time for photos? Start with basics."),
      where: { icon: CirclePlus, label: t("Add") },
      scene: (on) => <ScanScene on={on} />,
    },
    {
      title: t("Plan it."),
      text: t("Get outfits from your own clothes, based on the weather and your mood."),
      tip: <>{t("Open|before the name of a tab")} <CalendarDays className="mb-0.5 inline size-4" aria-hidden /> {t("Plan to do your whole week, or to pack for a trip.")}</>,
      where: { icon: Sparkles, label: t("Today") },
      scene: (on) => <PlanScene on={on} />,
    },
    {
      title: t("Wear it."),
      text: t("Tap Wear today and you'll see those clothes less for a while. Tap the heart to save an outfit."),
      tip: t("Want to change something? Tap the three dots. {NAME} learns what you like.", { NAME }),
      where: { icon: Sparkles, label: t("Today") },
      scene: () => <WearScene />,
    },
    {
      title: t("See it on you."),
      text: t("Add a photo of yourself, then tap Try it on under any outfit."),
      tip: status && (status.vtonMode === "mock" ? t("You'll see a collage. For a realistic picture, open Try-on and smoothing under You.") : t("It takes a few minutes. You'll get a message when it's ready.")),
      where: { icon: CircleUserRound, label: t("You") },
      scene: (on) => <TryOnScene on={on} men={men} />,
    },
    {
      title: t("Take it with you."),
      text: phone ? (hasIcon() ? t("{NAME} is on your Home Screen, so you're all set.", { NAME }) : isAndroid() ? t("In Chrome, tap the three dots, then Add to Home screen.") : t("In Safari, tap Share, then View More, then Add to Home Screen.")) : t("Point your phone's camera at the code to open Hemline there."),
      tip: `${phone && !hasIcon() && !isAndroid() ? `${t("Don't see Share? Tap the three dots first.")} ` : ""}${phone ? t("Your clothes stay on the computer, so keep it on while you use {NAME}.", { NAME }) : t("Your clothes stay on this computer, so keep it on while you use {NAME}.", { NAME })}`,
      where: { icon: CircleUserRound, label: t("You") },
      scene: () => <PhoneScene />,
    },
  ];
  const last = chapters.length;

  function show(n: number) {
    row.current?.scrollTo({ left: n * row.current.clientWidth, behavior: still() ? "auto" : "smooth" });
  }

  return (
    // As high as the room between the top and the tab bar, so nothing needs scrolling.
    <div className="mx-auto max-w-5xl max-md:flex max-md:h-[max(100svh-2.75rem-env(safe-area-inset-top)-var(--bar-top),26rem)] max-md:flex-col">
      <WayBack className="self-start" />
      <h1 className="sr-only">{t("How {NAME} works", { NAME })}</h1>
      <div
        // Relative, or hidden text on a page further on would make the whole screen wide.
        ref={row}
        onScroll={(event) => setAt(Math.round(event.currentTarget.scrollLeft / event.currentTarget.clientWidth))}
        className="relative -mx-5 mt-1 flex snap-x snap-mandatory overflow-x-auto overflow-y-hidden overscroll-x-contain [scrollbar-width:none] max-md:grid max-md:min-h-0 max-md:flex-1 max-md:auto-cols-[100%] max-md:grid-flow-col max-md:grid-rows-[minmax(0,1fr)_auto] sm:-mx-8 md:mt-2"
      >
        {chapters.map(({ title, text, tip, where, scene }, n) => (
          <section key={title} aria-label={title} inert={n !== at} className="grid w-full shrink-0 snap-center gap-x-12 gap-y-5 px-5 max-md:row-span-2 max-md:grid-rows-subgrid sm:px-8 md:grid-cols-2 md:items-center short:gap-y-3">
            {scene(n === at)}
            <div>
              <Where {...where} />
              <h2 className="text-[2.75rem] leading-none font-medium md:text-7xl max-md:short:text-4xl">{title}</h2>
              <p className="mt-2.5 text-lg leading-snug text-pretty md:mt-5 max-md:short:text-base">{text}</p>
              <p className="mt-2 min-h-[2lh] leading-snug text-pretty text-muted md:mt-3 md:leading-normal">{tip}</p>
              {n === last - 1 && !phone && <Link href="/settings/phone" transitionTypes={["forward"]} className={buttonClass("secondary", "mt-4")}><Smartphone className="size-4" aria-hidden /> {t("Show the code")}</Link>}
            </div>
          </section>
        ))}
        <section aria-label={t("Your turn")} inert={at !== last} className="flex w-full shrink-0 snap-center flex-col px-5 max-md:row-span-2 sm:px-8 md:grid md:grid-cols-2 md:items-center md:gap-x-12">
          <div className="md:order-1">
            <Where icon={Sparkles} label={t("Today")} />
            <h2 className="mb-2.5 text-[2.75rem] leading-none font-medium md:text-7xl max-md:short:text-4xl">{t("Your turn.")}</h2>
          </div>
          <StepList />
        </section>
      </div>
      <p role="status" className="sr-only">{t("Page {page} of {pages}: {title}", { page: at + 1, pages: last + 1, title: chapters[at]?.title ?? t("Your turn.") })}</p>
      <div className="mt-4 grid grid-cols-[1fr_auto_1fr] items-center gap-3 md:mt-6 short:mt-3">
        <Button variant="quiet" className={`-ml-5 justify-self-start ${at === 0 ? "invisible" : ""}`} onClick={() => show(at - 1)}>{t("Back")}</Button>
        <span className="flex gap-2" aria-hidden>
          {[...chapters, null].map((_, n) => <span key={n} className={`h-2 rounded-full transition-all duration-300 ${n === at ? "w-6 bg-accent" : "w-2 bg-line"}`} />)}
        </span>
        {at === last ? <Link href="/" transitionTypes={["back"]} className={buttonClass("primary", "justify-self-end")}>{t("Go to Today")}</Link> : <Button variant="primary" className="min-w-24 justify-self-end" onClick={() => show(at + 1)}>{t("Next")}</Button>}
      </div>
    </div>
  );
}
