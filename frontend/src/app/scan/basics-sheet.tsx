"use client";

import { Check } from "lucide-react";
import { Fragment, useMemo, useState } from "react";
import { Picture } from "@/components/picture";
import { useToast } from "@/components/toast";
import { Button, Pill, Sheet, SheetFoot } from "@/components/ui";
import { Swatches } from "@/components/swatches";
import { cloth } from "@/components/garment";
import { api } from "@/lib/api";
import { basicPicture, BASICS, basicTags, basicUrl, type Basic } from "@/lib/basics";
import { sentenceCase, swatch } from "@/lib/format";
import { plural, t } from "@/lib/i18n";
import { CATEGORY_LABELS } from "@/lib/looks";
import { refresh } from "@/lib/store";
import { CATEGORIES, type Category } from "@/lib/types";
import { garment } from "@/lib/words";

/** A hyphen is a place to break a line, and "t-" at the end of one looks like a mistake. */
const unbroken = (name: string) => name.split(" ").map((word, n) => <Fragment key={n}>{n > 0 && " "}<span className="whitespace-nowrap">{word}</span></Fragment>);
const idOf = (basic: Basic, color: string) => `${basic.name}|${color}`;

/** Adds clothes without photographing them: choose a color, then tap everything owned in it. */
export function BasicsSheet({ onClose, onAdded }: { onClose: () => void; onAdded: (count: number) => void }) {
  const { fail } = useToast();
  const [color, setColor] = useState<string>("black");
  const [category, setCategory] = useState<Category>("top");
  const [chosen, setChosen] = useState<Map<string, { basic: Basic; color: string }>>(new Map());
  const [done, setDone] = useState<number | null>(null);
  const shown = useMemo(() => BASICS.filter((basic) => basic.category === category), [category]);
  const list = [...chosen.values()];

  function toggle(basic: Basic) {
    const next = new Map(chosen);
    const id = idOf(basic, color);
    if (!next.delete(id)) next.set(id, { basic, color });
    setChosen(next);
  }

  async function add() {
    setDone(0);
    let added = 0;
    try {
      // The last one added is shown first in the closet, so go from the shoes up.
      for (const { basic, color: tint } of [...list].reverse()) {
        await api.addBasic(await basicPicture(basic, tint), basicTags(basic, tint));
        added += 1;
        setDone(added);
        setChosen((now) => new Map([...now].filter(([id]) => id !== idOf(basic, tint))));
      }
      onAdded(added);
      onClose();
    } catch (error) {
      fail(error);
      setDone(null);
      if (added) onAdded(added);
    } finally {
      void refresh("items");
      void refresh("status");
    }
  }

  return (
    <Sheet title={t("Add basics")} onClose={onClose} wide>
      <p className="mb-4 text-muted">{t("Pick a color, then tap everything you own in that color. You can add real photos later.")}</p>
      <Swatches label={t("Color")} value={color} onChange={setColor} />
      <div className="-mx-5 mt-4 flex gap-2 overflow-x-auto px-5 py-0.5 [scrollbar-width:none] sm:mx-0 sm:px-0">
        {CATEGORIES.map((c) => <Pill key={c} selected={c === category} onClick={() => setCategory(c)}>{CATEGORY_LABELS[c]}</Pill>)}
      </div>
      <ul className="mt-4 grid grid-cols-3 gap-x-2.5 gap-y-4 sm:grid-cols-5 sm:gap-x-3">
        {shown.map((basic) => {
          const on = chosen.has(idOf(basic, color));
          const owned = list.filter((entry) => entry.basic.name === basic.name);
          return (
            <li key={basic.name}>
              <button type="button" aria-pressed={on} disabled={done !== null} onClick={() => toggle(basic)} className="block w-full text-left">
                <span className={`stage relative block aspect-square rounded-3xl p-3 transition active:scale-95 ${on ? "outline-3 outline-accent" : ""}`} style={cloth(color)}>
                  <Picture src={basicUrl(basic, color)} alt="" draggable={false} className="garment size-full object-contain" />
                  {on && <span className="absolute -top-1 -right-1 flex size-7 items-center justify-center rounded-full bg-accent text-accent-ink"><Check className="size-4" strokeWidth={3} aria-hidden /></span>}
                </span>
                <span className="mt-1.5 flex items-center gap-1.5 px-1 text-sm">
                  <span className="min-w-0 flex-1 leading-tight">{unbroken(sentenceCase(garment(basic.name)))}</span>
                  <span className="flex -space-x-1">{owned.slice(0, 4).map((entry) => <span key={entry.color} aria-hidden className="size-3 rounded-full border border-ink/20" style={{ backgroundColor: swatch(entry.color) ?? undefined }} />)}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <SheetFoot>
        <Button variant="primary" className="w-full" busy={done !== null} disabled={list.length === 0} onClick={() => void add()}>
          {done !== null ? t("Added {done} of {total}", { done, total: done + list.length }) : list.length === 0 ? t("Nothing selected") : plural(list.length, "Add {n} item", "Add {n} items")}
        </Button>
      </SheetFoot>
    </Sheet>
  );
}
