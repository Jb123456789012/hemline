"use client";

import { CalendarPlus, CalendarX, Pencil, Share2, Shirt, ThumbsDown, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { addTransitionType, startTransition, useState, type FormEvent } from "react";
import { api } from "@/lib/api";
import { dayName, daysUntil, onDay, shortDate } from "@/lib/format";
import { t } from "@/lib/i18n";
import { lookPicture, shareFile } from "@/lib/share";
import { findLook, hideLook, putLook, reload, useStore } from "@/lib/store";
import type { Outfit } from "@/lib/types";
import { lookColor } from "./garment";
import type { Planned } from "./outfit-card";
import { useToast } from "./toast";
import { BackButton, Button, Field, inputClass, Loading, Row, Sheet } from "./ui";
import { WeatherIcon } from "./weather-icon";

type Step = "all" | "day" | "name";

const TITLES: Record<Step, string> = { all: "", get day() { return t("Which day?"); }, get name() { return t("Rename outfit"); } };

/** Everything else that can be done with a look. */
export function LookMenu({ outfit, planned, onClose }: { outfit: Outfit; planned?: Planned; onClose: () => void }) {
  const { notify, fail } = useToast();
  const router = useRouter();
  const [step, setStep] = useState<Step>("all");
  const [sharing, setSharing] = useState(false);
  const own = outfit.kind === "own";
  const ahead = planned !== undefined && daysUntil(planned.day) >= 0;

  function change() {
    startTransition(() => {
      addTransitionType("forward");
      onClose();
      router.push(`/create?look=${outfit.id}`);
    });
  }

  async function share() {
    setSharing(true);
    try {
      const result = await shareFile(await lookPicture(outfit, lookColor(outfit)), outfit.name);
      if (result === "saved") notify(t("Saved as a picture"));
      if (result !== "cancelled") onClose();
    } catch (error) {
      fail(error);
    } finally {
      setSharing(false);
    }
  }

  async function unplan(entry: Planned) {
    onClose();
    try {
      await api.unplanLook(entry.id);
      await reload("plan");
      notify(t("Removed from the plan for {day}", { day: onDay(entry.day) }), {
        label: t("Undo"),
        run: () => void api.planLook(entry.day, outfit.id).then(() => reload("plan")).catch(fail),
      });
    } catch (error) {
      fail(error);
    }
  }

  function reject() {
    const back = hideLook(outfit.id);
    onClose();
    const sent = api.updateOutfit(outfit.id, { isRejected: true }).catch((error: unknown) => {
      back.restore();
      fail(error);
    });
    notify(own ? t("Outfit deleted") : t("Got it. You'll see fewer like this"), {
      label: t("Undo"),
      run: () => {
        back.restore();
        void sent
          .then(() => api.updateOutfit(outfit.id, { isRejected: false, isFavorite: outfit.isFavorite }))
          .then(() => Promise.all(back.days.map((day) => api.planLook(day, outfit.id))))
          .then(() => reload("plan"))
          .catch(fail);
      },
    });
  }

  return (
    <Sheet title={TITLES[step] || outfit.name} onClose={onClose}>
      {step !== "all" && (
        <BackButton className="-mt-1 mb-2" onClick={() => setStep("all")} />
      )}
      {step === "all" && (
        <div className="-mx-3 space-y-1 pt-1">
          <Row icon={CalendarPlus} title={ahead ? t("Move to another day") : t("Plan for a day")} opens detail={t("The next two weeks")} onClick={() => setStep("day")} />
          <Row icon={Shirt} title={t("Edit outfit")} opens detail={t("Swap, add or remove clothes")} onClick={change} />
          <Row icon={Share2} title={t("Share as a picture")} detail={t("Send it to a friend or save it")} busy={sharing} disabled={!outfit.items.length} onClick={() => void share()} />
          <Row icon={Pencil} title={t("Rename")} opens onClick={() => setStep("name")} />
          {ahead && <Row icon={CalendarX} title={t("Remove from the plan for {day}", { day: onDay(planned.day) })} onClick={() => void unplan(planned)} />}
          {own ? (
            <Row icon={Trash2} tone="bad" title={t("Delete this outfit")} detail={t("Your clothes stay in your closet")} onClick={reject} />
          ) : (
            <Row icon={ThumbsDown} title={t("Not for me")} detail={t("See fewer outfits like this")} onClick={reject} />
          )}
        </div>
      )}
      {step === "day" && <DayList outfit={outfit} planned={ahead ? planned : undefined} onDone={onClose} />}
      {step === "name" && <NameForm outfit={outfit} onDone={onClose} />}
    </Sheet>
  );
}

function DayList({ outfit, planned, onDone }: { outfit: Outfit; planned?: Planned; onDone: () => void }) {
  const { notify, fail } = useToast();
  const { data: days, error } = useStore("plan");
  const [busy, setBusy] = useState<string | null>(null);

  async function choose(day: string) {
    setBusy(day);
    try {
      const entry = await api.planLook(day, outfit.id);
      if (planned && planned.day !== day) await api.unplanLook(planned.id);
      await reload("plan");
      onDone();
      notify(t("Planned for {day}", { day: onDay(day) }), {
        label: t("Undo"),
        run: () =>
          void api
            .unplanLook(entry.id)
            .then(() => (planned && planned.day !== day ? api.planLook(planned.day, outfit.id) : undefined))
            .then(() => reload("plan"))
            .catch(fail),
      });
    } catch (e) {
      fail(e);
      setBusy(null);
    }
  }

  if (!days) return <Loading error={error} />;
  return (
    <ul className="-mx-3">
      {days.map(({ day, weather, trip, looks }) => {
        const here = looks.some((look) => look.outfit.id === outfit.id);
        return (
          <li key={day}>
            <button type="button" disabled={here || busy !== null} aria-busy={busy === day || undefined} onClick={() => void choose(day)} className="flex min-h-14 w-full items-center gap-3 rounded-2xl px-3 py-2 text-left transition hover:bg-tile disabled:opacity-55">
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{dayName(day)} <span className="font-normal text-muted">{shortDate(day)}</span></span>
                <span className="block truncate text-sm text-muted">{here ? t("This outfit is planned") : looks.length > 0 ? looks.map((look) => look.outfit.name).join(", ") : trip ? t("In {trip}", { trip }) : t("Nothing planned")}</span>
              </span>
              {weather && (
                <span className="inline-flex items-center gap-1.5 text-sm text-muted tabular-nums"><WeatherIcon name={weather.icon} />{weather.high}°</span>
              )}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function NameForm({ outfit, onDone }: { outfit: Outfit; onDone: () => void }) {
  const { fail } = useToast();
  const [name, setName] = useState(outfit.name);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const { name: saved } = await api.updateOutfit(outfit.id, { name: name.trim() });
      putLook({ ...(findLook(outfit.id) ?? outfit), name: saved });
      onDone();
    } catch (error) {
      fail(error);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-4">
      <Field label={t("Name")}><input autoFocus value={name} maxLength={120} onChange={(e) => setName(e.target.value)} className={inputClass} /></Field>
      <Button type="submit" variant="primary" className="w-full" busy={busy} disabled={!name.trim()}>{t("Save")}</Button>
    </form>
  );
}
