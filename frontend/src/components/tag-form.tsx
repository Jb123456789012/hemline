"use client";

import { ChevronDown } from "lucide-react";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { categoryOf, fromKind, groupOf, GROUPS, KINDS, nameIn, type Group } from "@/lib/clothes";
import { sentenceCase, titleCase } from "@/lib/format";
import { FORMALITIES, SEASONS, WARMTH, type ClothingTags } from "@/lib/types";
import { Swatches } from "./swatches";
import { Field, inputClass, Pill, Switch } from "./ui";

interface TagFormProps {
  initial: ClothingTags;
  onSubmit: (tags: ClothingTags) => void;
  children: ReactNode; // the buttons, including one with type="submit"
  onEdit?: () => void;
  /** Keeps the buttons in view while a long form scrolls, inside a sheet or on a page. */
  pinned: "sheet" | "page";
  /** Lets a button outside the form submit it. */
  id?: string;
  /** Shows every detail from the start, for changing something in particular. */
  full?: boolean;
}

const PINNED = {
  sheet: "bottom-0 -mx-5 -mb-(--sheet-end) px-5 pb-(--sheet-end) sm:mx-0 sm:px-0",
  // Above the tab bar on phones.
  page: "bottom-(--bar-top) pb-5 md:pb-4",
} as const;

const EDGE = "-mx-5 flex gap-2 overflow-x-auto px-5 py-0.5 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0";

const GROUP_NAMES: Record<Group, string> = { top: "Top", bottom: "Bottom", dress: "Dress or bodysuit", outerwear: "Outerwear", shoes: "Shoes", accessory: "Accessory", pajamas: "Pajamas" };

const amount = (typed: string) => Math.max(0, Number(typed.replace(",", ".")) || 0);
const digits = (typed: string) => typed.replace(/[^\d.,]/g, "");

export function TagForm({ initial, onSubmit, children, onEdit, pinned, id, full = false }: TagFormProps) {
  const [tags, setTags] = useState(initial);
  const [asDress, setAsDress] = useState(() => groupOf(initial) === "dress"); // also while its name is still being typed
  const [colors, setColors] = useState(initial.secondaryColors.join(", "));
  const [price, setPrice] = useState(initial.price ? String(initial.price) : "");
  const [worth, setWorth] = useState(initial.worth ? String(initial.worth) : "");
  const [more, setMore] = useState(full);
  const warmthId = useId();
  const moreId = useId();
  const [seen, setSeen] = useState(initial);
  const set = (patch: Partial<ClothingTags>) => {
    onEdit?.();
    setTags((current) => ({ ...current, ...patch }));
  };

  // Read label fills in an empty brand or size. Anything already typed here is kept.
  if (initial.brand !== seen.brand || initial.size !== seen.size) {
    setSeen(initial);
    setTags((current) => ({ ...current, brand: current.brand || initial.brand, size: current.size || initial.size }));
  }

  const group: Group = asDress ? "dress" : groupOf(tags);
  const known = KINDS[group];

  /** A name that belongs to another group would put it back there, so that goes. The one it came with returns. */
  function choose(next: Group) {
    const category = categoryOf(next);
    const fits = (name: string) => (next === "dress") === (groupOf({ category, subCategory: name }) === "dress");
    setAsDress(next === "dress");
    set({ category, subCategory: [tags.subCategory, initial.subCategory].find((name) => name && fits(name)) ?? "" });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    onSubmit({
      ...tags,
      subCategory: nameIn(group, tags.subCategory),
      secondaryColors: colors.split(",").map((c) => c.trim()).filter(Boolean).slice(0, 8),
      price: amount(price),
      worth: amount(worth),
      giftFrom: tags.isGift ? tags.giftFrom : "",
    });
  }

  const typed = tags.subCategory.trim().toLowerCase();
  const summary = [tags.printText && `“${tags.printText}”`, tags.brand, tags.size && `size ${tags.size}`, tags.formality, WARMTH[tags.warmthScore - 1]?.toLowerCase(), tags.season.length === SEASONS.length ? "all year" : tags.season.join(", ")].filter(Boolean).join(", ");

  return (
    <form id={id} onSubmit={submit} className="space-y-5">
      <fieldset>
        <legend className="mb-2 text-sm font-medium">What is it?</legend>
        <div className={EDGE}>
          {GROUPS.map((one) => <Pill key={one} selected={group === one} onClick={() => one !== group && choose(one)}>{GROUP_NAMES[one]}</Pill>)}
        </div>
        <input aria-label="Type" className={`${inputClass} mt-3`} value={tags.subCategory} maxLength={80} placeholder={`For example, ${known[0]?.name}`} autoCapitalize="none" onChange={(e) => set({ subCategory: e.target.value })} />
        <div className={`${EDGE} mt-2`}>
          {known.map((kind) => (
            <button key={kind.name} type="button" aria-pressed={typed === kind.name} onClick={() => set(fromKind(kind))} className={`min-h-10 shrink-0 rounded-full border px-3.5 text-sm font-medium transition active:scale-95 ${typed === kind.name ? "border-accent bg-accent-soft text-accent" : "border-line text-muted hover:text-ink"}`}>
              {sentenceCase(kind.name)}
            </button>
          ))}
        </div>
      </fieldset>
      <div>
        <p className="mb-2 text-sm font-medium">Main color{tags.primaryColor && <span className="font-normal text-muted">: {tags.primaryColor}</span>}</p>
        <Swatches label="Main color" value={tags.primaryColor} onChange={(primaryColor) => set({ primaryColor })} />
      </div>
      <div className="rounded-2xl bg-panel">
        <button type="button" aria-expanded={more} aria-controls={moreId} onClick={() => setMore(!more)} className="flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left">
          <span className="min-w-0 flex-1">
            <span className="block font-medium">More details</span>
            {!more && <span className="block truncate text-sm text-muted">{sentenceCase(summary) || "Brand, size, material, gift and value"}</span>}
          </span>
          <ChevronDown className={`size-5 shrink-0 text-muted transition-transform ${more ? "rotate-180" : ""}`} aria-hidden />
        </button>
        <div id={moreId} hidden={!more} className="space-y-5 px-4 pt-1 pb-5">
          <div className="grid grid-cols-2 gap-x-3 gap-y-4">
            <Field label="Brand"><input className={inputClass} value={tags.brand} maxLength={80} placeholder="From the label" onChange={(e) => set({ brand: e.target.value })} /></Field>
            <Field label="Size"><input className={inputClass} value={tags.size} maxLength={40} placeholder="M, 32x30" onChange={(e) => set({ size: e.target.value })} /></Field>
            <Field label="Other colors"><input className={inputClass} value={colors} placeholder="white, red" autoCapitalize="none" onChange={(e) => { onEdit?.(); setColors(e.target.value); }} /></Field>
            <Field label="What you paid"><input className={inputClass} value={price} inputMode="decimal" maxLength={10} placeholder="Optional" onChange={(e) => { onEdit?.(); setPrice(digits(e.target.value)); }} /></Field>
            <Field label="Material"><input className={inputClass} value={tags.material} maxLength={60} placeholder="Cotton, cashmere" autoCapitalize="none" onChange={(e) => set({ material: e.target.value })} /></Field>
            <Field label="Worth today"><input className={inputClass} value={worth} inputMode="decimal" maxLength={10} placeholder="Your best guess" onChange={(e) => { onEdit?.(); setWorth(digits(e.target.value)); }} /></Field>
          </div>
          <div>
            <div className="flex items-center justify-between gap-3">
              <span className="font-medium" aria-hidden>It was a gift</span>
              <Switch label="It was a gift" checked={tags.isGift} onChange={(isGift) => set({ isGift })} />
            </div>
            {tags.isGift && <input aria-label="Who gave it to you" className={`appear mt-2 ${inputClass}`} value={tags.giftFrom} maxLength={80} placeholder="Who gave it to you? Optional" onChange={(e) => set({ giftFrom: e.target.value })} />}
          </div>
          <fieldset>
            <legend className="mb-2 text-sm font-medium">Wear it for</legend>
            <div className="flex flex-wrap gap-2">
              {FORMALITIES.map((formality) => <Pill key={formality} selected={tags.formality === formality} onClick={() => set({ formality })}>{sentenceCase(formality)}</Pill>)}
            </div>
          </fieldset>
          <fieldset>
            <legend className="mb-2 text-sm font-medium">Seasons</legend>
            <div className="flex flex-wrap gap-2">
              {SEASONS.map((s) => (
                <Pill key={s} selected={tags.season.includes(s)} onClick={() => set({ season: tags.season.includes(s) ? tags.season.filter((x) => x !== s) : [...tags.season, s] })}>
                  {titleCase(s)}
                </Pill>
              ))}
            </div>
          </fieldset>
          <div>
            <label htmlFor={warmthId} className="block text-sm font-medium">Warmth: {WARMTH[tags.warmthScore - 1]?.toLowerCase()}</label>
            <input id={warmthId} type="range" min={1} max={5} value={tags.warmthScore} onChange={(e) => set({ warmthScore: Number(e.target.value) })} className="h-11 w-full accent-accent" />
          </div>
          <div className="grid gap-x-3 gap-y-4 sm:grid-cols-2">
            <Field label="Words on it"><input className={inputClass} value={tags.printText} maxLength={200} placeholder="For example, Route 66" onChange={(e) => set({ printText: e.target.value })} /></Field>
            <Field label="Picture or logo"><input className={inputClass} value={tags.printAbout} maxLength={120} placeholder="Band, team or film" onChange={(e) => set({ printAbout: e.target.value })} /></Field>
          </div>
          <Field label="Notes">
            <textarea className={`${inputClass} py-2.5`} rows={2} maxLength={1000} value={tags.notes} onChange={(e) => set({ notes: e.target.value })} />
          </Field>
        </div>
      </div>
      <div className={`sticky z-1 flex flex-wrap items-center gap-2 bg-canvas pt-3 ${PINNED[pinned]}`}>{children}</div>
    </form>
  );
}
