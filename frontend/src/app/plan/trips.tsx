"use client";

import { Check, MapPin, Moon, Pencil, Plus, Trash2, X } from "lucide-react";
import Link from "next/link";
import { startTransition, useState, type FormEvent, type ReactNode } from "react";
import { cloth, fullName, Garment, lookColor } from "@/components/garment";
import { FlatLay, OutfitCard } from "@/components/outfit-card";
import { PlaceSearch } from "@/components/place-search";
import { useToast } from "@/components/toast";
import { Button, buttonClass, Field, IconButton, inputClass, Loading, Notice, Segmented, Sheet, SheetFoot } from "@/components/ui";
import { WeatherIcon } from "@/components/weather-icon";
import { api, errorText } from "@/lib/api";
import { addDays, dateRange, dayKey, daysUntil, fromKey, shortDate } from "@/lib/format";
import { locale, t } from "@/lib/i18n";
import { stillNeeded } from "@/lib/looks";
import { put, reload, useStore } from "@/lib/store";
import type { DayWeather, Extra, Item, Place, Trip } from "@/lib/types";

const city = (place: string) => place.split(",")[0] ?? place;
const title = (trip: Trip) => trip.name || city(trip.place);

function countdown(trip: Trip): string {
  const days = daysUntil(trip.startDay);
  if (daysUntil(trip.endDay) < 0) return t("Past trip");
  if (days <= 0) return t("Happening now");
  return days === 1 ? t("Tomorrow") : t("In {days} days", { days });
}

export function Trips() {
  const { data: trips, error } = useStore("trips");
  const { data: items } = useStore("items");
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  if (!trips || !items) return <Loading error={error} />;
  const opened = trips.find((trip) => trip.id === openId);
  const ready = stillNeeded(items).length === 0;
  const add = ready ? (
    <Button variant="primary" icon={<Plus className="size-4" aria-hidden />} onClick={() => startTransition(() => setAdding(true))}>{t("Plan a trip")}</Button>
  ) : (
    <Link href="/scan" transitionTypes={["forward"]} className={buttonClass("primary")}>{t("Add clothes first")}</Link>
  );

  return (
    <>
      {trips.length === 0 ? (
        <div className="stage rounded-[1.75rem] px-6 py-16 text-center short:py-10 text-[#260d13]" style={cloth("tan")}>
          <h2 className="text-3xl font-medium">{t("Going somewhere?")}</h2>
          <p className="mx-auto mt-2 mb-6 max-w-sm text-pretty">{t("Enter where you're going and when. You'll get an outfit for each day, using as few clothes as possible, and a packing list.")}</p>
          {add}
        </div>
      ) : (
        <>
          <div className="mb-5 grid sm:block">{add}</div>
          <ul className="grid gap-4 md:grid-cols-2">
            {trips.map((trip) => {
              const total = trip.items.length + trip.extras.length;
              const packed = trip.packedIds.length + trip.extras.filter((extra) => extra.packed).length;
              return (
                <li key={trip.id}>
                  <button type="button" onClick={() => startTransition(() => setOpenId(trip.id))} className={`stage block w-full overflow-hidden rounded-[1.75rem] p-5 text-left text-[#260d13] transition active:scale-[0.98] sm:p-6 ${daysUntil(trip.endDay) < 0 ? "opacity-70" : ""}`} style={cloth(trip.items[0]?.primaryColor ?? "tan")}>
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="-my-1 truncate py-1 font-display text-3xl font-medium">{title(trip)}</span>
                      <span className="shrink-0 text-sm font-semibold">{countdown(trip)}</span>
                    </span>
                    <span className="mt-1 block text-sm">{trip.name ? `${city(trip.place)}, ` : ""}{t("{dates}, {n} items", { dates: dateRange(trip.startDay, trip.endDay), n: trip.items.length })}</span>
                    <span className="mt-4 flex h-24 gap-2">
                      {trip.items.slice(0, 5).map((item) => <span key={item.id} className="min-w-0 flex-1"><Garment item={item} /></span>)}
                    </span>
                    {daysUntil(trip.endDay) >= 0 && <span className="mt-4 block text-sm font-semibold tabular-nums">{packed === total ? t("All packed") : t("{packed} of {total} packed", { packed, total })}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {adding && (
        <TripForm
          onClose={() => startTransition(() => setAdding(false))}
          onSaved={(trip) => {
            put("trips", (list) => [trip, ...list]);
            void reload("trips");
            void reload("plan");
            startTransition(() => {
              setAdding(false);
              setOpenId(trip.id);
            });
          }}
        />
      )}
      {opened && <TripSheet key={opened.id} trip={opened} onClose={() => { startTransition(() => setOpenId(null)); void reload("trips"); }} />}
    </>
  );
}

/** iPhones give these their own width and height, unless told otherwise. */
const DATE = `${inputClass} block min-w-0 appearance-none px-3 text-left`;

/** What a change of dates means for the outfits. The server goes by the same rule. */
function datesChange(trip: Trip, start: string, end: string): string[] {
  const between = (a: string, b: string) => Math.round((fromKey(b).getTime() - fromKey(a).getTime()) / 86_400_000);
  const days = between(start, end) + 1;
  if (!start || !end || days < 1 || (start === trip.startDay && end === trip.endDay)) return [];
  const moves = days === trip.days.length || start > trip.endDay || end < trip.startDay;
  const same = moves ? Math.min(days, trip.days.length) : between(start > trip.startDay ? start : trip.startDay, end < trip.endDay ? end : trip.endDay) + 1;
  return [
    moves && t("Your outfits move to the new dates."),
    days > same && end >= dayKey(new Date()) && t("You'll get outfits for the days you add."),
    same < trip.days.length && t("The outfits for the days you take off will be removed."),
  ].filter((text) => text !== false);
}

/** For a new trip, or to change one. */
function TripForm({ trip, onClose, onSaved }: { trip?: Trip; onClose: () => void; onSaved: (trip: Trip) => void }) {
  const today = dayKey(new Date());
  const [place, setPlace] = useState<Place | null>(trip ? { name: trip.place, lat: trip.lat, lon: trip.lon } : null);
  const [start, setStart] = useState(trip?.startDay ?? "");
  const [end, setEnd] = useState(trip?.endDay ?? "");
  const [name, setName] = useState(trip?.name ?? "");
  const [note, setNote] = useState(trip?.note ?? "");
  const [outfits, setOutfits] = useState<"keep" | "new">("keep");
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const elsewhere = Boolean(trip && place && (place.lat !== trip.lat || place.lon !== trip.lon));
  const otherDates = Boolean(trip && (start !== trip.startDay || end !== trip.endDay));
  const otherNote = Boolean(trip && note.trim() !== trip.note);
  const edited = Boolean(trip && (!place || elsewhere || otherDates || otherNote || name.trim() !== trip.name));
  // The place, the dates and the plans are what outfits were picked for. Today's stays, because it may be on already.
  const canPickNew = Boolean(trip && (elsewhere || otherDates || otherNote) && end > today);
  const pickNew = canPickNew && outfits === "new";
  const looksUpWeather = !trip || elsewhere || otherDates || pickNew;

  function changeStart(day: string) {
    setStart(day);
    if (!day || !end) return;
    if (trip && start) setEnd(dayKey(addDays(fromKey(end), Math.round((fromKey(day).getTime() - fromKey(start).getTime()) / 86_400_000)))); // the trip stays as long as it was
    else if (end < day) setEnd(day);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!place) return;
    setBusy(true);
    setError(null);
    const details = { name: name.trim(), place: place.name, lat: place.lat, lon: place.lon, startDay: start, endDay: end, note: note.trim() };
    try {
      onSaved(await (trip ? api.editTrip(trip.id, { ...details, newOutfits: pickNew }) : api.addTrip(details)));
    } catch (e) {
      setError(errorText(e));
      setAsking(false);
      setBusy(false);
    }
  }

  const save = (
    <Button type="submit" variant="primary" className={asking ? "" : "w-full"} busy={busy} disabled={!place || !start || !end || (trip && !edited)}>
      {busy && looksUpWeather ? t("Checking the weather and packing") : trip ? t("Save") : t("Plan my trip")}
    </Button>
  );

  return (
    <Sheet title={trip ? t("Edit details") : t("Plan a trip")} onClose={() => (edited && !busy ? setAsking(true) : onClose())}>
      <form onSubmit={(event) => void submit(event)} className="space-y-5">
        {place ? (
          <div>
            <p className="mb-1.5 text-sm font-medium">{t("Where to?")}</p>
            <p className="flex min-h-12 items-center gap-2.5 rounded-2xl bg-tile pl-4 font-medium">
              <MapPin className="size-4 shrink-0 text-accent" aria-hidden />
              <span className="min-w-0 flex-1 truncate">{place.name}</span>
              <IconButton label={t("Choose another place")} onClick={() => setPlace(null)}><X className="size-4" aria-hidden /></IconButton>
            </p>
          </div>
        ) : (
          <PlaceSearch label={t("Where to?")} onChoose={(found) => { setPlace(found); return true; }} />
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("First day")}>
            <input type="date" required min={trip && trip.startDay < today ? trip.startDay : today} value={start} onChange={(e) => changeStart(e.target.value)} className={DATE} />
          </Field>
          <Field label={t("Last day")}>
            <input type="date" required min={start || today} max={start ? dayKey(addDays(fromKey(start), 20)) : undefined} value={end} onChange={(e) => setEnd(e.target.value)} className={DATE} />
          </Field>
        </div>
        <Field label={t("What will you be doing?")} hint={t("You can leave this blank.")}>
          <textarea rows={2} value={note} maxLength={200} placeholder={t("Beach days, one nice dinner")} onChange={(e) => setNote(e.target.value)} className={`${inputClass} block resize-none py-3`} />
        </Field>
        <Field label={t("Name of the trip")} hint={t("You can leave this blank.")}>
          <input value={name} maxLength={60} placeholder={place ? city(place.name) : t("Summer vacation")} onChange={(e) => setName(e.target.value)} className={inputClass} />
        </Field>
        {error && <Notice tone="bad">{error}</Notice>}
        <SheetFoot>
          {/* Next to the button, so nobody misses what happens to their outfits. */}
          {trip && canPickNew && !asking && (
            <div className="mb-4">
              <p className="mb-1.5 text-sm font-medium">{t("Your outfits")}</p>
              <Segmented label={t("Your outfits")} value={outfits} onChange={setOutfits} options={[{ value: "keep", label: t("Keep them") }, { value: "new", label: t("Pick new ones") }]} />
              <p className="mt-2 text-sm text-muted" role="status">
                {pickNew
                  ? t("You'll get new outfits for the days still to come, and your packing list will match them.")
                  : [...datesChange(trip, start, end), elsewhere && t("Check that your outfits suit the weather there.")].filter(Boolean).join(" ") || t("Your outfits and packing list stay the same.")}
              </p>
            </div>
          )}
          {asking ? (
            <div className="rounded-2xl bg-warn-soft p-4" role="alert">
              <p className="font-medium text-warn">{t("Save your changes?")}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {save}
                {!busy && <Button onClick={onClose}>{t("Discard")}</Button>}
                {!busy && <Button variant="quiet" onClick={() => setAsking(false)}>{t("Keep editing")}</Button>}
              </div>
            </div>
          ) : save}
        </SheetFoot>
      </form>
    </Sheet>
  );
}

const degrees = (weather: DayWeather) => (weather.usual ? t("about {degrees}°", { degrees: weather.high }) : `${weather.high}°`);

function TripSheet({ trip, onClose }: { trip: Trip; onClose: () => void }) {
  const { notify, fail } = useToast();
  const [openDay, setOpenDay] = useState<string | null>(null);
  const [extra, setExtra] = useState("");
  const [choosing, setChoosing] = useState(false);
  const [editing, setEditing] = useState(false);
  const pajamas = (useStore("items").data ?? []).filter((item) => item.category === "pajamas");
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const over = daysUntil(trip.endDay) < 0;
  const day = trip.days.find((entry) => entry.day === openDay);
  const guessed = trip.days.some((entry) => entry.weather?.usual);
  const total = trip.items.length + trip.extras.length;
  const packed = trip.packedIds.length + trip.extras.filter((entry) => entry.packed).length;
  const daysWorn = (id: number) => trip.days.filter((entry) => entry.look?.itemIds.includes(id)).length;

  function change(patch: { packedIds?: number[]; extras?: Extra[] }) {
    put("trips", (trips) => trips.map((t) => (t.id === trip.id ? { ...t, ...patch } : t))); // the tick answers at once
    api.updateTrip(trip.id, patch).catch((error: unknown) => {
      fail(error);
      void reload("trips");
    });
  }

  const tickItem = (id: number) => change({ packedIds: trip.packedIds.includes(id) ? trip.packedIds.filter((x) => x !== id) : [...trip.packedIds, id] });
  const tickExtra = (index: number) => change({ extras: trip.extras.map((entry, n) => (n === index ? { ...entry, packed: !entry.packed } : entry)) });

  function addExtra(event: FormEvent) {
    event.preventDefault();
    if (!extra.trim()) return;
    change({ extras: [...trip.extras, { name: extra.trim(), packed: false }] });
    setExtra("");
  }

  async function choosePajamas(pajamaIds: number[]) {
    const next = await api.updateTrip(trip.id, { pajamaIds });
    put("trips", (trips) => trips.map((t) => (t.id === trip.id ? next : t)));
    startTransition(() => setChoosing(false));
  }

  function edited(next: Trip) {
    put("trips", (trips) => trips.map((t) => (t.id === trip.id ? next : t)));
    void reload("plan");
    notify(t("Changes saved"));
    startTransition(() => setEditing(false));
  }

  async function swap(target: string) {
    const next = await api.repackDay(trip.id, target);
    put("trips", (trips) => trips.map((t) => (t.id === trip.id ? next : t)));
    if (next.notice) notify(next.notice);
    void reload("plan");
  }

  async function remove() {
    setBusy(true);
    try {
      await api.deleteTrip(trip.id);
      onClose();
      put("trips", (trips) => trips.filter((t) => t.id !== trip.id));
      void reload("plan");
      notify(t("Trip deleted"));
    } catch (error) {
      fail(error);
      setBusy(false);
    }
  }

  return (
    <Sheet title={title(trip)} onClose={onClose} wide>
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 pt-2.5 wrap-anywhere text-muted">{trip.name ? `${city(trip.place)}, ` : ""}{dateRange(trip.startDay, trip.endDay)}{trip.note ? `. ${trip.note}` : ""}</p>
        <Button variant="quiet" className="-mr-3 shrink-0 px-3" icon={<Pencil className="size-4" aria-hidden />} onClick={() => startTransition(() => setEditing(true))}>{t("Edit details")}</Button>
      </div>
      {trip.notice && <div className="mt-3"><Notice>{trip.notice}</Notice></div>}
      <ul className="-mx-5 mt-4 flex snap-x scroll-px-5 gap-3 overflow-x-auto px-5 pb-1 [scrollbar-width:none] sm:-mx-7 sm:scroll-px-7 sm:px-7">
        {trip.days.map((entry) => (
          <li key={entry.day} className="w-36 shrink-0 snap-start sm:w-40">
            <button type="button" disabled={!entry.look} onClick={() => startTransition(() => setOpenDay(entry.day))} className="group block w-full text-left">
              <span className="mb-1.5 flex items-center justify-between gap-1 px-1 text-sm">
                <span className="font-semibold">{fromKey(entry.day).toLocaleDateString(locale(), { weekday: "short" })} <span className="font-normal text-muted">{fromKey(entry.day).getDate()}</span></span>
                {entry.weather && <span className="inline-flex items-center gap-1 text-muted tabular-nums"><WeatherIcon name={entry.weather.icon} />{degrees(entry.weather)}</span>}
              </span>
              <span className="stage relative block aspect-[4/5] overflow-hidden rounded-3xl transition-transform duration-300 group-active:scale-[0.97]" style={cloth(entry.look ? lookColor(entry.look) : "")}>
                {entry.look && <FlatLay key={entry.look.id} outfit={entry.look} still />}
              </span>
              <span className="mt-1.5 block truncate px-1 text-sm text-muted">{entry.look?.name ?? t("No outfit")}</span>
            </button>
          </li>
        ))}
      </ul>
      {guessed && !over && <p className="mt-3 text-sm text-muted">{t("“About” means it's based on last year's weather. You'll see the real forecast closer to your trip.")}</p>}

      <div className="mt-8 flex items-baseline justify-between gap-3">
        <h3 className="text-2xl font-medium">{t("Packing list")}</h3>
        <span className="text-sm text-muted tabular-nums" role="status">{packed === total ? t("All packed") : t("{packed} of {total}", { packed, total })}</span>
      </div>
      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-tile" aria-hidden><div className="h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${total ? (packed / total) * 100 : 0}%` }} /></div>
      <div className="mt-4 grid gap-x-8 gap-y-6 *:min-w-0 md:grid-cols-2">
        <div>
        <ul className="space-y-1">
          {trip.items.map((item) => (
            <li key={item.id}>
              <Tick checked={trip.packedIds.includes(item.id)} onChange={() => tickItem(item.id)}>
                <span className="stage block size-14 shrink-0 rounded-2xl p-1.5" style={cloth(item.primaryColor)}><Garment item={item} /></span>
                <span className="min-w-0">
                  <span className="block truncate font-medium">{fullName(item)}</span>
                  <span className="block text-sm text-muted">{trip.pajamaIds.includes(item.id) ? t("To sleep in") : daysWorn(item.id) === 1 ? t("For 1 day") : t("For {days} days", { days: daysWorn(item.id) })}</span>
                </span>
              </Tick>
            </li>
          ))}
        </ul>
        {!over && trip.days.length > 1 && pajamas.length > 0 && (
          <Button variant="quiet" className="mt-1 -ml-3" icon={<Moon className="size-4" aria-hidden />} onClick={() => startTransition(() => setChoosing(true))}>{trip.pajamaIds.length > 0 ? t("Change pajamas") : t("Add pajamas")}</Button>
        )}
        </div>
        <div>
          <ul className="space-y-1">
            {trip.extras.map((entry, index) => (
              <li key={`${entry.name}-${index}`} className="flex items-center">
                <div className="min-w-0 flex-1"><Tick checked={entry.packed} onChange={() => tickExtra(index)}><span className="font-medium">{entry.name}</span></Tick></div>
                <IconButton label={t("Remove {name}", { name: entry.name })} onClick={() => change({ extras: trip.extras.filter((_, n) => n !== index) })}><X className="size-4" aria-hidden /></IconButton>
              </li>
            ))}
          </ul>
          <form onSubmit={addExtra} className="mt-3 flex gap-2">
            <input aria-label={t("Something else to pack")} value={extra} maxLength={60} placeholder={t("Passport, book")} onChange={(e) => setExtra(e.target.value)} className={inputClass} />
            <Button type="submit" disabled={!extra.trim()}>{t("Add")}</Button>
          </form>
        </div>
      </div>

      <div className="mt-8 border-t border-line pt-4">
        {removing ? (
          <div className="flex flex-wrap items-center gap-2">
            <p className="mr-auto font-medium">{t("Delete this trip and its outfits?")}</p>
            <Button variant="danger" busy={busy} onClick={() => void remove()}>{t("Delete")}</Button>
            <Button onClick={() => setRemoving(false)}>{t("Keep it")}</Button>
          </div>
        ) : (
          <Button variant="quiet" className="-ml-3" icon={<Trash2 className="size-4" aria-hidden />} onClick={() => setRemoving(true)}>{t("Delete trip")}</Button>
        )}
      </div>
      {editing && <TripForm trip={trip} onSaved={edited} onClose={() => startTransition(() => setEditing(false))} />}
      {choosing && <Pajamas items={pajamas} packed={trip.pajamaIds} onSave={choosePajamas} onClose={() => startTransition(() => setChoosing(false))} />}
      {day?.look && (
        <Sheet title={shortDate(day.day)} onClose={() => startTransition(() => setOpenDay(null))}>
          <OutfitCard key={day.look.id} outfit={day.look} onSwap={daysUntil(day.day) > 0 ? () => swap(day.day) : undefined} />
        </Sheet>
      )}
    </Sheet>
  );
}

function Pajamas({ items, packed, onSave, onClose }: { items: Item[]; packed: number[]; onSave: (ids: number[]) => Promise<void>; onClose: () => void }) {
  const { fail } = useToast();
  const [chosen, setChosen] = useState(() => new Set(packed));
  const [busy, setBusy] = useState(false);

  function toggle(id: number) {
    const next = new Set(chosen);
    if (!next.delete(id)) next.add(id);
    setChosen(next);
  }

  async function save() {
    setBusy(true);
    try {
      await onSave([...chosen]);
    } catch (error) {
      fail(error);
      setBusy(false);
    }
  }

  return (
    <Sheet title={t("Pajamas for this trip")} onClose={onClose}>
      <p className="mb-4 text-muted">{t("Tap the ones you want to pack.")}</p>
      <ul className="grid grid-cols-3 gap-x-2.5 gap-y-4 sm:grid-cols-4">
        {items.map((item) => (
          <li key={item.id}>
            <button type="button" aria-pressed={chosen.has(item.id)} onClick={() => toggle(item.id)} className="block w-full text-left">
              <span className={`stage relative block aspect-square rounded-2xl p-2 transition active:scale-95 ${chosen.has(item.id) ? "outline-3 outline-accent" : ""}`} style={cloth(item.primaryColor)}>
                <Garment item={item} />
                {chosen.has(item.id) && <span className="absolute -top-1.5 -right-1.5 flex size-6 items-center justify-center rounded-full bg-accent text-accent-ink"><Check className="size-3.5" strokeWidth={3} aria-hidden /></span>}
              </span>
              <span className="mt-1.5 block px-1 text-sm leading-tight font-medium">{fullName(item)}</span>
              {item.inWash && <span className="block px-1 text-sm text-muted">{t("In the wash")}</span>}
            </button>
          </li>
        ))}
      </ul>
      <SheetFoot>
        <Button variant="primary" className="w-full" busy={busy} onClick={() => void save()}>{t("Save")}</Button>
      </SheetFoot>
    </Sheet>
  );
}

function Tick({ checked, onChange, children }: { checked: boolean; onChange: () => void; children: ReactNode }) {
  return (
    <button type="button" role="checkbox" aria-checked={checked} onClick={onChange} className={`flex min-h-12 w-full items-center gap-3 rounded-2xl py-1 pr-2 text-left transition active:scale-[0.99] ${checked ? "opacity-55" : ""}`}>
      <span className={`flex size-6 shrink-0 items-center justify-center rounded-full border-2 transition ${checked ? "border-accent bg-accent text-accent-ink" : "border-line"}`}>{checked && <Check className="size-3.5" strokeWidth={3} aria-hidden />}</span>
      {children}
    </button>
  );
}
