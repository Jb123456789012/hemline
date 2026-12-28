"use client";

import { ChevronLeft, ChevronRight, Plus, X } from "lucide-react";
import { startTransition, useCallback, useEffect, useState, type CSSProperties } from "react";
import { cloth, fullName, Garment, lookColor } from "@/components/garment";
import { FeltPicker } from "@/components/how-was-it";
import { ItemGrid } from "@/components/item-grid";
import { useItems } from "@/components/item-provider";
import { FlatLay } from "@/components/outfit-card";
import { useToast } from "@/components/toast";
import { BackButton, Button, IconButton, Notice, Sheet, SheetFoot } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { addDays, dayKey, dayName, daysUntil, fromKey, shortDate } from "@/lib/format";
import { locale, plural, rich, t } from "@/lib/i18n";
import { pieces, wornOn } from "@/lib/looks";
import { refresh, useStore } from "@/lib/store";
import type { DiaryDay, Felt } from "@/lib/types";
import { LookGrid } from "./coming-up";

/** 0 for Sunday. Calendars start on the day people expect where they live. */
function firstDayOfWeek(): number {
  const locale = new Intl.Locale(navigator.language) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };
  return ((locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay ?? 7) % 7;
}

export function Worn() {
  const [month, setMonth] = useState<Date | null>(null); // the first of the month
  const [start, setStart] = useState(0);
  const [diary, setDiary] = useState<Map<string, DiaryDay> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    const now = new Date();
    setStart(firstDayOfWeek());
    setMonth(new Date(now.getFullYear(), now.getMonth(), 1, 12));
  }, []);

  const load = useCallback(async () => {
    if (!month) return;
    const last = new Date(month.getFullYear(), month.getMonth() + 1, 0, 12);
    try {
      const days = await api.diary(dayKey(month), dayKey(last));
      setDiary(new Map(days.map((day) => [day.day, day])));
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, [month]);

  useEffect(() => void load(), [load]);

  if (!month) return <div className="h-96" aria-busy />;
  const length = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const blanks = (month.getDay() - start + 7) % 7;
  const days = Array.from({ length }, (_, n) => dayKey(addDays(month, n)));
  const isCurrent = daysUntil(days[days.length - 1] ?? "") >= 0;
  const pieces = new Set([...(diary?.values() ?? [])].flatMap((day) => wornOn(day).map((item) => item.id))).size;
  const turn = (by: number) => {
    setDiary(null);
    setMonth(new Date(month.getFullYear(), month.getMonth() + by, 1, 12));
  };

  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-3xl font-medium">{month.toLocaleDateString(locale(), { month: "long", ...(month.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) })}</h2>
        <span className="-mr-2 flex">
          <IconButton label={t("Month before")} onClick={() => turn(-1)}><ChevronLeft className="size-5" aria-hidden /></IconButton>
          <IconButton label={t("Month after")} disabled={isCurrent} onClick={() => turn(1)}><ChevronRight className="size-5" aria-hidden /></IconButton>
        </span>
      </div>
      {error && <div className="mb-4"><Notice tone="bad">{error}</Notice></div>}
      <div className="grid grid-cols-7 gap-1.5 text-center text-xs font-medium text-muted sm:gap-2" aria-hidden>
        {Array.from({ length: 7 }, (_, n) => <span key={n} className="pb-1">{new Date(2023, 0, 1 + start + n, 12).toLocaleDateString(locale(), { weekday: "narrow" })}</span>)}
      </div>
      {/* On a phone the weeks share the height there is, so the whole month fits. */}
      <ul className="grid grid-cols-7 gap-1.5 sm:gap-2" style={{ "--weeks": Math.ceil((blanks + length) / 7) } as CSSProperties}>
        {Array.from({ length: blanks }, (_, n) => <li key={`blank-${n}`} aria-hidden />)}
        {days.map((day) => {
          const entry = diary?.get(day);
          const items = entry ? wornOn(entry) : [];
          const away = daysUntil(day);
          return (
            <li key={day}>
              <button
                type="button"
                disabled={away > 0}
                aria-label={`${shortDate(day)}: ${items.length > 0 ? items.map(fullName).join(", ") : away > 0 ? t("still to come") : t("nothing added")}`}
                onClick={() => startTransition(() => setOpen(day))}
                className={`relative block w-full overflow-hidden max-sm:h-[clamp(2.5rem,(100svh-var(--bar-top)-22.5rem)/var(--weeks),4.25rem)] sm:aspect-[3/4] rounded-xl transition active:scale-95 sm:rounded-2xl ${items.length > 0 ? "stage" : away > 0 ? "" : "bg-panel hover:bg-tile"} ${away === 0 ? "outline-2 outline-offset-1 outline-accent" : ""}`}
                style={items.length > 0 ? cloth(items[0]?.primaryColor ?? "") : undefined}
              >
                {items.length > 0 ? (
                  <span className="appear absolute inset-1 flex flex-col pt-3 sm:inset-2">
                    {items.slice(0, 2).map((item) => <span key={item.id} className="min-h-0 flex-1"><Garment tight item={item} /></span>)}
                  </span>
                ) : null}
                <span className={`absolute top-1 left-1.5 text-[0.6875rem] font-semibold tabular-nums sm:top-2 sm:left-2.5 sm:text-xs ${items.length > 0 ? "text-[#260d13]" : "text-muted"} ${away > 0 ? "opacity-50" : ""}`}>{fromKey(day).getDate()}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <p className="mt-5 text-muted">
        {diary === null ? "\u00a0" : diary.size === 0 ? t("Nothing here yet this month. Tap Wear today on an outfit, or tap a day to add what you wore.") : t("You wore {items} on {days}.", { items: plural(pieces, "{n} different item", "{n} different items"), days: plural(diary.size, "{n} day", "{n} days") })}
      </p>
      {open && <WornDay day={open} entry={diary?.get(open)} onFelt={(felt) => setDiary((now) => { const entry = now?.get(open); return now && entry ? new Map(now).set(open, { ...entry, felt }) : now; })} onChanged={load} onClose={() => startTransition(() => setOpen(null))} />}
    </div>
  );
}

function WornDay({ day, entry, onFelt, onChanged, onClose }: { day: string; entry: DiaryDay | undefined; onFelt: (felt: Felt | null) => void; onChanged: () => Promise<void>; onClose: () => void }) {
  const { fail } = useToast();
  const { open } = useItems();
  const [adding, setAdding] = useState(!entry);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    try {
      await action();
      await onChanged();
      setAdding(false);
      for (const key of ["items", "outfits", "favorites", "plan", "lately"] as const) void refresh(key);
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  }

  const removeButton = (label: string, action: () => Promise<unknown>) => (
    <IconButton label={label} disabled={busy} onClick={() => void run(action)}><X className="size-4" aria-hidden /></IconButton>
  );
  const name = daysUntil(day) > -2 ? dayName(day) : shortDate(day);

  return (
    <Sheet title={adding ? t("What did you wear?") : daysUntil(day) === -1 ? t("Yesterday") : name} onClose={onClose}>
      {adding ? (
        <WearPicker day={day} busy={busy} onBack={entry ? () => setAdding(false) : undefined} onSave={run} />
      ) : (
        <div className="space-y-4">
          {entry?.looks.map((look) => (
            <div key={look.id} className="flex items-center gap-4">
              <span className="stage relative block h-36 w-28 shrink-0 overflow-hidden rounded-2xl" style={cloth(lookColor(look))}><FlatLay outfit={look} still /></span>
              <span className="min-w-0 flex-1 text-lg font-semibold">{look.name}</span>
              {removeButton(t("Remove {name}", { name: look.name }), () => api.unwearOutfit(look.id, day))}
            </div>
          ))}
          {entry && pieces(entry, "outerwear", "top", "bottom", "shoes", "accessory").map((item) => (
            <div key={item.id} className="flex items-center gap-4">
              <button type="button" aria-label={fullName(item)} onClick={() => open(item, `worn-${item.id}`)} className="stage block size-20 shrink-0 rounded-2xl p-2" style={cloth(item.primaryColor)}><Garment item={item} /></button>
              <span className="min-w-0 flex-1 truncate font-semibold">{fullName(item)}</span>
              {removeButton(t("Remove {item}", { item: fullName(item) }), () => api.unwearItem(item.id, day))}
            </div>
          ))}
          {entry && (
            <div className="pt-1">
              <h3 className="mb-2.5 text-xl font-medium">{t("How was it?")}</h3>
              <FeltPicker day={day} felt={entry.felt} onChange={onFelt} />
            </div>
          )}
          {!entry && <p className="text-muted">{t("Nothing added for this day.")}</p>}
          <Button className="w-full" icon={<Plus className="size-4" aria-hidden />} onClick={() => setAdding(true)}>{entry ? t("Add something else") : t("Add clothes")}</Button>
        </div>
      )}
    </Sheet>
  );
}

function WearPicker({ day, busy, onBack, onSave }: { day: string; busy: boolean; onBack?: () => void; onSave: (action: () => Promise<unknown>) => Promise<void> }) {
  const items = useStore("items").data ?? [];
  const looks = useStore("favorites").data ?? [];
  const [chosen, setChosen] = useState<Set<number>>(new Set());
  const [fromLooks, setFromLooks] = useState(false);

  return (
    <>
      {(onBack || fromLooks) && <BackButton className="-mt-1 mb-2" onClick={() => (fromLooks ? setFromLooks(false) : onBack?.())} />}
      {fromLooks ? (
        <LookGrid looks={looks} disabled={busy} onChoose={(look) => void onSave(() => api.wearOutfit(look.id, day))} />
      ) : (
        <>
          <p className="mb-4 text-muted">{shortDate(day)}. {looks.length === 0 ? t("Tap everything you wore.") : rich("Tap everything you wore, or <saved>choose a saved outfit</saved>.", {
            saved: (text) => <button type="button" onClick={() => setFromLooks(true)} className="font-semibold text-accent underline underline-offset-4">{text}</button>,
          })}</p>
          <ItemGrid items={items} chosen={chosen} onChange={setChosen} />
          <SheetFoot>
            <Button variant="primary" className="w-full" busy={busy} disabled={chosen.size === 0} onClick={() => void onSave(() => Promise.all([...chosen].map((id) => api.wearItem(id, day))))}>
              {chosen.size === 0 ? t("Nothing selected") : plural(chosen.size, "I wore this", "I wore these {n}")}
            </Button>
          </SheetFoot>
        </>
      )}
    </>
  );
}
