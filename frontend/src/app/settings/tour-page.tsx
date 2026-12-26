"use client";

import { CalendarDays, Check, ChevronLeft, CirclePlus, CircleUserRound, Heart, Smartphone, Sparkles, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { StepList } from "@/components/first-steps";
import { cloth } from "@/components/garment";
import { Picture } from "@/components/picture";
import { Button, buttonClass, Segmented } from "@/components/ui";
import { WeatherIcon } from "@/components/weather-icon";
import { basicUrl, BASICS } from "@/lib/basics";
import { NAME } from "@/lib/brand";
import { useStore } from "@/lib/store";
import type { WeatherIcon as Weather } from "@/lib/types";

const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const onPhone = () => window.matchMedia("(pointer: coarse)").matches && window.innerWidth < 1024;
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

const STAGE = "stage relative h-[min(100dvh-31rem,22rem)] min-h-44 overflow-hidden rounded-[1.75rem] md:h-[27rem]";
const TAG = "rounded-full bg-white/90 px-3.5 py-1.5 text-sm font-semibold text-[#5c1226]";

const FLOOR = "repeating-linear-gradient(90deg, rgb(62 33 14 / 0.28) 0 2px, transparent 2px 5.5rem), linear-gradient(120deg, #b98d63, #a3754b)";

/** A photo of something on the floor becomes a piece in the closet. */
function ScanScene({ on }: { on: boolean }) {
  const turn = useTurns(on, 1700, 2) % 4;
  const cut = turn >= 2;
  return (
    <div className={STAGE} style={cloth("green")} aria-hidden>
      <span className={`absolute inset-0 transition-opacity duration-700 ${cut ? "opacity-0" : ""}`} style={{ background: FLOOR }} />
      <span className="absolute inset-x-7 top-5 bottom-16 flex items-center justify-center transition-transform duration-700" style={{ transform: cut ? "none" : "rotate(-9deg) scale(0.92)" }}>
        <Drawn name="sweater" color="green" className="size-full" />
      </span>
      {turn === 1 && <span className="sweep absolute inset-0" />}
      <span className={`absolute inset-x-4 bottom-4 flex flex-wrap justify-center gap-2 transition duration-500 ${cut ? "" : "translate-y-3 opacity-0"}`}>
        {["Sweater", "Green"].map((tag) => <span key={tag} className={TAG}>{tag}</span>)}
      </span>
    </div>
  );
}

const DAYS: { icon: Weather; weather: string; top: [string, string]; bottom: [string, string]; shoes: [string, string] }[] = [
  { icon: "snow", weather: "30° and snow", top: ["puffer jacket", "navy"], bottom: ["jeans", "blue"], shoes: ["boots", "brown"] },
  { icon: "sun", weather: "84° and sunny", top: ["t-shirt", "coral"], bottom: ["shorts", "khaki"], shoes: ["sandals", "brown"] },
  { icon: "rain", weather: "55° and rain", top: ["rain jacket", "yellow"], bottom: ["chinos", "navy"], shoes: ["boots", "black"] },
];

function Laid({ look, raised = false }: { look: Pick<(typeof DAYS)[number], "top" | "bottom" | "shoes">; raised?: boolean }) {
  return (
    <span className={`absolute inset-x-5 top-5 flex justify-center gap-2 ${raised ? "bottom-20" : "bottom-5"}`}>
      <span className="flex min-w-0 max-w-56 flex-[1.2] items-center"><Drawn name={look.top[0]} color={look.top[1]} className="size-full" /></span>
      <span className="flex min-w-0 max-w-44 flex-1 flex-col gap-2">
        <span className="min-h-0 flex-[2.2]"><Drawn name={look.bottom[0]} color={look.bottom[1]} className="size-full" /></span>
        <span className="min-h-0 flex-1"><Drawn name={look.shoes[0]} color={look.shoes[1]} className="size-full" /></span>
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
        <Laid look={day} raised />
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
      <span aria-hidden><Laid look={{ top: ["blouse", "pink"], bottom: ["skirt", "burgundy"], shoes: ["heels", "black"] }} raised /></span>
      <button type="button" aria-label="Try the heart" aria-pressed={saved} onClick={() => setSaved(!saved)} className="absolute top-3 right-3 flex size-11 items-center justify-center rounded-full bg-white/85 text-[#5c1226] transition active:scale-85">
        <Heart key={String(saved)} className={`appear size-5 ${saved ? "fill-current" : ""}`} aria-hidden />
      </button>
      <Button variant="primary" aria-pressed={worn} className="absolute! bottom-4 left-1/2 min-w-40 -translate-x-1/2" icon={worn ? <Check className="size-4" aria-hidden /> : undefined} onClick={() => setWorn(!worn)}>{worn ? "Worn today" : "Wear today"}</Button>
      <p role="status" className="absolute top-4 left-4 text-sm font-semibold text-[#5c1226]">{saved && worn ? "Just like that" : saved || worn ? "And the other one" : "Try the buttons"}</p>
    </div>
  );
}

/** The same outfit as clothes and as worn. */
function TryOnScene({ on }: { on: boolean }) {
  const [chosen, setChosen] = useState<"you" | "clothes" | null>(null);
  const turn = useTurns(on && chosen === null, 2400);
  const side = chosen ?? (turn % 2 ? "you" : "clothes");
  return (
    <div className={STAGE} style={cloth("yellow")}>
      <span aria-hidden className={`absolute inset-0 transition-opacity duration-500 ${side === "clothes" ? "" : "opacity-0"}`}><Laid look={{ top: ["sweater", "yellow"], bottom: ["jeans", "light blue"], shoes: ["sneakers", "red"] }} raised /></span>
      <Picture src="/looks/s07.webp" alt="" className={`absolute top-4 bottom-[4.75rem] left-1/2 h-[calc(100%-5.75rem)] w-auto max-w-none -translate-x-1/2 rounded-2xl transition-opacity duration-500 ${side === "you" ? "" : "opacity-0"}`} />
      <Segmented label="Show" value={side} onChange={setChosen} options={[{ value: "you", label: "On you" }, { value: "clothes", label: "Clothes" }]} className="absolute! bottom-4 left-1/2 -translate-x-1/2 shadow-lg" />
    </div>
  );
}

function PhoneScene() {
  return (
    <div className={STAGE} style={cloth("blue")} aria-hidden>
      <span className="absolute top-8 left-1/2 block h-[34rem] w-60 -translate-x-1/2 rounded-[2.5rem] border-[7px] border-[#260d13] bg-linear-to-b from-[#f7e9ea] to-[#cfe2f6] p-6 shadow-2xl">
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
  where?: { icon: LucideIcon; label: string };
  scene: (on: boolean) => ReactNode;
}

/** The line under the logo, one page at a time, and then what to do first. Every page moves by itself, and some answer to a tap. */
export function TourPage() {
  const { data: status } = useStore("status");
  const [phone] = useState(onPhone);
  const row = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(0);

  const chapters: Chapter[] = [
    {
      title: "Scan it.",
      text: "Lay a piece flat and take a photo. The background disappears, and the piece hangs in your closet.",
      tip: status?.aiReady ? "The AI helper fills in the type, color and brand. In a hurry? Tap basics you own instead." : "In a hurry? Tap basics you own instead. With the free AI helper under You, the type, color and brand fill themselves in.",
      where: { icon: CirclePlus, label: "Add" },
      scene: (on) => <ScanScene on={on} />,
    },
    {
      title: "Plan it.",
      text: "Today puts looks together from your own clothes, for the weather outside and the mood you pick.",
      tip: <>Want to think ahead? <CalendarDays className="mb-0.5 inline size-4" aria-hidden /> Plan does your whole week at once, and packs for a trip.</>,
      where: { icon: Sparkles, label: "Today" },
      scene: (on) => <PlanScene on={on} />,
    },
    {
      title: "Wear it.",
      text: "Tap Wear today, and those clothes take a break before they come up again. The heart keeps a look for later.",
      tip: `Not quite right? The three dots change a piece or turn the look down. ${NAME} learns from what you wear, keep and turn down.`,
      where: { icon: Sparkles, label: "Today" },
      scene: () => <WearScene />,
    },
    {
      title: "See it on you.",
      text: "Add a photo of yourself, then tap Try it on under any look.",
      tip: status?.vtonMode === "mock" ? status.mac ? "You get a collage beside your photo." : "You get a collage beside your photo. If the computer has a strong NVIDIA graphics card, Try-on under You can make it look real." : "It takes a few minutes. You can do other things meanwhile, and a message tells you when it's ready.",
      where: { icon: CircleUserRound, label: "You" },
      scene: (on) => <TryOnScene on={on} />,
    },
    {
      title: "Take it along.",
      text: phone ? (hasIcon() ? `${NAME} is on your Home Screen, so your closet comes along.` : `Give ${NAME} its own icon. On an iPhone, tap Share in Safari, then Add to Home Screen. On Android, open the menu with three dots in Chrome.`) : "Point your phone's camera at the code, and your closet comes along.",
      tip: `Your clothes and photos stay on ${phone ? "the" : "this"} computer, so keep it on while you use ${NAME}.`,
      scene: () => <PhoneScene />,
    },
  ];
  const last = chapters.length;

  function show(n: number) {
    row.current?.scrollTo({ left: n * row.current.clientWidth, behavior: still() ? "auto" : "smooth" });
  }

  return (
    <div className="mx-auto max-w-5xl">
      <Link href="/settings" transitionTypes={["back"]} className="-ml-2 inline-flex min-h-11 items-center gap-1 pr-3 font-semibold text-accent"><ChevronLeft className="size-5" aria-hidden /> You</Link>
      <h1 className="sr-only">How {NAME} works</h1>
      <div
        // Relative, or hidden text on a page further on would make the whole screen wide.
        ref={row}
        onScroll={(event) => setAt(Math.round(event.currentTarget.scrollLeft / event.currentTarget.clientWidth))}
        className="relative -mx-5 mt-2 flex snap-x snap-mandatory overflow-x-auto overflow-y-hidden [scrollbar-width:none] sm:-mx-8"
      >
        {chapters.map(({ title, text, tip, where, scene }, n) => (
          <section key={title} aria-label={title} inert={n !== at} className="grid w-full shrink-0 snap-center content-start gap-x-12 gap-y-6 px-5 sm:px-8 md:grid-cols-2 md:items-center">
            {scene(n === at)}
            <div>
              {where && <p className="mb-2 inline-flex items-center gap-1.5 text-sm font-semibold text-accent"><where.icon className="size-4" aria-hidden /> Under {where.label}</p>}
              <h2 className="text-5xl leading-none font-medium md:text-7xl">{title}</h2>
              <p className="mt-3 text-lg leading-snug md:mt-5">{text}</p>
              {tip && <p className="mt-3 text-muted">{tip}</p>}
              {n === last - 1 && !phone && <Link href="/settings/phone" transitionTypes={["forward"]} className={buttonClass("secondary", "mt-4")}><Smartphone className="size-4" aria-hidden /> Show the code</Link>}
            </div>
          </section>
        ))}
        <section aria-label="Your turn" inert={at !== last} className="w-full shrink-0 snap-center px-5 sm:px-8">
          <div className="mx-auto max-w-xl">
            <h2 className="mb-3 text-5xl leading-none font-medium md:text-7xl">Your turn.</h2>
            <StepList />
          </div>
        </section>
      </div>
      <p role="status" className="sr-only">Page {at + 1} of {last + 1}: {chapters[at]?.title ?? "Your turn."}</p>
      <div className="sticky bottom-[calc(5.25rem+env(safe-area-inset-bottom))] mt-4 flex items-center justify-between gap-3 bg-canvas py-2 md:static md:mt-6">
        <Button variant="quiet" className={at === 0 ? "invisible" : ""} onClick={() => show(at - 1)}>Back</Button>
        <span className="flex gap-2" aria-hidden>
          {[...chapters, null].map((_, n) => <span key={n} className={`h-2 rounded-full transition-all duration-300 ${n === at ? "w-6 bg-accent" : "w-2 bg-line"}`} />)}
        </span>
        {at === last ? <Link href="/" transitionTypes={["back"]} className={buttonClass("primary")}>Go to Today</Link> : <Button variant="primary" onClick={() => show(at + 1)}>Next</Button>}
      </div>
    </div>
  );
}
