"use client";

import { ChevronDown, ChevronLeft, ChevronRight, Dices, Lock, LockOpen, Plus, X } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { addTransitionType, startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cloth, fullName } from "@/components/garment";
import { useItems } from "@/components/item-provider";
import { SlidingRail, type RailHandle } from "@/components/sliding-rail";
import { useToast } from "@/components/toast";
import { Button, buttonClass, inputClass, Loading, Notice } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { onDay, sentenceCase } from "@/lib/format";
import { t } from "@/lib/i18n";
import { isOnePiece, stillNeeded } from "@/lib/looks";
import { isHat, railOrder } from "@/lib/rails";
import { findLook, keep, put, putLook, reload, useStore } from "@/lib/store";
import type { Item, LookReview, Outfit } from "@/lib/types";

type Place = "hat" | "outerwear" | "top" | "bottom" | "shoes" | "accessory";

interface Row {
  place: Place;
  label: string;
  /** Can be added and taken away. */
  extra?: boolean;
  /** What wearing nothing from this rail is called. It's the first place on the rail. */
  none?: string;
  kind: "row" | "low";
  fit: number;
  /** On a phone the rails share the height there is. */
  height: string;
}

/** Top to bottom, the way they're worn. */
const ROWS: Row[] = [
  { place: "hat", get label() { return t("hat"); }, get none() { return t("No hat"); }, kind: "low", fit: 1, height: "flex-[7.5] md:h-28" },
  { place: "outerwear", get label() { return t("layer"); }, extra: true, kind: "row", fit: 1.1, height: "flex-[14] md:h-52" },
  { place: "top", get label() { return t("top"); }, kind: "row", fit: 1.12, height: "flex-[16] md:h-60" },
  { place: "bottom", get label() { return t("bottom"); }, kind: "row", fit: 0.99, height: "flex-[16] md:h-60" },
  { place: "shoes", get label() { return t("shoes"); }, get none() { return t("No shoes"); }, kind: "low", fit: 1, height: "flex-[8] md:h-32" },
  { place: "accessory", get label() { return t("accessory"); }, extra: true, kind: "low", fit: 1, height: "flex-[8] md:h-28" },
];

const placeOf = (item: Item): Place | null => (item.category === "pajamas" ? null : isHat(item) ? "hat" : item.category);

const VERDICTS: Record<LookReview["verdict"], string> = {
  get great() { return t("These go great together"); }, get good() { return t("This works"); }, get mixed() { return t("This is an unusual mix"); }, get unfinished() { return t("Not finished yet"); },
};

type Choice = Partial<Record<Place, number>>;

const toChoice = (items: Item[]): Choice => {
  const choice: Choice = {};
  for (const item of items) {
    const place = placeOf(item);
    if (place) choice[place] ??= item.id;
  }
  return choice;
};

export function Mixer() {
  const { data: items, error } = useStore("items");
  const search = useSearchParams();
  const lookId = Number(search.get("look")) || null;
  const itemId = Number(search.get("item")) || null;
  const asked = search.get("day") ?? "";
  const day = /^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : null;
  const [look, setLook] = useState<Outfit | null | undefined>(() => (lookId ? undefined : null));

  // A look that is being changed is usually on another screen already.
  useEffect(() => {
    if (!lookId) return;
    const known = findLook(lookId);
    if (known) {
      setLook(known);
      return;
    }
    let active = true;
    api.outfit(lookId).then((found) => active && setLook(found)).catch(() => active && setLook(null));
    return () => {
      active = false;
    };
  }, [lookId]);

  if (!items || look === undefined) return <><Title look={null} /><Loading error={error} /></>;
  if (stillNeeded(items).length > 0) {
    return (
      <>
        <Title look={null} />
        <div className="stage rounded-[1.75rem] px-6 py-16 text-center short:py-10 text-[#260d13]" style={cloth("pink")}>
          <h2 className="text-3xl font-medium">{t("Add some clothes first")}</h2>
          <p className="mx-auto mt-2 mb-6 max-w-sm">{t("You need at least a top and a bottom, or a dress. Then you can swipe through your clothes and make your own outfits.")}</p>
          <Link href="/scan" transitionTypes={["forward"]} className={buttonClass("primary")}>{t("Add clothes")}</Link>
        </div>
      </>
    );
  }
  return <Board key={look?.id ?? `item-${itemId}`} items={items} look={look} start={items.find((item) => item.id === itemId) ?? null} day={day} />;
}

function Title({ look }: { look: Outfit | null }) {
  const router = useRouter();
  return (
    // On one line on a phone, which needs the room for the clothes.
    <div className="mb-3 -mt-2 flex items-center gap-1 md:mb-6 md:block">
      <button type="button" onClick={() => startTransition(() => { addTransitionType("back"); if (window.history.length > 1) router.back(); else router.push("/"); })} className="-ml-3 inline-flex size-11 items-center justify-center gap-2 rounded-full font-semibold text-accent hover:text-ink md:mb-1 md:-ml-2 md:w-auto md:gap-1 md:px-0 md:pr-3">
        <ChevronLeft className="size-6 md:size-5" aria-hidden /> <span className="max-md:sr-only">{t("Back")}</span>
      </button>
      <h1 className="text-[2rem] leading-[1.05] font-medium md:text-6xl">{look ? t("Edit outfit") : t("Mix and match")}</h1>
    </div>
  );
}

interface BoardProps {
  items: Item[];
  /** The look that is being changed, or null for a new one. */
  look: Outfit | null;
  /** The piece to begin with. */
  start: Item | null;
  /** The day the new look is for. */
  day: string | null;
}

function Board({ items, look, start, day }: BoardProps) {
  const { notify, fail } = useToast();
  const router = useRouter();
  const [choice, setChoice] = useState<Choice>(() => toChoice(look?.items ?? (start ? [start] : [])));
  const [locked, setLocked] = useState<Set<Place>>(() => new Set(start ? [placeOf(start) ?? "top"] : []));
  const [name, setName] = useState("");
  const [review, setReview] = useState<LookReview | null>(null);
  const [busy, setBusy] = useState<"shuffle" | "save" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const begun = useRef(false);
  const advice = useRef<HTMLDivElement>(null);

  const shelf = useMemo(() => {
    const kept = new Set([...(look?.itemIds ?? []), start?.id]);
    const free = items.filter((item) => (!item.inWash && !item.leftOut && !item.leaving) || kept.has(item.id));
    return Object.fromEntries(ROWS.map(({ place }) => [place, railOrder(free.filter((item) => placeOf(item) === place))])) as Record<Place, Item[]>;
  }, [items, look, start]);
  const washing = items.filter((item) => item.inWash).length;
  const misfits = items.filter((item) => item.leftOut && !item.inWash).length;

  const chosen = (place: Place) => shelf[place].find((item) => item.id === choice[place]);
  const top = chosen("top");
  const covered = top !== undefined && isOnePiece(top); // a dress leaves no room for trousers
  const worn = ROWS.flatMap(({ place }) => (place === "bottom" && covered ? [] : (chosen(place) ?? [])));
  const ids = worn.map((item) => item.id).join(",");

  const shuffle = useCallback(async (lockedIds: number[], currentIds: number[]) => {
    setBusy("shuffle");
    setProblem(null);
    try {
      const next = await api.suggestOutfit(lockedIds, currentIds);
      setChoice(toChoice(next.flatMap((id) => items.find((item) => item.id === id) ?? [])));
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setBusy(null);
    }
  }, [items]);

  // Starts with something that works, rather than with whatever was added first.
  useEffect(() => {
    if (begun.current || look) return;
    begun.current = true;
    void shuffle(start ? [start.id] : [], []);
  }, [look, start, shuffle]);

  // A second opinion on what is in front of you, once you've stopped swiping.
  useEffect(() => {
    if (!ids) return setReview(null);
    let active = true;
    const timer = setTimeout(() => void api.reviewOutfit(ids.split(",").map(Number)).then((next) => active && setReview(next)).catch(() => undefined), 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [ids]);

  function toggleLock(place: Place) {
    const next = new Set(locked);
    if (!next.delete(place)) next.add(place);
    setLocked(next);
  }

  async function save() {
    setBusy("save");
    const itemIds = worn.map((item) => item.id);
    try {
      if (look) {
        const changed = await api.updateOutfit(look.id, { itemIds, ...(name.trim() ? { name: name.trim() } : {}) });
        putLook(changed);
        void reload("plan");
        void reload("trips");
        notify(t("Outfit updated"));
        startTransition(() => {
          addTransitionType("back");
          router.back();
        });
      } else {
        const made = await api.createOutfit(itemIds, name.trim());
        put("favorites", (list) => [made, ...list]);
        void reload("favorites");
        if (day) {
          await api.planLook(day, made.id);
          await reload("plan");
        } else {
          keep("closet.view", "looks");
        }
        notify(day ? t("Planned for {day}", { day: onDay(day) }) : t("Outfit saved"));
        startTransition(() => {
          addTransitionType("forward");
          router.push(day ? "/plan" : "/closet");
        });
      }
    } catch (error) {
      fail(error);
      setBusy(null);
    }
  }

  const missing = ROWS.filter(({ place, extra }) => extra && shelf[place].length > 0 && !chosen(place));

  return (
    <>
      <Title look={look} />
      <div className="lg:grid lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:grid-rows-[auto_1fr] lg:items-start lg:gap-x-10 lg:gap-y-6">
        <div className="lg:row-span-2">
          <div className="stage relative -mx-5 overflow-hidden py-2 transition-colors duration-700 max-md:flex max-md:h-[max(100svh-env(safe-area-inset-top)-var(--bar-top)-11.75rem,18rem)] max-md:flex-col sm:mx-0 sm:rounded-[1.75rem] md:py-4" style={cloth(top?.primaryColor ?? "")}>
            {ROWS.map((row) => {
              const { place, extra } = row;
              const current = chosen(place);
              if (shelf[place].length === 0 || (extra && !current)) return null;
              if (place === "bottom" && covered) return null;
              return (
                <Rail
                  key={place}
                  row={row}
                  items={shelf[place]}
                  current={current ?? null}
                  locked={locked.has(place)}
                  onLock={() => toggleLock(place)}
                  onChange={(id) => setChoice((now) => ({ ...now, [place]: id }))}
                  onRemove={extra ? () => {
                    setChoice((now) => ({ ...now, [place]: undefined }));
                    setLocked((now) => new Set([...now].filter((p) => p !== place)));
                  } : undefined}
                />
              );
            })}
            {missing.length > 0 && (
              <div className="flex flex-wrap justify-center gap-2 px-3 py-1 md:pt-3">
                {missing.map(({ place, label }) => (
                  <button key={place} type="button" onClick={() => setChoice((now) => ({ ...now, [place]: shelf[place][0]?.id }))} className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-white/70 px-4 text-sm font-semibold text-[#5c1226] transition hover:bg-white active:scale-95">
                    <Plus className="size-4" aria-hidden /> {sentenceCase(label)}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
        <div ref={advice} className="mt-4 lg:mt-0">
          <div aria-live="polite" className="min-h-20 lg:min-h-28">
            {problem ? <Notice tone="bad">{problem}</Notice> : review && (
              <>
                <h2 key={review.verdict} className="appear hidden text-3xl font-medium lg:block">{VERDICTS[review.verdict]}</h2>
                <div className="mt-2 space-y-1.5 leading-relaxed text-muted">
                  {review.lines.map((line) => <p key={line}>{line}</p>)}
                </div>
              </>
            )}
          </div>
          <label className="mt-4 block">
            <span className="sr-only">{t("Outfit name")}</span>
            <input value={name} maxLength={120} placeholder={t("Name it, or keep {name}", { name: look?.name ?? review?.name ?? t("My outfit") })} onChange={(e) => setName(e.target.value)} className={inputClass} />
          </label>
          {washing > 0 && <p className="mt-3 text-sm text-muted">{washing === 1 ? t("1 item is in the wash, so it isn't shown.") : t("{washing} items are in the wash, so they aren't shown.", { washing })}</p>}
          {misfits > 0 && <p className="mt-3 text-sm text-muted">{misfits === 1 ? t("1 item doesn't fit right now, so it isn't shown.") : t("{misfits} items don't fit right now, so they aren't shown.", { misfits })}</p>}
        </div>
        <div className="sticky bottom-(--bar-top) z-10 -mx-5 flex flex-wrap gap-x-2 bg-canvas px-5 pb-5 max-md:-mb-5 sm:mx-0 sm:px-0 md:mt-4 md:pb-4 lg:static lg:m-0 lg:p-0">
          {/* Why it works, and the name, are further down. */}
          <button type="button" tabIndex={-1} aria-hidden onClick={() => advice.current?.scrollIntoView({ behavior: "smooth", block: "center" })} className="flex min-h-11 w-full items-center justify-center gap-1.5 font-semibold lg:hidden">
            {review && <><span key={review.verdict} className="appear">{VERDICTS[review.verdict]}</span><ChevronDown className="size-4 text-muted" /></>}
          </button>
          <Button className="flex-1" busy={busy === "shuffle"} disabled={busy !== null} icon={<Dices className="size-5" aria-hidden />} onClick={() => void shuffle(worn.filter((item) => locked.has(placeOf(item) ?? "top")).map((item) => item.id), worn.map((item) => item.id))}>{t("Shuffle")}</Button>
          <Button variant="primary" className="flex-1" busy={busy === "save"} disabled={busy !== null || worn.length < 1 || review?.verdict === "unfinished"} onClick={() => void save()}>{look ? t("Save changes") : t("Save outfit")}</Button>
        </div>
      </div>
    </>
  );
}

interface RailProps {
  row: Row;
  items: Item[];
  current: Item | null;
  locked: boolean;
  onLock: () => void;
  onChange: (id: number | undefined) => void;
  onRemove?: () => void;
}

const TOOL = "flex size-11 items-center justify-center rounded-full text-[#5c1226] transition active:scale-90";

/** A rail of clothes that is swiped sideways. The one in the middle is worn. */
function Rail({ row: { label, none, kind, fit, height }, items, current, locked, onLock, onChange, onRemove }: RailProps) {
  const { open } = useItems();
  const rail = useRef<RailHandle>(null);
  const places = useMemo(() => (none ? [null, ...items] : items), [none, items]);
  const index = Math.max(0, places.findIndex((item) => item?.id === current?.id));

  return (
    <div role="group" aria-label={label} className={`relative min-h-0 md:flex-none ${height}`}>
      {kind === "row" ? <span aria-hidden className="rod absolute inset-x-0 top-[3px] h-1.5" /> : <span aria-hidden className="shelf absolute inset-x-0 bottom-0 h-2.5" />}
      <SlidingRail
        ref={rail}
        label={sentenceCase(label)}
        kind={kind}
        fit={fit}
        items={places}
        none={none}
        index={index}
        locked={locked}
        onStop={(at) => onChange(places[at]?.id)}
        onOpen={(item) => open(item, `mix-${item.id}`)}
        className="h-full"
      />
      <div className="absolute top-1/2 left-2 z-20 flex -translate-y-1/2 flex-col gap-1">
        <button type="button" aria-label={locked ? t("Let the {label} change", { label }) : t("Keep this {label}", { label })} title={locked ? t("Stays when you shuffle") : t("Keep this when you shuffle")} aria-pressed={locked} onClick={onLock} className={`${TOOL} ${locked ? "bg-[#5c1226] text-white" : "bg-white/70 hover:bg-white"}`}>
          {locked ? <Lock className="size-4.5" aria-hidden /> : <LockOpen className="size-4.5" aria-hidden />}
        </button>
      </div>
      <div className="absolute top-1/2 right-2 z-20 flex -translate-y-1/2 items-center gap-1">
        {!locked && places.length > 1 && (
          <span className="hidden gap-1 pointer-fine:flex">
            <button type="button" aria-label={t("Previous {label}", { label })} disabled={index === 0} onClick={() => rail.current?.go(index - 1)} className={`${TOOL} bg-white/70 hover:bg-white disabled:opacity-30`}><ChevronLeft className="size-5" aria-hidden /></button>
            <button type="button" aria-label={t("Next {label}", { label })} disabled={index === places.length - 1} onClick={() => rail.current?.go(index + 1)} className={`${TOOL} bg-white/70 hover:bg-white disabled:opacity-30`}><ChevronRight className="size-5" aria-hidden /></button>
          </span>
        )}
        {onRemove && <button type="button" aria-label={t("Leave out the {label}", { label })} onClick={onRemove} className={`${TOOL} bg-white/70 hover:bg-white`}><X className="size-4.5" aria-hidden /></button>}
      </div>
      <span className="sr-only" role="status">{current ? fullName(current) : (none ?? "")}</span>
    </div>
  );
}
