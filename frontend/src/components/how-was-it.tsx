"use client";

import { Flame, Heart, Smile, Snowflake, X, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { api } from "@/lib/api";
import { addDays, dayKey, daysUntil } from "@/lib/format";
import { rich, t } from "@/lib/i18n";
import { wornOn } from "@/lib/looks";
import { put, useStore } from "@/lib/store";
import type { DiaryDay, Felt } from "@/lib/types";
import { cloth, lookColor } from "./garment";
import { FlatLay } from "./outfit-card";
import { useToast } from "./toast";
import { IconButton } from "./ui";

/** From then on, most people know how their day was. */
const EVENING = 17;
const UNSAID: Felt = { warmth: "", loved: false, skipped: false };

const WARMTHS: { value: Exclude<Felt["warmth"], "">; label: string; icon: LucideIcon }[] = [
  { value: "cold", get label() { return t("Too cold"); }, icon: Snowflake },
  { value: "good", get label() { return t("Just right"); }, icon: Smile },
  { value: "warm", get label() { return t("Too warm"); }, icon: Flame },
];

/** What Hemline does with an answer. */
function learned({ warmth, loved }: Felt): string {
  const parts = [
    warmth === "cold" && t("Your outfits will be a bit warmer on days like this."),
    warmth === "warm" && t("Your outfits will be a bit lighter on days like this."),
    warmth === "good" && t("Your outfits will stay about this warm on days like this."),
    loved && t("Hemline will suggest this outfit again another time."),
  ];
  return parts.filter(Boolean).join(" ");
}

/** Taps for how a day's outfit was. Each one is saved at once. */
export function FeltPicker({ day, felt, onChange }: { day: string; felt: Felt | null; onChange: (felt: Felt | null) => void }) {
  const { fail } = useToast();
  const { data: status } = useStore("status");
  const sending = useRef<Promise<unknown>>(Promise.resolve());
  const now = felt ?? UNSAID;

  function say(change: Partial<Felt>) {
    const next = { ...now, ...change, skipped: false };
    onChange(next);
    // One after the other, so the last tap is what's kept.
    sending.current = sending.current.then(() => api.sayHowItWas(day, next)).catch((error: unknown) => {
      onChange(felt);
      fail(error);
    });
  }

  const choice = (label: string, Icon: LucideIcon, on: boolean, onClick: () => void, filled = false) => (
    <button
      key={label}
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`flex min-h-16 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-2xl px-1 text-[0.8125rem] leading-tight font-semibold transition active:scale-95 ${on ? "bg-accent text-accent-ink" : "bg-tile hover:brightness-95 dark:hover:brightness-115"}`}
    >
      <Icon className={`size-5 ${filled && on ? "fill-current" : ""}`} strokeWidth={1.9} aria-hidden />
      {label}
    </button>
  );
  const text = learned(now);

  return (
    <div>
      <div className="flex gap-2">
        {WARMTHS.map(({ value, label, icon }) => choice(label, icon, now.warmth === value, () => say({ warmth: now.warmth === value ? "" : value })))}
        {choice(t("Loved it"), Heart, now.loved, () => say({ loved: !now.loved }), true)}
      </div>
      <div role="status">
        {text && (
          <p className="appear mt-3 text-sm text-muted">
            {now.warmth && status && !status.locationSet
              ? rich("<city>Set your city</city> so Hemline knows how warm it was.", { city: (said) => <Link href="/settings/weather" transitionTypes={["forward"]} className="font-semibold text-accent underline underline-offset-4">{said}</Link> })
              : text}
          </p>
        )}
      </div>
    </div>
  );
}

const outfitOf = (entry: DiaryDay | undefined) => (entry ? wornOn(entry).filter((item) => item.category !== "pajamas") : []);
const canAsk = (entry: DiaryDay | undefined) => !entry?.felt && outfitOf(entry).some((item) => item.category === "top" || item.category === "bottom");

/** Asks about today in the evening, and otherwise about yesterday. Never about both, one after the other. */
function dayToAskAbout(lately: DiaryDay[]): string | null {
  const now = new Date();
  const [today, yesterday] = [dayKey(now), dayKey(addDays(now, -1))];
  const on = (day: string) => lately.find((entry) => entry.day === day);
  if (now.getHours() >= EVENING && outfitOf(on(today)).length > 0) return canAsk(on(today)) ? today : null;
  return canAsk(on(yesterday)) ? yesterday : null;
}

/** The day is chosen once, so nothing moves while someone is using the screen. The answer stays until they leave it. */
export function HowWasIt({ lately, className = "" }: { lately: DiaryDay[]; className?: string }) {
  const { fail } = useToast();
  const [day, setDay] = useState(() => dayToAskAbout(lately));
  const entry = lately.find((one) => one.day === day);
  const items = outfitOf(entry);
  if (!day || !entry || items.length === 0) return null;

  const change = (felt: Felt | null) => put("lately", (days) => days.map((one) => (one.day === day ? { ...one, felt } : one)));
  const answered = entry.felt !== null && (entry.felt.warmth !== "" || entry.felt.loved);

  function close() {
    setDay(null);
    if (answered) return;
    const felt = { ...UNSAID, skipped: true };
    change(felt);
    if (day) api.sayHowItWas(day, felt).catch(fail);
  }

  return (
    <section aria-label={t("How was your outfit?")} className={`rounded-[1.75rem] bg-panel p-4 ${className}`}>
      <div className="mb-3.5 flex items-center gap-3.5">
        <span className="stage relative block h-20 w-16 shrink-0 overflow-hidden rounded-2xl *:p-1.5!" style={cloth(lookColor({ items }))}><FlatLay outfit={{ id: 0, items }} still /></span>
        <h2 className="min-w-0 flex-1 text-2xl leading-tight font-medium">{daysUntil(day) === 0 ? t("How was today's outfit?") : t("How was yesterday's outfit?")}</h2>
        <IconButton label={answered ? t("Close") : t("Skip this question")} className="-mt-1 -mr-1 self-start" onClick={close}><X className="size-5" aria-hidden /></IconButton>
      </div>
      <FeltPicker day={day} felt={entry.felt} onChange={change} />
    </section>
  );
}
