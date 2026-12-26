"use client";

import { ArrowLeft, CalendarPlus, CalendarX, Pencil, Share2, Shirt, ThumbsDown, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { addTransitionType, startTransition, useState, type FormEvent } from "react";
import { api } from "@/lib/api";
import { dayName, daysUntil, onDay, shortDate } from "@/lib/format";
import { lookPicture, shareFile } from "@/lib/share";
import { findLook, hideLook, putLook, reload, useStore } from "@/lib/store";
import type { Outfit } from "@/lib/types";
import { lookColor } from "./garment";
import type { Planned } from "./outfit-card";
import { useToast } from "./toast";
import { Button, Field, inputClass, Loading, Row, Sheet } from "./ui";
import { WeatherIcon } from "./weather-icon";

type Step = "all" | "day" | "name";

const TITLES: Record<Step, string> = { all: "", day: "Which day?", name: "Rename look" };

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
      if (result === "saved") notify("Saved as a picture");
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
      notify(`Taken off the plan for ${onDay(entry.day)}`, {
        label: "Undo",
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
    notify(own ? "Look deleted" : "Noted. You'll see less like it", {
      label: "Undo",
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
        <Button variant="quiet" className="-mt-1 mb-2 -ml-3 px-3" icon={<ArrowLeft className="size-4" aria-hidden />} onClick={() => setStep("all")}>Back</Button>
      )}
      {step === "all" && (
        <div className="-mx-3 space-y-1 pt-1">
          <Row icon={CalendarPlus} title={ahead ? "Move to another day" : "Plan for a day"} detail="The next two weeks" onClick={() => setStep("day")} />
          <Row icon={Shirt} title="Change pieces" detail="Swap a piece, or add one" onClick={change} />
          <Row icon={Share2} title="Share as a picture" detail="To ask a friend, or keep in your photos" busy={sharing} disabled={!outfit.items.length} onClick={() => void share()} />
          <Row icon={Pencil} title="Rename" onClick={() => setStep("name")} />
          {ahead && <Row icon={CalendarX} title={`Take off the plan for ${onDay(planned.day)}`} onClick={() => void unplan(planned)} />}
          {own ? (
            <Row icon={Trash2} tone="bad" title="Delete this look" detail="Your clothes stay in the closet" onClick={reject} />
          ) : (
            <Row icon={ThumbsDown} title="Not for me" detail="Teaches the stylist what you don't like" onClick={reject} />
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
      notify(`Planned for ${onDay(day)}`, {
        label: "Undo",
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
                <span className="block truncate text-sm text-muted">{here ? "This look is planned" : looks.length > 0 ? looks.map((look) => look.outfit.name).join(", ") : trip ? `In ${trip}` : "Nothing planned"}</span>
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
      <Field label="Name"><input autoFocus value={name} maxLength={120} onChange={(e) => setName(e.target.value)} className={inputClass} /></Field>
      <Button type="submit" variant="primary" className="w-full" busy={busy} disabled={!name.trim()}>Save</Button>
    </form>
  );
}
