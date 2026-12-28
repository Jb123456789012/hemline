"use client";

import { ArrowLeft, ChevronDown, ChevronLeft, ChevronRight, Dices, Lock, LockOpen, Plus, X } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { addTransitionType, startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { cloth, fullName, Garment } from "@/components/garment";
import { useToast } from "@/components/toast";
import { Button, buttonClass, inputClass, Loading, Notice } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { onDay, sentenceCase } from "@/lib/format";
import { isOnePiece, stillNeeded } from "@/lib/looks";
import { findLook, keep, put, putLook, reload, useStore } from "@/lib/store";
import type { Category, Item, LookReview, Outfit } from "@/lib/types";

/** Top to bottom, the way they're worn. The optional ones can be left out. On a phone they share the height there is. */
const ROWS: { category: Category; label: string; optional: boolean; height: string }[] = [
  { category: "outerwear", label: "layer", optional: true, height: "flex-[13] md:h-40" },
  { category: "top", label: "top", optional: false, height: "flex-[15] md:h-52" },
  { category: "bottom", label: "bottom", optional: false, height: "flex-[16] md:h-52" },
  { category: "shoes", label: "shoes", optional: true, height: "flex-[9.5] md:h-32" },
  { category: "accessory", label: "accessory", optional: true, height: "flex-[8.5] md:h-28" },
];

const VERDICTS: Record<LookReview["verdict"], string> = {
  great: "These go great together", good: "This works", mixed: "This is an unusual mix", unfinished: "Not finished yet",
};

type Choice = Partial<Record<Category, number>>;

const toChoice = (items: Item[]): Choice => {
  const choice: Choice = {};
  for (const item of items) choice[item.category] ??= item.id;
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
          <h2 className="text-3xl font-medium">Add some clothes first</h2>
          <p className="mx-auto mt-2 mb-6 max-w-sm">You need at least a top and a bottom, or a dress. Then you can swipe through your clothes and make your own outfits.</p>
          <Link href="/scan" transitionTypes={["forward"]} className={buttonClass("primary")}>Add clothes</Link>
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
      <button type="button" onClick={() => startTransition(() => { addTransitionType("back"); if (window.history.length > 1) router.back(); else router.push("/"); })} className="-ml-3 inline-flex size-11 items-center justify-center gap-2 rounded-full font-semibold text-accent hover:text-ink md:mb-1 md:-ml-2 md:w-auto md:px-2 md:text-muted">
        <ArrowLeft className="size-5 md:size-4" aria-hidden /> <span className="max-md:sr-only">Back</span>
      </button>
      <h1 className="text-[2rem] leading-[1.05] font-medium md:text-6xl">{look ? "Edit outfit" : "Mix and match"}</h1>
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
  const [locked, setLocked] = useState<Set<Category>>(() => new Set(start ? [start.category] : []));
  const [name, setName] = useState("");
  const [review, setReview] = useState<LookReview | null>(null);
  const [busy, setBusy] = useState<"shuffle" | "save" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const begun = useRef(false);
  const advice = useRef<HTMLDivElement>(null);

  const shelf = useMemo(() => {
    const kept = new Set([...(look?.itemIds ?? []), start?.id]);
    const free = items.filter((item) => (!item.inWash && !item.leftOut && !item.leaving) || kept.has(item.id));
    return Object.fromEntries(ROWS.map(({ category }) => [category, free.filter((item) => item.category === category)])) as Record<Category, Item[]>;
  }, [items, look, start]);
  const washing = items.filter((item) => item.inWash).length;
  const misfits = items.filter((item) => item.leftOut && !item.inWash).length;

  const chosen = (category: Category) => shelf[category].find((item) => item.id === choice[category]);
  const top = chosen("top");
  const covered = top !== undefined && isOnePiece(top); // a dress leaves no room for trousers
  const worn = ROWS.flatMap(({ category }) => (category === "bottom" && covered ? [] : (chosen(category) ?? [])));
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

  function toggleLock(category: Category) {
    const next = new Set(locked);
    if (!next.delete(category)) next.add(category);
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
        notify("Outfit updated");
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
        notify(day ? `Planned for ${onDay(day)}` : "Outfit saved");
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

  const missing = ROWS.filter(({ category, optional }) => optional && shelf[category].length > 0 && !chosen(category));

  return (
    <>
      <Title look={look} />
      <div className="lg:grid lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:grid-rows-[auto_1fr] lg:items-start lg:gap-x-10 lg:gap-y-6">
        <div className="lg:row-span-2">
          <div className="stage relative -mx-5 overflow-hidden py-2 transition-colors duration-700 max-md:flex max-md:h-[max(100svh-env(safe-area-inset-top)-var(--bar-top)-11.75rem,18rem)] max-md:flex-col sm:mx-0 sm:rounded-[1.75rem] md:py-4" style={cloth(top?.primaryColor ?? "")}>
            {ROWS.map(({ category, label, optional, height }) => {
              const options = shelf[category];
              const current = chosen(category);
              if (options.length === 0 || (optional && !current)) return null;
              if (category === "bottom" && covered) return null;
              return (
                <Rail
                  key={category}
                  label={label}
                  height={height}
                  items={options}
                  value={current?.id ?? null}
                  locked={locked.has(category)}
                  onLock={() => toggleLock(category)}
                  onChange={(id) => setChoice((now) => ({ ...now, [category]: id }))}
                  onRemove={optional ? () => {
                    setChoice((now) => ({ ...now, [category]: undefined }));
                    setLocked((now) => new Set([...now].filter((c) => c !== category)));
                  } : undefined}
                />
              );
            })}
            {missing.length > 0 && (
              <div className="flex flex-wrap justify-center gap-2 px-3 py-1 md:pt-3">
                {missing.map(({ category, label }) => (
                  <button key={category} type="button" onClick={() => setChoice((now) => ({ ...now, [category]: shelf[category][0]?.id }))} className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-white/70 px-4 text-sm font-semibold text-[#5c1226] transition hover:bg-white active:scale-95">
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
            <span className="sr-only">Outfit name</span>
            <input value={name} maxLength={120} placeholder={`Name it, or keep ${look?.name ?? review?.name ?? "My outfit"}`} onChange={(e) => setName(e.target.value)} className={inputClass} />
          </label>
          {washing > 0 && <p className="mt-3 text-sm text-muted">{washing === 1 ? "1 item is in the wash, so it isn't shown." : `${washing} items are in the wash, so they aren't shown.`}</p>}
          {misfits > 0 && <p className="mt-3 text-sm text-muted">{misfits === 1 ? "1 item doesn't fit right now, so it isn't shown." : `${misfits} items don't fit right now, so they aren't shown.`}</p>}
        </div>
        <div className="sticky bottom-(--bar-top) z-10 -mx-5 flex flex-wrap gap-x-2 bg-canvas px-5 pb-5 max-md:-mb-5 sm:mx-0 sm:px-0 md:mt-4 md:pb-4 lg:static lg:m-0 lg:p-0">
          {/* Why it works, and the name, are further down. */}
          <button type="button" tabIndex={-1} aria-hidden onClick={() => advice.current?.scrollIntoView({ behavior: "smooth", block: "center" })} className="flex min-h-11 w-full items-center justify-center gap-1.5 font-semibold lg:hidden">
            {review && <><span key={review.verdict} className="appear">{VERDICTS[review.verdict]}</span><ChevronDown className="size-4 text-muted" /></>}
          </button>
          <Button className="flex-1" busy={busy === "shuffle"} disabled={busy !== null} icon={<Dices className="size-5" aria-hidden />} onClick={() => void shuffle(worn.filter((item) => locked.has(item.category)).map((item) => item.id), worn.map((item) => item.id))}>Shuffle</Button>
          <Button variant="primary" className="flex-1" busy={busy === "save"} disabled={busy !== null || worn.length < 1 || review?.verdict === "unfinished"} onClick={() => void save()}>{look ? "Save changes" : "Save outfit"}</Button>
        </div>
      </div>
    </>
  );
}

interface RailProps {
  label: string;
  height: string;
  items: Item[];
  value: number | null;
  locked: boolean;
  onLock: () => void;
  onChange: (id: number) => void;
  onRemove?: () => void;
}

const TOOL = "flex size-11 items-center justify-center rounded-full text-[#5c1226] transition active:scale-90";

/** A rail of clothes that is swiped sideways. The one in the middle is worn. */
function Rail({ label, height, items, value, locked, onLock, onChange, onRemove }: RailProps) {
  const rail = useRef<HTMLUListElement>(null);
  const settled = useRef<ReturnType<typeof setTimeout>>(undefined);
  const placed = useRef(false);
  const index = Math.max(0, items.findIndex((item) => item.id === value));
  const current = items[index];

  const step = (element: HTMLUListElement) => element.children[0]?.getBoundingClientRect().width ?? 1;

  // Shuffling spins the rail to its new piece.
  useLayoutEffect(() => {
    const element = rail.current;
    if (!element) return;
    const left = index * step(element);
    if (Math.abs(element.scrollLeft - left) > 2) element.scrollTo({ left, behavior: placed.current ? "smooth" : "instant" });
    placed.current = true;
  }, [index, items.length]);

  useEffect(() => {
    const element = rail.current;
    if (!element) return;
    const watch = new ResizeObserver(() => element.scrollTo({ left: index * step(element), behavior: "instant" }));
    watch.observe(element);
    return () => watch.disconnect();
  }, [index]);

  useEffect(() => () => clearTimeout(settled.current), []);

  function follow() {
    clearTimeout(settled.current);
    settled.current = setTimeout(() => {
      const element = rail.current;
      if (!element) return;
      const item = items[Math.round(element.scrollLeft / step(element))];
      if (item && item.id !== value) onChange(item.id);
    }, 110);
  }

  const go = (by: number) => {
    const item = items[index + by];
    if (item) onChange(item.id);
  };

  return (
    <div role="group" aria-label={label} className={`relative min-h-0 md:flex-none ${height}`}>
      <ul
        ref={rail}
        onScroll={follow}
        className={`flex h-full snap-x snap-mandatory overflow-y-hidden px-[25%] [scrollbar-width:none] ${locked ? "overflow-x-hidden" : "overflow-x-auto"}`}
      >
        {items.map((item, n) => (
          <li key={item.id} className="h-full w-full shrink-0 snap-center px-2 pt-1 pb-2.5 [&_.garment]:drop-shadow-none [&_.garment]:[filter:drop-shadow(0_3px_4px_rgb(38_13_19/0.2))]">
            <button
              type="button"
              aria-label={fullName(item)}
              aria-current={n === index || undefined}
              tabIndex={n === index ? 0 : -1}
              onClick={() => !locked && onChange(item.id)}
              className={`size-full transition duration-300 ${n === index ? "" : locked ? "scale-80 opacity-0" : "scale-80 opacity-35"}`}
            >
              <Garment tight item={item} />
            </button>
          </li>
        ))}
      </ul>
      <div className="absolute top-1/2 left-2 flex -translate-y-1/2 flex-col gap-1">
        <button type="button" aria-label={locked ? `Let the ${label} change` : `Keep this ${label}`} title={locked ? "Stays when you shuffle" : "Keep this when you shuffle"} aria-pressed={locked} onClick={onLock} className={`${TOOL} ${locked ? "bg-[#5c1226] text-white" : "bg-white/70 hover:bg-white"}`}>
          {locked ? <Lock className="size-4.5" aria-hidden /> : <LockOpen className="size-4.5" aria-hidden />}
        </button>
      </div>
      <div className="absolute top-1/2 right-2 flex -translate-y-1/2 items-center gap-1">
        {!locked && items.length > 1 && (
          <span className="hidden gap-1 pointer-fine:flex">
            <button type="button" aria-label={`Previous ${label}`} disabled={index === 0} onClick={() => go(-1)} className={`${TOOL} hover:bg-white/70 disabled:opacity-30`}><ChevronLeft className="size-5" aria-hidden /></button>
            <button type="button" aria-label={`Next ${label}`} disabled={index === items.length - 1} onClick={() => go(1)} className={`${TOOL} hover:bg-white/70 disabled:opacity-30`}><ChevronRight className="size-5" aria-hidden /></button>
          </span>
        )}
        {onRemove && <button type="button" aria-label={`Leave out the ${label}`} onClick={onRemove} className={`${TOOL} bg-white/70 hover:bg-white`}><X className="size-4.5" aria-hidden /></button>}
      </div>
      <span className="sr-only" role="status">{current ? fullName(current) : ""}</span>
    </div>
  );
}
