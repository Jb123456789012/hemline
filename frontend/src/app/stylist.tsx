"use client";

import { Camera, ChevronRight, Dices, MapPin, Shirt, WandSparkles, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { BasicTile } from "@/components/basic-tile";
import { Mark } from "@/components/brand";
import { FirstSteps, useGuided } from "@/components/first-steps";
import { cloth, Garment, nameInText } from "@/components/garment";
import { HowWasIt } from "@/components/how-was-it";
import { OutfitCard, type Planned } from "@/components/outfit-card";
import { Button, buttonClass, inputClass, Notice, Pill } from "@/components/ui";
import { UpdateCard } from "@/components/update";
import { WearAgain } from "@/components/wear-again";
import { Picture } from "@/components/picture";
import { PersonButton, useWardrobe } from "@/components/wardrobe-gate";
import { dayKey, daysUntil, isToday, pickedOn, sentenceCase, sky } from "@/lib/format";
import { locale, rich, t } from "@/lib/i18n";
import { MOODS, stillNeeded } from "@/lib/looks";
import { clearAround, pickLooks, useKept, usePicking, useStore } from "@/lib/store";
import type { Outfit, Weather } from "@/lib/types";
import { small, word } from "@/lib/words";

/** Side by side on a wide screen. Narrower ones swipe, with the next look peeking in. */
const LOOKS =
  "-mx-5 flex snap-x snap-mandatory scroll-px-5 gap-3.5 overflow-x-auto overflow-y-hidden px-5 pb-1 [scrollbar-width:none] *:w-[min(88%,24rem)] *:shrink-0 *:snap-start sm:-mx-8 sm:scroll-px-8 sm:px-8 lg:mx-0 lg:grid lg:gap-6 lg:overflow-visible lg:px-0 lg:*:w-auto";

interface Shown {
  outfit: Outfit;
  planned?: Planned;
}

export function Stylist() {
  const items = useStore("items");
  const weather = useStore("weather");
  const plan = useStore("plan");
  const { data: outfits } = useStore("outfits");
  const lately = useStore("lately");
  const picking = usePicking();
  const top = useRef<HTMLDivElement>(null);
  const first = outfits?.[0];
  const fresh = first !== undefined && isToday(first.createdAt);
  const needed = items.data && stillNeeded(items.data);
  const error = items.error ?? weather.error;

  const today = plan.data?.find((day) => daysUntil(day.day) === 0);
  const planned: Shown[] = (today?.looks ?? []).map((look) => ({ outfit: look.outfit, planned: { id: look.id, day: today?.day ?? "" } }));
  // A look can be both picked and planned. Once is enough.
  const picks: Shown[] = (outfits ?? []).filter((outfit) => !planned.some((look) => look.outfit.id === outfit.id)).map((outfit) => ({ outfit }));
  const shown = fresh ? [...planned, ...picks] : planned.length > 0 ? planned : picks;
  const current = fresh || planned.length > 0;

  // The looks appear at the top, wherever the button was.
  useEffect(() => {
    if (picking.busy) top.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [picking.busy]);

  const question = lately.data && !picking.busy && <HowWasIt key={dayKey(new Date())} lately={lately.data} className="mb-7 md:max-w-xl" />;
  const looks = picking.busy ? (
    <Choosing key="choosing" />
  ) : shown.length > 0 ? (
    <section key="looks" aria-label={t("Outfits")}>
      {!current && first && <h2 className="mb-4 text-3xl font-medium">{pickedOn(first.createdAt)}</h2>}
      {picking.notice && <p role="status" className="mb-4 text-muted">{picking.notice}</p>}
      <Looks looks={shown} />
    </section>
  ) : null;

  return (
    <>
      <div ref={top} className="scroll-mt-6 md:scroll-mt-24">
        <Masthead weather={weather.data} loading={weather.data === undefined && !weather.error} />
      </div>
      <UpdateCard canWait className="mb-6 md:max-w-3xl" />
      {error && <div className="mb-5"><Notice tone="bad">{error}</Notice></div>}
      {(outfits === undefined || needed === undefined || (plan.data === undefined && !plan.error) || (lately.data === undefined && !lately.error)) && !picking.busy ? (
        !error && <div className="h-[clamp(20rem,100svh-var(--bar-top)-16rem,33rem)]" aria-busy />
      ) : needed && needed.length > 0 ? (
        <FirstClothes missing={needed} />
      ) : current || picking.busy ? (
        <>{question}{looks}<Composer again={shown.length > 0} mood={first?.mood} /><FirstSteps className="mt-12" /><Ideas /></>
      ) : (
        <>{question}<Composer mood={first?.mood} />{looks && <div className="mt-12">{looks}</div>}<FirstSteps className="mt-12" /><Ideas /></>
      )}
    </>
  );
}

/** Nothing can be put together yet, so this is all there is to do. */
function FirstClothes({ missing }: { missing: ("top" | "bottom")[] }) {
  const [only] = missing;
  return (
    <section className="rise">
      <div className="grid grid-cols-3 gap-2.5 md:max-w-3xl md:gap-4">
        <BasicTile name="t-shirt" color="white" className="aspect-[3/4] p-3 md:p-7" />
        <BasicTile name="jeans" color="blue" className="mt-6 aspect-[3/4] p-3 md:mt-10 md:p-7" />
        <BasicTile name="sneakers" color="cream" className="aspect-[3/4] p-3 md:p-7" />
      </div>
      <h2 className="mt-7 text-4xl leading-tight font-medium">{missing.length > 1 ? t("Start with what you wore this week") : t("You just need a {category}", { category: word(only ?? "") })}</h2>
      <p className="mt-2 max-w-prose text-muted">{missing.length > 1 ? t("You need a top and a bottom for your first outfit. With five or six items, you'll have more to choose from.") : t("Add a {category} and your first outfit is ready.", { category: word(only ?? "") })}</p>
      <div className="mt-5 flex flex-col gap-2.5 sm:flex-row">
        <Link href="/scan" transitionTypes={["forward"]} className={buttonClass("primary")}><Camera className="size-5" aria-hidden /> {t("Take photos")}</Link>
        <Link href="/scan#basics" transitionTypes={["forward"]} className={buttonClass("secondary")}><Shirt className="size-5" aria-hidden /> {t("Start with basics")}</Link>
      </div>
      <FirstSteps className="mt-9 sm:max-w-xl" />
      <div className="mt-8 sm:max-w-xl"><PickOutfits /></div>
    </section>
  );
}

/** Other ways in, for when none of the looks is right. */
function Ideas() {
  const picking = usePicking();
  const { data: again } = useStore("again");
  if (picking.busy) return null;
  return (
    <section aria-label={t("More ideas")} className="mt-12 grid gap-3 sm:grid-cols-2">
      {again && <WearAgain key={again.itemId ?? again.lovedDay} again={again} className="sm:col-span-2" />}
      <PickOutfits />
      <Idea
        href="/create"
        picture={<span className="flex size-20 shrink-0 items-center justify-center rounded-2xl bg-accent-soft text-accent"><Dices className="size-8" strokeWidth={1.7} aria-hidden /></span>}
        title={t("Mix and match")}
        detail={t("Swipe through your clothes and make your own outfit.")}
      />
    </section>
  );
}

/** Until someone has picked outfits, the stylist only knows the weather and the colors. */
function PickOutfits() {
  const person = useWardrobe()?.session.person;
  const guided = useGuided(); // it's one of the first steps
  if (!person || person.style || !guided) return null;
  return (
    <Idea
      href="/settings/style#pick"
      picture={<span className="flex shrink-0 gap-1" aria-hidden>{["w08", "m18"].map((id) => <Picture key={id} src={`/looks/${id}.webp`} alt="" className="h-20 w-[3.35rem] rounded-xl object-cover" />)}</span>}
      title={t("Which outfits do you like?")}
      detail={t("Tap your favorites so Hemline knows your style.")}
    />
  );
}

function Idea({ href, onClick, picture, title, detail }: { href?: string; onClick?: () => void; picture: ReactNode; title: string; detail: string }) {
  const look = "flex w-full items-center gap-4 rounded-[1.75rem] bg-panel p-3 pr-4 text-left transition active:scale-[0.99] hover:brightness-97 dark:hover:brightness-115";
  const inside = (
    <>
      {picture}
      <span className="min-w-0 flex-1">
        <span className="block leading-snug font-semibold">{title}</span>
        <span className="mt-0.5 block text-sm text-muted">{detail}</span>
      </span>
      <ChevronRight className="size-5 shrink-0 text-muted" aria-hidden />
    </>
  );
  return href ? <Link href={href} transitionTypes={["forward"]} className={look}>{inside}</Link> : <button type="button" onClick={onClick} className={look}>{inside}</button>;
}

/** The day at a glance: what it's like outside is what decides the clothes. */
function Masthead({ weather, loading }: { weather: Weather | null | undefined; loading: boolean }) {
  const today = sentenceCase(new Date().toLocaleDateString(locale(), { weekday: "long", month: "long", day: "numeric" }));
  return (
    <header className="mb-6 md:mb-9">
      <div className="flex min-h-11 items-center justify-between gap-3">
        <Mark weight="small" className="w-8 text-accent md:hidden" />
        <p className="min-w-0 flex-1 font-medium text-muted">{today}{weather ? `, ${weather.location.split(",")[0]}` : ""}</p>
        <PersonButton className="-mr-1 inline-flex md:hidden" />
      </div>
      <h1 className={`mt-1 min-h-[1.05em] text-[2.75rem] leading-[1.05] font-medium md:text-7xl ${loading ? "" : "appear"}`}>
        {loading ? "\u00a0" : weather ? t("{temperature}° and {condition}", { temperature: weather.temperature, condition: sky(weather.condition) }) : t("What to wear today")}
      </h1>
      {weather === null && !loading ? (
        <Link href="/settings/weather" transitionTypes={["forward"]} className="mt-2 inline-flex min-h-11 items-center gap-2 font-semibold text-accent">
          <MapPin className="size-4" aria-hidden /> {t("Set your city so outfits match the weather")}
        </Link>
      ) : (
        <p className="mt-2.5 min-h-[1.5em] text-muted tabular-nums md:text-lg">
          {weather && `${t("Feels like {feelsLike}°. High {high}°, low {low}°.", { feelsLike: weather.feelsLike, high: weather.high, low: weather.low })} ${weather.precipitationChance === 0 ? t("No rain expected.") : t("{chance}% chance of rain or snow.", { chance: weather.precipitationChance ?? 0 })}`}
        </p>
      )}
    </header>
  );
}

function Looks({ looks }: { looks: Shown[] }) {
  const row = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState(0);

  function follow() {
    const element = row.current;
    if (!element) return;
    const left = element.getBoundingClientRect().left;
    const distances = [...element.children].map((child) => Math.abs(child.getBoundingClientRect().left - left - 20));
    const atEnd = element.scrollLeft + element.clientWidth >= element.scrollWidth - 4;
    setPlace(atEnd ? distances.length - 1 : distances.indexOf(Math.min(...distances)));
  }

  return (
    <>
      <div ref={row} onScroll={follow} className={`${LOOKS} ${looks.length > 3 ? "lg:grid-cols-2 xl:grid-cols-4" : "lg:grid-cols-3"}`}>
        {looks.map(({ outfit, planned }, index) => <OutfitCard key={outfit.id} outfit={outfit} planned={planned} wait={index * 90} />)}
      </div>
      {looks.length > 1 && (
        <div className="mt-3 flex justify-center lg:hidden">
          {looks.map(({ outfit }, index) => (
            <button
              key={outfit.id}
              type="button"
              aria-label={t("Show {name}", { name: outfit.name })}
              aria-current={index === place || undefined}
              onClick={() => row.current?.children[index]?.scrollIntoView({ behavior: "smooth", inline: "start", block: "nearest" })}
              className="flex h-11 items-center px-1.5"
            >
              <span className={`h-2 rounded-full transition-all duration-300 ${index === place ? "w-6 bg-accent" : "w-2 bg-line"}`} />
            </button>
          ))}
        </div>
      )}
    </>
  );
}

/** Leafs through the closet while the stylist thinks. */
function Choosing() {
  const { around } = usePicking();
  const { data } = useStore("items");
  const { data: status } = useStore("status");
  const [turn, setTurn] = useState(0);
  const items = data ?? [];

  useEffect(() => {
    const timer = setInterval(() => setTurn((n) => n + 1), 900);
    return () => clearInterval(timer);
  }, []);

  return (
    <section aria-busy aria-label={t("Choosing outfits")}>
      <div className={`${LOOKS} lg:grid-cols-3`}>
        {[0, 1, 2].map((slot) => {
          const item = slot === 0 && around ? around : items[(turn + slot * 4) % Math.max(1, items.length)];
          return (
            <div key={slot} className="stage relative h-[clamp(20rem,100svh-var(--bar-top)-16rem,33rem)] overflow-hidden rounded-[1.75rem] transition-colors duration-700 lg:h-[31rem]" style={cloth(item?.primaryColor ?? "")}>
              {item && <div key={item.id} className="appear absolute inset-12"><Garment item={item} /></div>}
            </div>
          );
        })}
      </div>
      <p role="status" className="mt-5 flex items-center gap-3.5 font-display text-[1.75rem] leading-tight font-medium">
        <Mark className="hanger sway w-11 text-accent" />
        {around ? t("Picking outfits with your {item}", { item: nameInText(around), your: small(around.subCategory).your }) : t("Looking through your closet")}
      </p>
      <p className="mt-1.5 min-h-[1.5em] text-muted">{status?.aiReady && t("This usually takes a few seconds, or a few minutes if the AI runs on your own computer.")}</p>
    </section>
  );
}

function Composer({ again = false, mood: last }: { again?: boolean; mood?: string }) {
  const picking = usePicking();
  const { data: status } = useStore("status");
  const [chosen, setMood] = useKept<string | null>("today.mood", null);
  const [note, setNote] = useKept("today.note", "");
  const mood = chosen ?? MOODS.find((m) => m === last) ?? MOODS[0];
  const moods = useRef<HTMLDivElement>(null);

  // The chosen mood can be past the edge of a phone.
  useLayoutEffect(() => {
    const chip = moods.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (chip && moods.current) moods.current.scrollLeft = chip.offsetLeft - 20;
  }, []);

  const go = () => void pickLooks(mood, note, picking.around);

  return (
    <section aria-label={t("Choose outfits")} className={again ? "mt-12 border-t border-line pt-9" : ""}>
      <h2 className="text-3xl font-medium">{again ? t("In the mood for something else?") : t("What are you in the mood for?")}</h2>
      <div ref={moods} className="relative -mx-5 mt-4 flex gap-2 overflow-x-auto px-5 py-0.5 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0">
        {MOODS.map((m) => <Pill key={m} selected={mood === m} onClick={() => setMood(m)}>{t(m)}</Pill>)}
      </div>
      {picking.around && !picking.busy && (
        <p className="mt-3 flex items-center gap-1 font-medium">
          {t("With your {item}", { item: nameInText(picking.around), your: small(picking.around.subCategory).your })}
          <button type="button" aria-label={t("Use any clothes instead")} onClick={clearAround} className="flex size-11 items-center justify-center text-muted hover:text-ink"><X className="size-4" aria-hidden /></button>
        </p>
      )}
      <div className="mt-3 flex flex-col gap-3 sm:max-w-2xl sm:flex-row">
        <input
          aria-label={t("Anything else to consider")}
          className={`${inputClass} sm:flex-1`}
          value={note}
          maxLength={200}
          placeholder={t("Any plans? Lunch out, lots of walking")}
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && go()}
        />
        <Button variant="primary" busy={picking.busy} icon={<WandSparkles className="size-4" aria-hidden />} onClick={go}>
          {picking.busy ? t("Choosing") : again ? t("Pick new outfits") : t("Pick my outfits")}
        </Button>
      </div>
      {picking.error && <div className="mt-3"><Notice tone="bad">{picking.error}</Notice></div>}
      {status && !status.aiReady && (
        <p className="mt-4 text-sm text-muted">
          {rich("Want outfits that suit your plans? <ai>Connect a free AI helper</ai>.", {
            ai: (text) => <Link href="/settings/ai" transitionTypes={["forward"]} className="font-semibold text-accent underline underline-offset-4">{text}</Link>,
          })}
        </p>
      )}
    </section>
  );
}
