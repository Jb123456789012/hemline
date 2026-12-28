"use client";

import { Camera, CircleHelp, ThumbsDown, ThumbsUp } from "lucide-react";
import { startTransition, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { categoryOf, GROUP_LABELS, groupOf, GROUPS, KINDS, type Group } from "@/lib/clothes";
import { sentenceCase } from "@/lib/format";
import { t } from "@/lib/i18n";
import { useStore } from "@/lib/store";
import { type BuyOpinion, type Draft, type Item, type Wanted } from "@/lib/types";
import { garment } from "@/lib/words";
import { useCamera } from "./camera";
import { cloth, fullName, Garment } from "./garment";
import { Swatches } from "./swatches";
import { useToast } from "./toast";
import { Button, Pill, Sheet } from "./ui";

const NOTHING: Wanted = { category: "top", subCategory: "", primaryColor: "", warmthScore: 3, formality: "casual", printText: "", secondaryColors: [] };
const VERDICTS = { buy: { icon: ThumbsUp, look: "bg-good-soft text-good" }, maybe: { icon: CircleHelp, look: "bg-tile text-muted" }, skip: { icon: ThumbsDown, look: "bg-warn-soft text-warn" } } as const;
const EDGE = "-mx-5 flex gap-2 overflow-x-auto px-5 py-0.5 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0";

/** Tells whether something in a store is worth buying, as soon as it knows what it is and its color. */
export function BuyCheck({ onClose }: { onClose: () => void }) {
  const { fail } = useToast();
  const { data: status } = useStore("status");
  const [wanted, setWanted] = useState(NOTHING);
  const [asDress, setAsDress] = useState(false); // while nothing in that group is chosen yet
  const [said, setSaid] = useState<{ about: Wanted; opinion: BuyOpinion } | null>(null);
  const [reading, setReading] = useState(false);
  const answer = useRef<HTMLDivElement>(null);
  const ready = wanted.subCategory !== "" && wanted.primaryColor !== "";
  const group: Group = asDress && !wanted.subCategory ? "dress" : groupOf(wanted);
  const kinds = KINDS[group];
  const known = kinds.some((kind) => kind.name === wanted.subCategory);
  const opinion = ready ? said?.opinion : undefined;

  useEffect(() => {
    if (!ready) return;
    let active = true;
    api.checkBuying(wanted).then((result) => active && setSaid({ about: wanted, opinion: result }), (error: unknown) => active && fail(error));
    return () => {
      active = false;
    };
  }, [ready, wanted, fail]);

  // On a phone the answer comes in below what was tapped.
  const answered = said?.about === wanted;
  useEffect(() => {
    if (answered) answer.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [answered]);

  /** The photo is only looked at. It never becomes part of the closet. */
  async function read(photo: File) {
    setReading(true);
    let draft: Draft | null = null;
    try {
      const plain = await api.scan(photo);
      draft = plain;
      if (status?.aiReady) draft = await api.tagDraft(plain.id).catch(() => plain);
      const seen = draft.tags ?? draft.guess;
      if (!seen) throw new Error(t("Hemline couldn't tell what this is. Choose it below."));
      setWanted({ category: seen.category, subCategory: seen.subCategory.toLowerCase(), primaryColor: seen.primaryColor.toLowerCase(), warmthScore: seen.warmthScore, formality: seen.formality, printText: seen.printText, secondaryColors: draft.tags?.secondaryColors ?? [] }); // without an AI helper they are only a guess
    } catch (error) {
      fail(error);
    } finally {
      if (draft) api.discardDraft(draft.id).catch(() => undefined);
      setReading(false);
    }
  }
  const camera = useCamera({ onPhoto: (photo) => void read(photo) });

  return (
    <Sheet title={t("Should you buy it?")} onClose={onClose}>
      <p className="text-muted">{t("Take a photo in the store or choose what it is, and see how it works with your clothes.")}</p>
      <Button className="mt-4 w-full" busy={reading} icon={<Camera className="size-4" aria-hidden />} onClick={camera.open}>{reading ? t("Looking at your photo") : t("Use a photo")}</Button>
      {camera.screens}
      <fieldset className="mt-6">
        <legend className="mb-2 text-sm font-medium">{t("What is it?")}</legend>
        <div className={EDGE}>
          {GROUPS.filter((one) => one !== "pajamas").map((one) => (
            <Pill
              key={one}
              selected={one === group}
              onClick={() => {
                if (one === group) return;
                setAsDress(one === "dress");
                setWanted({ ...NOTHING, category: categoryOf(one), primaryColor: wanted.primaryColor });
              }}
            >
              {GROUP_LABELS[one]}
            </Pill>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {[...(known || !wanted.subCategory ? [] : [{ name: wanted.subCategory, warmth: wanted.warmthScore, formality: wanted.formality }]), ...kinds].map((kind) => {
            const on = kind.name === wanted.subCategory;
            return (
              <button key={kind.name} type="button" aria-pressed={on} onClick={() => setWanted({ ...wanted, subCategory: kind.name, warmthScore: kind.warmth, formality: kind.formality, printText: "", secondaryColors: [] })} className={`min-h-11 rounded-full border px-3.5 text-sm font-medium transition active:scale-95 ${on ? "border-accent bg-accent-soft text-accent" : "border-line text-muted hover:text-ink"}`}>
                {sentenceCase(garment(kind.name))}
              </button>
            );
          })}
        </div>
      </fieldset>
      <div className="mt-5">
        <p className="mb-2 text-sm font-medium">{t("What color?")}</p>
        <Swatches label={t("Color")} value={wanted.primaryColor} onChange={(primaryColor) => setWanted({ ...wanted, primaryColor, secondaryColors: [] })} />
      </div>
      <div ref={answer} role="status" className="mt-5 min-h-24 scroll-mb-6">
        {opinion ? <Answer opinion={opinion} /> : <p className="text-muted">{ready ? "" : wanted.subCategory ? t("Choose its color to see the answer.") : wanted.primaryColor ? t("Choose what it is to see the answer.") : t("Choose what it is and its color to see the answer.")}</p>}
      </div>
    </Sheet>
  );
}

function Answer({ opinion: { verdict, title, text, alike, goesWith } }: { opinion: BuyOpinion }) {
  const { icon: Icon, look } = VERDICTS[verdict];
  return (
    <div className="appear rounded-3xl bg-panel p-4">
      <div className="flex items-start gap-3.5">
        <span className={`flex size-11 shrink-0 items-center justify-center rounded-full ${look}`}><Icon className="size-5" aria-hidden /></span>
        <div className="min-w-0">
          <h3 className="text-xl leading-tight font-medium">{title}</h3>
          <p className="mt-1 text-sm text-muted">{text}</p>
        </div>
      </div>
      {alike.length > 0 && <Thumbs title={t("You already own")} items={alike} />}
      {goesWith.length > 0 && <Thumbs title={t("Goes well with")} items={goesWith} />}
    </div>
  );
}

function Thumbs({ title, items }: { title: string; items: Item[] }) {
  return (
    <div className="mt-4">
      <p className="mb-2 text-sm font-medium">{title}</p>
      <ul className="grid grid-cols-6 gap-1.5">
        {items.map((item) => <li key={item.id} aria-label={fullName(item)} className="stage aspect-square rounded-xl p-1" style={cloth(item.primaryColor)}><Garment item={item} /></li>)}
      </ul>
    </div>
  );
}

/** Opens it from any screen. */
export function useBuyCheck() {
  const [open, setOpen] = useState(false);
  const set = (next: boolean) => startTransition(() => setOpen(next));
  return { open: () => set(true), sheet: open && <BuyCheck onClose={() => set(false)} /> };
}
