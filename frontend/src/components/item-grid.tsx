import { Check } from "lucide-react";
import { CATEGORY_LABELS } from "@/lib/looks";
import { CATEGORIES, type Item } from "@/lib/types";
import { cloth, fullName, Garment } from "./garment";

/** Clothes by category, to tap several of. */
export function ItemGrid({ items, chosen, onChange }: { items: Item[]; chosen: Set<number>; onChange: (chosen: Set<number>) => void }) {
  function toggle(id: number) {
    const next = new Set(chosen);
    if (!next.delete(id)) next.add(id);
    onChange(next);
  }
  return CATEGORIES.map((category) => {
    const mine = items.filter((item) => item.category === category);
    return mine.length > 0 && (
      <section key={category} className="mb-5">
        <h3 className="mb-2 font-sans text-sm font-semibold tracking-normal text-muted">{CATEGORY_LABELS[category]}</h3>
        <ul className="grid grid-cols-4 gap-2 sm:grid-cols-5">
          {mine.map((item) => {
            const on = chosen.has(item.id);
            return (
              <li key={item.id}>
                <button type="button" aria-label={fullName(item)} aria-pressed={on} onClick={() => toggle(item.id)} className={`stage relative block aspect-square w-full rounded-2xl p-2 transition active:scale-95 ${on ? "outline-3 outline-accent" : ""}`} style={cloth(item.primaryColor)}>
                  <Garment item={item} />
                  {on && <span className="absolute -top-1.5 -right-1.5 flex size-6 items-center justify-center rounded-full bg-accent text-accent-ink"><Check className="size-3.5" strokeWidth={3} aria-hidden /></span>}
                </button>
              </li>
            );
          })}
        </ul>
      </section>
    );
  });
}
