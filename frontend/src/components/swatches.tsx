import { Check } from "lucide-react";
import { COLORS } from "@/lib/clothes";
import { swatch, sentenceCase } from "@/lib/format";
import { colorWord } from "@/lib/words";

const LIGHT = ["white", "cream", "beige", "yellow", "light blue", "pink"];

/** Colors to choose one from. A color that isn't among them, such as one the AI saw, is put in front. */
export function Swatches({ label, value, onChange }: { label: string; value: string; onChange: (color: string) => void }) {
  const current = value.trim().toLowerCase();
  const all: string[] = current && !COLORS.some((color) => color === current) ? [current, ...COLORS] : [...COLORS];
  return (
    <div role="radiogroup" aria-label={label} className="-m-1 flex flex-wrap">
      {all.map((color) => {
        const chosen = color === current;
        const paint = swatch(color);
        return (
          <button key={color} type="button" role="radio" aria-checked={chosen} aria-label={sentenceCase(colorWord(color))} title={sentenceCase(colorWord(color))} onClick={() => onChange(color)} className="flex size-11 items-center justify-center transition active:scale-90">
            <span
              className={`flex size-8 items-center justify-center rounded-full border border-ink/15 ${chosen ? "outline-2 outline-offset-2 outline-accent" : ""} ${paint ? "" : "bg-tile text-xs font-semibold"}`}
              style={paint ? { backgroundColor: paint } : undefined}
            >
              {chosen && <Check className={`size-4 ${LIGHT.includes(color) || !paint ? "text-[#260d13]" : "text-white"}`} strokeWidth={3} aria-hidden />}
            </span>
          </button>
        );
      })}
    </div>
  );
}
