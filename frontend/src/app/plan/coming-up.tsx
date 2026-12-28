"use client";

import { CalendarHeart, Plus, Shirt, WandSparkles } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { addTransitionType, startTransition, useEffect, useState } from "react";
import { cloth, lookColor } from "@/components/garment";
import { FlatLay, OutfitCard } from "@/components/outfit-card";
import { useToast } from "@/components/toast";
import { BackButton, Button, buttonClass, Loading, Pill, Row, Sheet, SheetFoot } from "@/components/ui";
import { WeatherIcon } from "@/components/weather-icon";
import { api } from "@/lib/api";
import { dayName, daysUntil, fromKey, onDay, sentenceCase, shortDate } from "@/lib/format";
import { t } from "@/lib/i18n";
import { MOODS, stillNeeded } from "@/lib/looks";
import { reload, useKept, useStore } from "@/lib/store";
import type { DayWeather, Outfit, PlanDay } from "@/lib/types";

const isWeekend = (day: string) => [0, 6].includes(fromKey(day).getDay());

export function ComingUp() {
  const { data: plan, error } = useStore("plan");
  const { data: items } = useStore("items");
  const [far, setFar] = useKept("plan.far", false);
  const [openDay, setOpenDay] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  if (!plan || !items) return <Loading error={error} />;

  if (stillNeeded(items).length > 0) {
    return (
      <div className="stage rounded-[1.75rem] px-6 py-16 text-center short:py-10 text-[#260d13]" style={cloth("light blue")}>
        <h2 className="text-3xl font-medium">{t("Plan your week")}</h2>
        <p className="mx-auto mt-2 mb-6 max-w-sm">{t("Add at least a top and a bottom, or a dress. Then you can plan your outfits around the forecast.")}</p>
        <Link href="/scan" transitionTypes={["forward"]} className={buttonClass("primary")}>{t("Add clothes")}</Link>
      </div>
    );
  }

  const days = far ? plan : plan.slice(0, 7);
  const free = days.filter((day) => day.looks.length === 0);
  const opened = plan.find((day) => day.day === openDay);

  return (
    <>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted">{free.length === 0 ? (far ? t("Your two weeks are planned.") : t("Your week is planned.")) : free.length === days.length ? t("Plan your outfits ahead of time.") : t("{planned} of {n} days planned.", { planned: days.length - free.length, n: days.length })}</p>
        {free.length > 0 && (
          <Button variant="primary" className="w-full sm:w-auto" icon={<WandSparkles className="size-4" aria-hidden />} onClick={() => startTransition(() => setAsking(true))}>
            {free.length === days.length ? (far ? t("Plan two weeks") : t("Plan my week")) : free.length === 1 ? t("Plan the last day") : t("Plan the other {n} days", { n: free.length })}
          </Button>
        )}
      </div>
      <ul className="grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 sm:gap-x-4 md:grid-cols-4 xl:grid-cols-7">
        {/* Seven days in pairs would leave one alone, so on a phone today gets the whole width. */}
        {days.map((day, n) => <li key={day.day} className={n === 0 && !far ? "max-sm:col-span-2" : ""}><DayTile day={day} wide={n === 0 && !far} onOpen={() => startTransition(() => setOpenDay(day.day))} /></li>)}
      </ul>
      <Button variant="quiet" className="mt-5 w-full sm:w-auto" onClick={() => setFar(!far)}>{far ? t("Show one week") : t("Show the week after")}</Button>
      {asking && <PlanWeek days={free} onClose={() => startTransition(() => setAsking(false))} />}
      {opened && <DaySheet day={opened} onClose={() => startTransition(() => setOpenDay(null))} />}
    </>
  );
}

function DayTile({ day, wide, onOpen }: { day: PlanDay; wide: boolean; onOpen: () => void }) {
  const look = day.looks[0]?.outfit;
  return (
    <button type="button" onClick={onOpen} className="group flex size-full flex-col text-left">
      <span className="mb-2 flex items-center justify-between gap-2 px-1">
        <span className="truncate font-semibold">{dayName(day.day, "short")}{daysUntil(day.day) > 1 && <span className="font-normal text-muted"> {fromKey(day.day).getDate()}</span>}</span>
        {day.weather && <span className="inline-flex shrink-0 items-center gap-1 text-sm text-muted tabular-nums"><WeatherIcon name={day.weather.icon} />{day.weather.high}°</span>}
      </span>
      {look ? (
        <span className={`stage relative block overflow-hidden rounded-3xl transition-transform duration-300 group-active:scale-[0.97] ${wide ? "max-sm:aspect-[7/5] sm:aspect-[4/5]" : "aspect-[4/5]"}`} style={cloth(lookColor(look))}>
          <FlatLay key={look.id} outfit={look} still />
          {day.looks.length > 1 && <span className="absolute top-2.5 right-2.5 rounded-full bg-white/85 px-2.5 py-1 text-xs font-semibold text-[#5c1226]">+{day.looks.length - 1}</span>}
        </span>
      ) : (
        <span className="flex min-h-24 flex-1 items-center justify-center rounded-3xl sm:aspect-[4/5] sm:flex-none border-2 border-dashed border-line text-muted transition group-hover:border-accent group-hover:text-accent group-active:scale-[0.97]">
          <Plus className="size-7" strokeWidth={1.6} aria-hidden />
        </span>
      )}
      <span className="mt-2 block truncate px-1 text-sm text-muted">{day.trip ? t("In {trip}", { trip: day.trip }) : look?.name ?? t("Nothing planned")}</span>
    </button>
  );
}

const MOODS_KEY = "wardrobe-week";

/** What the days of the week are usually for. Remembered on this device. */
function usualMoods(): { week: string; weekend: string } {
  try {
    const saved = JSON.parse(localStorage.getItem(MOODS_KEY) ?? "{}") as Partial<Record<"week" | "weekend", string>>;
    return { week: saved.week ?? "Work", weekend: saved.weekend ?? "Relaxed" };
  } catch {
    return { week: "Work", weekend: "Relaxed" };
  }
}

function PlanWeek({ days, onClose }: { days: PlanDay[]; onClose: () => void }) {
  const { notify, fail } = useToast();
  const [moods, setMoods] = useState({ week: "Work", weekend: "Relaxed" });
  const [busy, setBusy] = useState(false);
  useEffect(() => setMoods(usualMoods()), []);
  const groups = [
    { key: "week" as const, label: t("On weekdays"), days: days.filter((day) => !isWeekend(day.day)).map((day) => day.day) },
    { key: "weekend" as const, label: t("On the weekend"), days: days.filter((day) => isWeekend(day.day)).map((day) => day.day) },
  ].filter((group) => group.days.length > 0);

  async function plan() {
    setBusy(true);
    try {
      localStorage.setItem(MOODS_KEY, JSON.stringify(moods));
    } catch {
      // Private windows may refuse. The choice just isn't remembered.
    }
    try {
      let notice: string | null = null;
      for (const group of groups) notice = (await api.fillPlan(group.days, moods[group.key])).notice ?? notice;
      notify(notice ?? (days.length === 1 ? t("Planned for {day}", { day: onDay(days[0]?.day ?? "") }) : t("{n} days planned", { n: days.length })));
      onClose();
    } catch (error) {
      fail(error);
      setBusy(false);
    } finally {
      await reload("plan");
    }
  }

  return (
    <Sheet title={days.length === 1 ? t("Plan this day") : t("Plan {n} days", { n: days.length })} onClose={onClose}>
      <div className="space-y-5">
        <p className="text-muted">{t("You'll get an outfit for each day's weather, without too many repeats. You can change any of them.")}</p>
        {groups.map(({ key, label }) => (
          <fieldset key={key}>
            <legend className="mb-2 font-medium">{label}</legend>
            <div className="flex flex-wrap gap-2">
              {MOODS.map((mood) => <Pill key={mood} selected={moods[key] === mood} onClick={() => setMoods({ ...moods, [key]: mood })}>{t(mood)}</Pill>)}
            </div>
          </fieldset>
        ))}
        <SheetFoot><Button variant="primary" className="w-full" busy={busy} onClick={() => void plan()}>{busy ? t("Choosing") : t("Pick my outfits")}</Button></SheetFoot>
      </div>
    </Sheet>
  );
}

function forecast(weather: DayWeather, trip: string | null): string {
  const chance = weather.precipitationChance;
  const rain = chance !== null && chance >= 20 ? t(" {chance}% chance of rain or snow.", { chance }) : "";
  const condition = weather.condition.toLowerCase();
  return `${trip ? t("In {trip}: ", { trip }) : ""}${t("{condition}, high {high}°, low {low}°.", { condition: trip ? condition : sentenceCase(condition), high: weather.high, low: weather.low })}${rain}`;
}

function DaySheet({ day, onClose }: { day: PlanDay; onClose: () => void }) {
  const { notify } = useToast();
  const [adding, setAdding] = useState(false);
  const empty = day.looks.length === 0;
  const name = dayName(day.day);

  return (
    <Sheet title={daysUntil(day.day) < 2 ? name : `${name}, ${shortDate(day.day)}`} onClose={onClose}>
      {day.weather && <p className="mb-4 flex items-start gap-2 text-muted"><WeatherIcon name={day.weather.icon} className="mt-0.5 size-5" />{forecast(day.weather, day.trip)}</p>}
      {empty || adding ? (
        <AddLook day={day.day} empty={empty} onBack={empty ? undefined : () => setAdding(false)} onDone={() => setAdding(false)} onLeave={onClose} />
      ) : (
        <div className="space-y-9 [--look:clamp(12.5rem,94svh-26.5rem,33rem)]">
          {day.looks.map(({ id, outfit }) => (
            <OutfitCard
              key={id}
              outfit={outfit}
              planned={{ id, day: day.day }}
              onSwap={daysUntil(day.day) > 0 ? async () => {
                const { notice } = await api.planAnother(id);
                await reload("plan");
                if (notice) notify(notice);
              } : undefined}
            />
          ))}
          <Button variant="quiet" className="w-full" icon={<Plus className="size-4" aria-hidden />} onClick={() => setAdding(true)}>{t("Add another outfit for {day}", { day: onDay(day.day) })}</Button>
        </div>
      )}
    </Sheet>
  );
}

interface AddLookProps {
  day: string;
  empty: boolean;
  onBack?: () => void;
  onDone: () => void;
  onLeave: () => void;
}

function AddLook({ day, empty, onBack, onDone, onLeave }: AddLookProps) {
  const { notify, fail } = useToast();
  const router = useRouter();
  const saved = (useStore("favorites").data ?? []).filter((look) => !look.items.some((item) => item.leftOut));
  const [busy, setBusy] = useState(false);
  const [choosing, setChoosing] = useState(false);

  async function run(action: () => Promise<string | null | void>) {
    setBusy(true);
    try {
      const notice = await action();
      await reload("plan");
      if (notice) notify(notice);
      onDone();
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  }

  if (choosing) {
    return (
      <>
        <BackButton className="-mt-1 mb-2" onClick={() => setChoosing(false)} />
        <LookGrid looks={saved} disabled={busy} onChoose={(look) => void run(async () => void (await api.planLook(day, look.id)))} />
      </>
    );
  }
  return (
    <>
      {onBack && <BackButton className="-mt-1 mb-2" onClick={onBack} />}
      <div className="-mx-3 space-y-1">
        {empty && <Row icon={WandSparkles} title={t("Choose for me")} detail={t("An outfit for the forecast")} busy={busy} onClick={() => void run(async () => (await api.fillPlan([day], isWeekend(day) ? usualMoods().weekend : usualMoods().week)).notice)} />}
        <Row icon={CalendarHeart} title={t("Use a saved outfit")} opens detail={saved.length === 0 ? t("To save an outfit, tap its heart") : t("{n} to choose from", { n: saved.length })} disabled={busy || saved.length === 0} onClick={() => setChoosing(true)} />
        <Row icon={Shirt} title={t("Make my own")} opens detail={t("Mix and match your clothes")} disabled={busy} onClick={() => startTransition(() => {
          addTransitionType("back");
          onLeave();
          router.push(`/create?day=${day}`);
        })} />
      </div>
    </>
  );
}

/** Saved looks to choose one from. */
export function LookGrid({ looks, disabled, onChoose }: { looks: Outfit[]; disabled?: boolean; onChoose: (look: Outfit) => void }) {
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {looks.filter((look) => look.items.length > 0).map((look) => (
        <li key={look.id}>
          <button type="button" disabled={disabled} onClick={() => onChoose(look)} className="group block w-full text-left disabled:opacity-55">
            <span className="stage relative block aspect-[4/5] overflow-hidden rounded-3xl transition-transform duration-300 group-active:scale-[0.97]" style={cloth(lookColor(look))}><FlatLay outfit={look} still /></span>
            <span className="mt-1.5 block truncate px-1 text-sm font-medium">{look.name}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
