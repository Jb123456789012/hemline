"use client";

import { Check, Ellipsis, Heart, Shuffle, UserRound } from "lucide-react";
import { startTransition, useState, ViewTransition, type CSSProperties } from "react";
import { api } from "@/lib/api";
import { isToday, listed, onDay } from "@/lib/format";
import { t } from "@/lib/i18n";
import { pieces } from "@/lib/looks";
import { putLook, reload } from "@/lib/store";
import type { Item, Outfit } from "@/lib/types";
import { cloth, Garment, itemName, lookColor } from "./garment";
import { useItems } from "./item-provider";
import { LookMenu } from "./look-menu";
import { Picture } from "./picture";
import { CARRY, CARRY_PHOTO } from "./screen";
import { useToast } from "./toast";
import { useTryOn } from "./try-on-provider";
import { Button, Segmented } from "./ui";

/** Where a look sits in the plan. */
export interface Planned {
  id: number;
  day: string;
}

const CORNER = "flex size-11 items-center justify-center rounded-full bg-white/85 text-[#5c1226] transition hover:bg-white active:scale-85";

interface OutfitCardProps {
  outfit: Outfit;
  wait?: number;
  planned?: Planned;
  /** For a day that is still to come: chooses something else instead. */
  onSwap?: () => Promise<void>;
}

export function OutfitCard({ outfit, wait = 0, planned, onSwap }: OutfitCardProps) {
  const { notify, fail } = useToast();
  const tryOn = useTryOn(outfit);
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState(false);
  const [side, setSide] = useState<"you" | "clothes">("you");
  const worn = outfit.items.length > 0 && outfit.items.every((item) => isToday(item.lastWornAt));
  const onYou = side === "you" && tryOn.image !== null;

  async function toggleFavorite() {
    const next = { ...outfit, isFavorite: !outfit.isFavorite };
    putLook(next); // the heart answers at once
    try {
      await api.updateOutfit(outfit.id, { isFavorite: next.isFavorite });
    } catch (error) {
      putLook(outfit);
      fail(error);
    }
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  }

  const setWorn = (next: boolean): Promise<void> =>
    run(async () => {
      putLook(await (next ? api.wearOutfit(outfit.id) : api.unwearOutfit(outfit.id)));
      void reload("lately");
      if (next) notify(t("Marked as worn today"), { label: t("Undo"), run: () => void setWorn(false) });
      else notify(t("No longer marked as worn today"));
    });

  return (
    <article className="rise flex flex-col" style={{ "--wait": `${wait}ms` } as CSSProperties}>
      <div className="stage relative h-[var(--look,clamp(20rem,100svh-var(--bar-top)-16rem,33rem))] overflow-hidden rounded-[1.75rem] lg:h-[var(--look,31rem)]" style={cloth(lookColor(outfit))}>
        {onYou && tryOn.image ? (
          !tryOn.isOpen && (
            <ViewTransition name={`tryon-${outfit.id}`} share={CARRY_PHOTO} default="none">
              <button type="button" aria-label={t("See {name} on you, larger", { name: outfit.name })} onClick={tryOn.open} className="appear absolute inset-0 overflow-hidden rounded-[1.75rem] focus-visible:-outline-offset-4">
                <Picture src={tryOn.image} alt="" className="size-full object-cover object-[50%_35%]" />
              </button>
            </ViewTransition>
          )
        ) : (
          <FlatLay outfit={outfit} raised={tryOn.image !== null || tryOn.running} />
        )}
        {planned && !onSwap && (
          <p className="absolute top-3 left-3 inline-flex min-h-9 items-center rounded-full bg-white/85 px-3.5 text-sm font-semibold text-[#5c1226]">{t("Planned for {day}", { day: onDay(planned.day) })}</p>
        )}
        <div className="absolute top-3 right-3 flex flex-row-reverse gap-2">
          <button
            type="button"
            aria-label={outfit.isFavorite ? t("Remove from saved outfits") : t("Save this outfit")}
            aria-pressed={outfit.isFavorite}
            onClick={() => void toggleFavorite()}
            className={CORNER}
          >
            <Heart key={String(outfit.isFavorite)} className={`appear size-5 ${outfit.isFavorite ? "fill-current" : ""}`} aria-hidden />
          </button>
          <button type="button" aria-label={t("More for {name}", { name: outfit.name })} aria-haspopup="dialog" onClick={() => startTransition(() => setMenu(true))} className={CORNER}>
            <Ellipsis className="size-5" aria-hidden />
          </button>
        </div>
        {tryOn.running ? (
          <button type="button" onClick={tryOn.open} className="absolute inset-x-4 bottom-4 rounded-2xl bg-white/90 px-4 py-3 text-left text-sm font-semibold text-[#260d13]">
            <span className="flex justify-between tabular-nums"><span>{t("Working on your try-on")}</span><span>{tryOn.percent}%</span></span>
            <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-[#5c1226]/15">
              <span className="block h-full rounded-full bg-[#5c1226] transition-[width] duration-700" style={{ width: `${Math.max(3, tryOn.percent)}%` }} />
            </span>
          </button>
        ) : tryOn.image && (
          <Segmented
            label={t("Show")}
            value={side}
            onChange={setSide}
            options={[{ value: "you", label: t("On you") }, { value: "clothes", label: t("Clothes") }]}
            className="absolute! bottom-4 left-1/2 -translate-x-1/2 shadow-lg"
          />
        )}
      </div>
      <div className="flex flex-1 flex-col px-1 pt-5">
        <h3 className="text-[1.75rem] leading-[1.1] font-medium">{outfit.name}</h3>
        <p className="mt-1.5 text-sm text-muted">
          {outfit.items.length > 0 ? listed(outfit.items.map(itemName)) : t("Every item in this outfit has been deleted.")}
        </p>
        <p className={`flex-1 leading-relaxed ${outfit.stylistReasoning ? "mt-3 mb-5" : "mb-4"}`}>{outfit.stylistReasoning}</p>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="primary"
            className="flex-1 px-3 whitespace-nowrap tabular-nums"
            disabled={!outfit.items.length}
            icon={<UserRound className="size-4" aria-hidden />}
            onClick={tryOn.open}
          >
            {tryOn.running ? t("See progress") : tryOn.image ? t("See try-on") : t("Try it on")}
          </Button>
          {onSwap ? (
            <Button className="flex-1 px-3 whitespace-nowrap" busy={busy} icon={<Shuffle className="size-4" aria-hidden />} onClick={() => void run(onSwap)}>
              {t("Swap it")}
            </Button>
          ) : (
            <Button
              className="flex-1 px-3 whitespace-nowrap"
              busy={busy}
              disabled={!outfit.items.length}
              aria-pressed={worn}
              title={worn ? t("Tap to undo") : undefined}
              icon={worn ? <Check className="size-4" aria-hidden /> : undefined}
              onClick={() => void setWorn(!worn)}
            >
              {worn ? t("Worn today") : t("Wear today")}
            </Button>
          )}
        </div>
      </div>
      {menu && <LookMenu outfit={outfit} planned={planned} onClose={() => startTransition(() => setMenu(false))} />}
    </article>
  );
}

/** The whole look laid out: what goes on top on the left, the rest on the right. */
export function FlatLay({ outfit, raised = false, still = false }: { outfit: Pick<Outfit, "id" | "items">; raised?: boolean; still?: boolean }) {
  const upper = pieces(outfit, "outerwear", "top");
  const lower = pieces(outfit, "bottom");
  const small = pieces(outfit, "shoes", "accessory");
  // A single top leaves room below it. With two, the small things go under the trousers.
  const beside = upper.length < 2 && lower.length > 0 ? small.filter((item) => item.category === "accessory") : [];
  const below = small.filter((item) => !beside.includes(item));
  const piece = (item: Item) => {
    const large = upper.includes(item);
    return (
      <li key={item.id} className="min-h-0 min-w-0 flex-1">
        {still ? <Garment tight item={item} className={large ? "scale-110" : ""} /> : <OpenPiece outfit={outfit} item={item} large={large} />}
      </li>
    );
  };
  const gap = still ? "gap-1" : "gap-2";
  const column = (large: Item[], extras: Item[], lead: boolean) =>
    large.length + extras.length > 0 && (
      <div className={`flex min-w-0 flex-col ${gap} ${lead ? "flex-[1.15]" : "flex-1"}`}>
        {large.length > 0 && <ul className={`flex min-h-0 flex-[2.4] flex-col ${gap}`}>{large.map(piece)}</ul>}
        {extras.length > 0 && <ul className={`flex min-h-0 flex-1 ${gap}`}>{extras.map(piece)}</ul>}
      </div>
    );
  return (
    <div className={`appear absolute inset-0 flex gap-1 ${still ? "p-3" : `px-4 pt-6 ${raised ? "pb-20" : "pb-6"}`}`}>
      {column(upper, beside, true)}
      {column(lower, below, false)}
    </div>
  );
}

/** A piece of a look that opens when it's tapped. */
function OpenPiece({ outfit, item, large }: { outfit: Pick<Outfit, "id">; item: Item; large: boolean }) {
  const { open, openFrom } = useItems();
  const from = `look-${outfit.id}-${item.id}`;
  return (
    <button type="button" aria-label={itemName(item)} onClick={() => open(item, from)} className="size-full rounded-2xl transition-transform duration-300 hover:scale-105 active:scale-95">
      {openFrom !== from && (
        <ViewTransition name={from} share={CARRY} default="none"><Garment tight item={item} className={large ? "scale-115" : ""} /></ViewTransition>
      )}
    </button>
  );
}
