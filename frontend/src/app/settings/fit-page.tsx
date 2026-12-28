"use client";

import { ChevronDown, Lock } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { cloth, Garment, itemName } from "@/components/garment";
import { useItems } from "@/components/item-provider";
import { useToast } from "@/components/toast";
import { Button, inputClass, Loading, Pill, Segmented } from "@/components/ui";
import { api } from "@/lib/api";
import { plural, t } from "@/lib/i18n";
import { put, refreshAll, useStore } from "@/lib/store";
import type { FitProfile, Item, LeaveOut, Part, Who } from "@/lib/types";
import { Section } from "./section";

const PARTS: { part: Part; label: string; how: string }[] = [
  { part: "chest", get label() { return t("Chest or bust"); }, get how() { return t("Around the fullest part, under your arms"); } },
  { part: "waist", get label() { return t("Waist"); }, get how() { return t("Where your pants sit"); } },
  { part: "hips", get label() { return t("Hips"); }, get how() { return t("Around the widest part"); } },
  { part: "inseam", get label() { return t("Inseam"); }, get how() { return t("From the crotch down to the ankle"); } },
];

const LEAVE_OUT: { value: LeaveOut; label: string; detail: string }[] = [
  { value: "none", get label() { return t("Nothing"); }, get detail() { return t("Everything is included. You'll still see a note when a size looks wrong."); } },
  { value: "sure", get label() { return t("What doesn't fit"); }, get detail() { return t("Clothes that are clearly the wrong size, or that you said don't fit."); } },
  { value: "doubtful", get label() { return t("Anything that might not fit"); }, get detail() { return t("This includes clothes that could be a little tight or loose."); } },
];

type Typed = Record<Part, string>;

const CM = 2.54;
const shownIn = (inches: number | null, unit: FitProfile["unit"]) => (inches === null ? "" : String(unit === "cm" ? Math.round(inches * CM * 2) / 2 : Math.round(inches * 4) / 4));
const typedFrom = (fit: FitProfile, unit = fit.unit): Typed => ({ chest: shownIn(fit.chest, unit), waist: shownIn(fit.waist, unit), hips: shownIn(fit.hips, unit), inseam: shownIn(fit.inseam, unit) });
const inches = (typed: string, unit: FitProfile["unit"]) => {
  const amount = Number(typed.replace(",", "."));
  return !typed.trim() || !amount ? null : unit === "cm" ? amount / CM : amount;
};

export function FitPage() {
  const { data: fit, error } = useStore("fit");
  return (
    <Section title={t("My measurements")} intro={t("Fill in what you know. Clothes that don't fit right now won't show up in searches, new outfits, plans or trips. They stay in your closet and come back when your measurements change.")}>
      {fit ? <><Form saved={fit} /><Result fit={fit} /></> : <Loading error={error} />}
    </Section>
  );
}

function Form({ saved }: { saved: FitProfile }) {
  const { notify, fail } = useToast();
  const [fit, setFit] = useState(saved);
  const [typed, setTyped] = useState(() => typedFrom(saved));
  const [near, setNear] = useState<Part | null>(null);
  const [busy, setBusy] = useState(false);
  const start = typedFrom(saved);
  const changed = PARTS.some(({ part }) => typed[part].trim() !== (fit.unit === saved.unit ? start : typedFrom(saved, fit.unit))[part])
    || (["unit", "sizes", "shoe", "leaveOut"] as const).some((key) => fit[key] !== saved[key]);

  /** A number that wasn't touched is kept as it was, so switching back and forth doesn't round it. */
  const value = (part: Part, unit = fit.unit) => (typed[part].trim() === shownIn(fit[part], unit) ? fit[part] : inches(typed[part], unit));

  function switchUnit(unit: FitProfile["unit"]) {
    const next = { ...fit, unit, chest: value("chest"), waist: value("waist"), hips: value("hips"), inseam: value("inseam") };
    setFit(next);
    setTyped(typedFrom(next));
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const next = await api.saveFit({ ...fit, chest: value("chest"), waist: value("waist"), hips: value("hips"), inseam: value("inseam") });
      put("fit", next);
      setFit(next);
      setTyped(typedFrom(next));
      refreshAll(); // what fits shows on every screen
      notify(t("Measurements saved"));
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(event) => void save(event)} className="space-y-8">
      <div className="rounded-[1.75rem] bg-panel p-4 sm:p-6">
        <Segmented label={t("Unit")} className="max-w-xs" value={fit.unit} onChange={switchUnit} options={[{ value: "in", label: t("Inches") }, { value: "cm", label: t("Centimeters") }]} />
        <div className="mt-5 grid grid-cols-[minmax(0,1fr)_7rem] gap-4 sm:grid-cols-[minmax(0,1fr)_11rem] sm:gap-8">
          <div className="space-y-4">
            {PARTS.map(({ part, label, how }) => (
              <label key={part} className="block">
                <span className="block font-medium">{label}</span>
                <span className="mb-1.5 block text-sm leading-snug text-muted">{how}</span>
                <span className="relative block">
                  <input
                    className={`${inputClass} pr-11`} value={typed[part]} inputMode="decimal" maxLength={6} placeholder={t("Optional")} autoComplete="off"
                    onFocus={() => setNear(part)} onBlur={() => setNear(null)}
                    onChange={(e) => setTyped({ ...typed, [part]: e.target.value.replace(/[^\d.,]/g, "") })}
                  />
                  <span className="pointer-events-none absolute top-1/2 right-4 -translate-y-1/2 text-sm text-muted" aria-hidden>{fit.unit}</span>
                </span>
              </label>
            ))}
            <label className="block">
              <span className="block font-medium">{t("Shoe size")}</span>
              <span className="mb-1.5 block text-sm leading-snug text-muted">{t("For example, 9.5 or EU 42")}</span>
              <input className={inputClass} value={fit.shoe} maxLength={20} placeholder={t("Optional")} autoComplete="off" onChange={(e) => setFit({ ...fit, shoe: e.target.value })} />
            </label>
          </div>
          <Figure near={near} />
        </div>
      </div>

      <div>
        <p className="mb-1 font-medium">{t("Whose sizes do you wear?")}</p>
        <p className="mb-3 text-sm text-muted">{t("A women's M and a men's M are cut differently.")}</p>
        <Segmented<Who> label={t("Whose sizes do you wear?")} className="max-w-md" value={fit.sizes || "mix"} onChange={(sizes) => setFit({ ...fit, sizes })} options={[{ value: "women", label: t("Women's") }, { value: "men", label: t("Men's") }, { value: "mix", label: t("Both") }]} />
      </div>

      <fieldset>
        <legend className="mb-3 font-medium">{t("What do you want to leave out?")}</legend>
        <div className="flex flex-wrap gap-2">
          {LEAVE_OUT.map(({ value: option, label }) => <Pill key={option} selected={fit.leaveOut === option} onClick={() => setFit({ ...fit, leaveOut: option })}>{label}</Pill>)}
        </div>
        <p className="mt-3 text-sm text-muted">{LEAVE_OUT.find((option) => option.value === fit.leaveOut)?.detail}</p>
      </fieldset>

      <div>
        <Button type="submit" variant="primary" className="w-full sm:w-auto" busy={busy} disabled={!changed}>{t("Save")}</Button>
        <p className="mt-4 flex items-start gap-2.5 text-sm text-muted"><Lock className="mt-0.5 size-4 shrink-0" aria-hidden />{t("Your measurements stay on your computer. They're never sent to the AI helper, and they don't show up in anyone else's closet here.")}</p>
      </div>
    </form>
  );
}

const LINES: Record<Part, string> = {
  chest: "M62 82 Q100 93 138 82",
  waist: "M72 134 Q100 143 128 134",
  hips: "M62 178 Q100 190 138 178",
  inseam: "M100 208 V344",
};

/** Where each measurement is taken. The one being filled in stands out. */
function Figure({ near }: { near: Part | null }) {
  return (
    <svg viewBox="28 0 144 366" className="sticky top-6 mx-auto w-full self-start" role="img" aria-label={t("Where to measure: around the chest, waist and hips, and down the inside of the leg")}>
      <g className="fill-tile stroke-line" strokeWidth="1.5" strokeLinejoin="round">
        <path d="M57 42 C44 46 42 62 42 82 C41 112 38 140 35 172 C34 186 37 194 41 194 C46 194 47 186 48 174 C52 146 57 118 60 88 Z" />
        <path d="M143 42 C156 46 158 62 158 82 C159 112 162 140 165 172 C166 186 163 194 159 194 C154 194 153 186 152 174 C148 146 143 118 140 88 Z" />
        <path d="M89 6 H111 C111 22 113 28 124 33 L143 41 C147 56 143 70 138 84 C134 104 128 118 128 134 C130 150 138 160 139 180 C141 214 133 248 130 276 C128 304 124 330 122 354 H107 C108 320 104 286 103 256 C102 236 101 220 100 204 C99 220 98 236 97 256 C96 286 92 320 93 354 H78 C76 330 72 304 70 276 C67 248 59 214 61 180 C62 160 70 150 72 134 C72 118 66 104 62 84 C57 70 53 56 57 41 L76 33 C87 28 89 22 89 6 Z" />
      </g>
      {PARTS.map(({ part }) => (
        <path key={part} d={LINES[part]} fill="none" strokeLinecap="round" className={`stroke-accent transition-all duration-200 ${near && near !== part ? "opacity-25" : ""}`} strokeWidth={near === part ? 5 : 3} strokeDasharray={part === "inseam" ? "1 7" : undefined} />
      ))}
    </svg>
  );
}

const count = (n: number) => plural(n, "{n} item", "{n} items");

/** What it comes down to, so that nobody has to wonder where a shirt went. */
function Result({ fit }: { fit: FitProfile }) {
  const { fail } = useToast();
  const [busy, setBusy] = useState(false);
  const items = (useStore("items").data ?? []).filter((item) => item.category !== "accessory");
  const known = fit.chest || fit.waist || fit.hips || fit.inseam || fit.shoe;
  const marked = items.filter((item) => item.fitSays !== "").length;
  if (items.length === 0 || (!known && marked === 0)) return null;
  const off = items.filter((item) => item.fit === "no");
  const doubtful = items.filter((item) => item.fit === "maybe");
  const unsized = items.filter((item) => item.fit === "unknown" && !item.size);
  const unclear = items.filter((item) => item.fit === "unknown" && item.size);
  const good = items.filter((item) => item.fit === "yes").length;

  async function forget() {
    setBusy(true);
    try {
      put("items", await api.forgetFits());
      refreshAll();
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-12">
      <h2 className="text-2xl font-medium">{t("How your closet fits")}</h2>
      <p className="mt-1 mb-4 text-muted">{good > 0 && `${plural(good, "{n} item should fit.", "{n} items should fit.")} `}{t("Brands vary, so if one is wrong, tap it to change it.")}</p>
      <div className="space-y-2">
        <Group title={t("Doesn't fit right now")} items={off} out={fit.leaveOut !== "none"} />
        <Group title={t("Might not fit well")} items={doubtful} out={fit.leaveOut === "doubtful"} />
        <Group title={t("No size added")} items={unsized}>{t("Tap one to add its size or say whether it fits. Until then, they're included as usual.")}</Group>
        <Group title={t("Can't tell from the size")} items={unclear}>{t("Either you haven't added the measurement for these, or the size isn't clear enough. They're included as usual.")}</Group>
      </div>
      {marked > 0 && (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <p className="min-w-48 flex-1 text-sm text-muted">{plural(marked, "You told Hemline how {n} item fits. Has anything changed?", "You told Hemline how {n} items fit. Has anything changed?")}</p>
          <Button busy={busy} onClick={() => void forget()}>{t("Use the sizes instead")}</Button>
        </div>
      )}
    </section>
  );
}

function Group({ title, items, out = false, children }: { title: string; items: Item[]; out?: boolean; children?: ReactNode }) {
  const { open, openFrom } = useItems();
  if (items.length === 0) return null;
  return (
    <details className="group rounded-3xl bg-panel">
      <summary className="flex min-h-16 cursor-pointer list-none items-center gap-3 rounded-3xl px-5 py-2.5 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{title}</span>
          <span className="block text-sm text-muted">{count(items.length)}{out ? t(", left out for now") : ""}</span>
        </span>
        <ChevronDown className="size-5 shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="px-5 pb-5">
        {children && <p className="mb-4 text-sm text-muted">{children}</p>}
        <ul className="space-y-1">
          {items.map((item) => {
            const from = `fit-${item.id}`;
            return (
              <li key={item.id}>
                <button type="button" onClick={() => open(item, from)} className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-3.5 rounded-2xl p-2 text-left transition hover:bg-tile active:scale-[0.99]">
                  <span className="stage block size-16 shrink-0 rounded-2xl p-2" style={cloth(item.primaryColor)}>{openFrom !== from && <Garment item={item} />}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{itemName(item)}</span>
                    {(item.fitWhy || item.size) && <span className="block text-sm text-muted">{item.fitWhy || t("Size {size}", { size: item.size })}</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </details>
  );
}
