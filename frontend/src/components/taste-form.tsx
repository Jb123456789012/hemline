"use client";

import { later, t } from "@/lib/i18n";
import type { Taste } from "@/lib/types";
import { Field, inputClass, Pill } from "./ui";

/** The stylist knows these by name. */
const STYLES = [later("Classic"), later("Minimal"), later("Laid-back"), later("Streetwear"), later("Sporty"), later("Dressy"), later("Colorful"), later("Edgy"), later("Romantic")] as const;

/** For those who do want to put it into words. The outfits they pick come first. */
export function TasteForm({ taste, onChange }: { taste: Taste; onChange: (taste: Taste) => void }) {
  const toggle = (style: string) => onChange({ ...taste, styles: taste.styles.includes(style) ? taste.styles.filter((s) => s !== style) : [...taste.styles, style] });
  return (
    <div className="space-y-7">
      <Field label={t("Anything you never wear?")}>
        <input className={inputClass} value={taste.notes} maxLength={400} placeholder={t("No shorts, never brown with black")} onChange={(e) => onChange({ ...taste, notes: e.target.value })} />
      </Field>
      <fieldset>
        <legend className="mb-1 font-medium">{t("Do you already know your style?")}</legend>
        <p className="mb-3 text-sm text-muted">{t("This is optional. It adds to the outfits you picked.")}</p>
        <div className="flex flex-wrap gap-2">
          {STYLES.map((style) => <Pill key={style} selected={taste.styles.includes(style)} onClick={() => toggle(style)}>{t(style)}</Pill>)}
        </div>
      </fieldset>
    </div>
  );
}
