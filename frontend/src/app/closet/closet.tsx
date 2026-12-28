"use client";

import { Dices, LayoutGrid, LoaderCircle, Plus, Ruler, ScanText, Search, Shirt, SlidersHorizontal, Sparkles, WashingMachine } from "lucide-react";
import Link from "next/link";
import { addTransitionType, startTransition, useCallback, useEffect, useMemo, useState, ViewTransition, type CSSProperties, type ReactNode } from "react";
import { cloth, Garment, itemName } from "@/components/garment";
import { useItems } from "@/components/item-provider";
import { OutfitCard } from "@/components/outfit-card";
import { CARRY, Settled } from "@/components/screen";
import { useToast } from "@/components/toast";
import { Button, buttonClass, inputClass, Loading, PageTitle, Pill, Segmented, Select } from "@/components/ui";
import { api } from "@/lib/api";
import { LEAVING } from "@/lib/condition";
import { lastWorn, titleCase } from "@/lib/format";
import { canFlatten, CATEGORY_LABELS, stillNeeded } from "@/lib/looks";
import { firstPictures, keepOnRail, ON_SCREEN, onRail, useAllReady } from "@/lib/pictures";
import { railOrder, railStart } from "@/lib/rails";
import { readPrints, stopReading, useReading } from "@/lib/reading";
import { find } from "@/lib/search";
import { put, useKept, useStore } from "@/lib/store";
import { CATEGORIES, SEASONS, WARMTH, type Category, type Item, type Outfit, type Season } from "@/lib/types";
import { middle, valueOf } from "@/lib/value";
import { Insights } from "./insights";
import { Pills } from "./pills";
import { Hook, Rail } from "./rail";
import { SlidingCloset } from "./sliding";

type View = "items" | "looks" | "insights";

const SORTS = {
  newest: "Newest first",
  rested: "Not worn lately",
  most: "Most worn",
  worth: "Highest value",
  name: "Name",
} as const;
type Sort = keyof typeof SORTS;

const ORDER: Record<Sort, (a: Item, b: Item) => number> = {
  newest: () => 0, // the server's order
  rested: (a, b) => (a.lastWornAt ?? "").localeCompare(b.lastWornAt ?? ""),
  most: (a, b) => b.wearCount - a.wearCount,
  worth: (a, b) => middle(valueOf(b)) - middle(valueOf(a)),
  name: (a, b) => (a.subCategory || a.category).localeCompare(b.subCategory || b.category),
};

/** How long the rail stays empty when pictures are slow, in milliseconds. Then those that are there come in, and the others follow. */
const PATIENCE = 2500;

/** Lets the pieces that stay glide to their new places. */
const rearrange = (change: () => void) =>
  startTransition(() => {
    addTransitionType("rearrange");
    change();
  });

export function Closet() {
  const [view, setView] = useKept<View>("closet.view", "items");
  // The clothes slide in on their rail when the closet is opened, and not again for every filter.
  const [arriving, setArriving] = useState(true);
  const settled = useCallback(() => setArriving(false), []);
  return (
    <div className="relative">
      <PageTitle title="Closet">
        <Segmented
          label="Show"
          value={view}
          onChange={setView}
          className="w-full sm:w-auto"
          options={[{ value: "items", label: "Clothes" }, { value: "looks", label: "Outfits" }, { value: "insights", label: "Insights" }]}
        />
      </PageTitle>
      <Settled key={view}>{view === "looks" ? <SavedLooks /> : view === "insights" ? <Insights onShow={() => setView("items")} /> : <Clothes arriving={arriving} onArrived={settled} />}</Settled>
    </div>
  );
}

function Clothes({ arriving, onArrived }: { arriving: boolean; onArrived: () => void }) {
  const { data: items, error } = useStore("items");
  const { flatten, open, openFrom } = useItems();
  const [category, setCategory] = useKept<Category | null>("closet.category", null);
  const [color, setColor] = useKept("closet.color", "");
  const [brand, setBrand] = useKept("closet.brand", "");
  const [season, setSeason] = useKept<Season | "">("closet.season", "");
  const [warmth, setWarmth] = useKept("closet.warmth", "");
  const [search, setSearch] = useKept("closet.search", "");
  const [sort, setSort] = useKept<Sort>("closet.sort", "newest");
  const [filtersOpen, setFiltersOpen] = useKept("closet.filters", false);
  const [washing, setWashing] = useKept("closet.washing", false);
  const [misfits, setMisfits] = useKept("closet.misfits", false);
  const [hangs, setHangs] = useState(onRail);
  const [starting, setStarting] = useState(false);
  const { notify, fail } = useToast();
  const { data: status } = useStore("status");
  const reading = useReading();

  const colors = useMemo(
    () => [...new Set((items ?? []).flatMap((i) => [i.primaryColor, ...i.secondaryColors]).filter(Boolean))].sort(),
    [items],
  );
  const brands = useMemo(() => [...new Set((items ?? []).map((i) => i.brand).filter(Boolean))].sort(), [items]);
  const matching = useMemo(
    () =>
      find(items ?? [], search).filter(
        (i) =>
          (hangs || !category || i.category === category) &&
          (!washing || i.inWash) &&
          (!color || i.primaryColor === color || i.secondaryColors.includes(color)) &&
          (!brand || i.brand === brand) &&
          (!season || i.season.includes(season)) &&
          (!warmth || i.warmthScore === Number(warmth)),
      ).sort(ORDER[sort]),
    [items, search, sort, category, color, brand, season, warmth, washing, hangs],
  );
  // What doesn't fit right now has a place of its own. The wash is for everything that is in it.
  const shown = useMemo(() => {
    const here = matching.filter((i) => (misfits ? i.leftOut : washing || !i.leftOut));
    return hangs ? railOrder(here) : here;
  }, [matching, misfits, washing, hangs]);
  const hidden = misfits ? 0 : matching.length - shown.length;

  // Nothing comes in before its picture is there, so no hanger is ever empty.
  const [place, setPlace] = useKept<number | null>("closet.place", null);
  const start = useMemo(() => {
    const wanted = category ? shown.findIndex((i) => i.category === category) : shown.findIndex((i) => i.id === place);
    return wanted >= 0 ? wanted : railStart(shown.length);
  }, [shown, category, place]);
  const ready = useAllReady(firstPictures(shown, hangs, start), PATIENCE);
  const hung = arriving && ready && shown.length > 0;
  useEffect(() => {
    if (!hung) return;
    const timer = setTimeout(onArrived, 2200);
    return () => clearTimeout(timer);
  }, [hung, onArrived]);

  if (!items) return <Loading error={error} />;
  if (items.length === 0) {
    return (
      <Empty title="Your closet is empty" text="Add photos of your clothes, or start with some basics.">
        <Link href="/scan" transitionTypes={["back"]} className={buttonClass("primary")}>
          <Plus className="size-4" aria-hidden /> Add clothes
        </Link>
      </Empty>
    );
  }

  const unflattened = items.filter((i) => (!i.hasFlat || i.flatIsDrawing) && !i.flattenFailed && canFlatten(i)).map((i) => i.id);
  const unread = items.filter((i) => !i.printRead && !i.isBasic).map((i) => i.id);
  const picked = [color, brand, season, warmth].filter(Boolean).length;
  const leftOut = items.filter((i) => i.leftOut).length;
  const inWash = items.filter((i) => i.inWash).length;
  const sought = picked > 0 || search.trim() !== "";
  const narrowed = washing || misfits || sought;
  const filtered = (!hangs && Boolean(category)) || narrowed;
  // On a phone this row sits next to the title, unless it has more to say than fits there.
  const beside = !filtersOpen && !narrowed && !flatten.running && unflattened.length === 0;
  const atWork = flatten.running && flatten.status && !flatten.status.message ? flatten.status.currentId : null;

  const note = (item: Item) =>
    item.leaving ? LEAVING[item.leaving].list : item.inWash ? "In the wash" : item.leftOut ? (item.fit === "no" ? "Doesn't fit right now" : "Might not fit well") : item.brand || (item.lastWornAt ? lastWorn(item.lastWornAt) : titleCase(item.primaryColor));

  async function flattenAll() {
    setStarting(true);
    await flatten.start(unflattened);
    setStarting(false);
  }

  async function readAll() {
    const result = await readPrints(unread);
    if (result?.error) fail(result.error);
    else if (result) notify(result.found > 0 ? `Found words or a graphic on ${result.found} ${result.found === 1 ? "item" : "items"}` : "No words or graphics found");
  }

  async function allClean() {
    try {
      put("items", await api.allClean());
      setWashing(false);
      notify(inWash === 1 ? "Marked as clean" : `${inWash} items marked as clean`);
    } catch (e) {
      fail(e);
    }
  }

  function clearFilters() {
    setCategory(null);
    setWashing(false);
    setMisfits(false);
    setColor("");
    setBrand("");
    setSeason("");
    setWarmth("");
    setSearch("");
  }

  const special = (
    <>
      {(inWash > 0 || washing) && <Pill selected={washing} onClick={() => rearrange(() => { setWashing(!washing); setMisfits(false); })}><WashingMachine className="size-4" aria-hidden />Wash {inWash}</Pill>}
      {(leftOut > 0 || misfits) && <Pill selected={misfits} onClick={() => rearrange(() => { setMisfits(!misfits); setWashing(false); })}><Ruler className="size-4" aria-hidden />Doesn&apos;t fit {leftOut}</Pill>}
    </>
  );

  return (
    <>
      <div className={`-mt-1 mb-2 flex min-h-12 items-center gap-1 ${beside ? "max-sm:absolute max-sm:top-0 max-sm:right-0 max-sm:m-0" : ""}`}>
        <span className={`mr-auto min-w-0 text-muted ${flatten.running ? "" : "whitespace-nowrap"} ${beside ? "max-[389px]:sr-only max-sm:mr-1" : ""}`} role="status">
          {flatten.running && flatten.status
            ? flatten.status.message || `Smoothing ${Math.min(flatten.status.done + 1, flatten.status.total)} of ${flatten.status.total}`
            : `${shown.length} ${shown.length === 1 ? "item" : "items"}`}
        </span>
        {flatten.running && <Button variant="quiet" className="px-3.5" onClick={flatten.stop}>Stop</Button>}
        {washing && inWash > 0 && <Button variant="quiet" className="px-3.5" onClick={() => void allClean()}>Mark all clean</Button>}
        {filtered && <Button variant="quiet" className={`px-3.5 ${sought ? "" : "max-sm:hidden"}`} onClick={() => rearrange(clearFilters)}>Clear</Button>}
        {!flatten.running && unflattened.length > 0 && (
          <Button variant="quiet" className="px-3.5" busy={starting} title="Straighten these photos and smooth out the creases" icon={<Sparkles className="size-4" aria-hidden />} onClick={() => void flattenAll()}>
            Smooth out {unflattened.length}
          </Button>
        )}
        <Button variant="quiet" className="px-3" aria-label={hangs ? "Show as tiles" : "Show on the rack"} title={hangs ? "Show as tiles" : "Show on the rack"} onClick={() => { keepOnRail(!hangs); setHangs(!hangs); }}>
          {hangs ? <LayoutGrid className="size-4.5" aria-hidden /> : <Shirt className="size-4.5" aria-hidden />}
        </Button>
        <Button variant="quiet" className="-mr-2 px-3.5" aria-expanded={filtersOpen} aria-controls="filters" icon={<SlidersHorizontal className="size-4" aria-hidden />} onClick={() => setFiltersOpen(!filtersOpen)}>
          Find{picked > 0 ? ` (${picked})` : ""}
        </Button>
      </div>
      <div id="filters" className={`mb-5 grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-[minmax(0,2fr)_repeat(5,minmax(0,1fr))] ${filtersOpen ? "appear grid" : "hidden"}`}>
        <span className="relative col-span-2 sm:col-span-1">
          <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <input type="search" aria-label="Search your closet" placeholder="Name, brand or words on it" value={search} onChange={(e) => setSearch(e.target.value)} className={`${inputClass} pl-11`} />
        </span>
        <Select aria-label="Color" value={color} onChange={(e) => setColor(e.target.value)}>
          <option value="">Color</option>
          {colors.map((c) => <option key={c} value={c}>{titleCase(c)}</option>)}
        </Select>
        <Select aria-label="Brand" value={brand} onChange={(e) => setBrand(e.target.value)}>
          <option value="">Brand</option>
          {brands.map((b) => <option key={b} value={b}>{b}</option>)}
        </Select>
        <Select aria-label="Season" value={season} onChange={(e) => setSeason(e.target.value as Season | "")}>
          <option value="">Season</option>
          {SEASONS.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
        </Select>
        <Select aria-label="Warmth" value={warmth} onChange={(e) => setWarmth(e.target.value)}>
          <option value="">Warmth</option>
          {WARMTH.map((label, i) => <option key={label} value={i + 1}>{label}</option>)}
        </Select>
        {!hangs && <Select aria-label="Sort" className="col-span-2 sm:col-span-1" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
          {Object.entries(SORTS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </Select>}
      </div>
      {filtersOpen && status?.aiReady && (reading.running || unread.length > 0) && (
        <div className="appear -mt-2 mb-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-3xl bg-panel py-2.5 pr-2.5 pl-5">
          <p role="status" className="min-w-48 flex-1 text-sm text-muted">
            {reading.running
              ? `Reading ${reading.done + 1} of ${reading.total}`
              : `${unread.length} ${unread.length === 1 ? "item hasn't" : "items haven't"} been checked for printed words yet, so searching for those words won't find everything.`}
          </p>
          {reading.running ? <Button variant="quiet" onClick={stopReading}>Stop</Button> : <Button icon={<ScanText className="size-4" aria-hidden />} onClick={() => void readAll()}>Check them</Button>}
        </div>
      )}
      {(!hangs || shown.length === 0) && (
        <div className="mb-4"><Pills>
          {!hangs && <Pill selected={category === null} onClick={() => rearrange(() => setCategory(null))}>All</Pill>}
          {!hangs && CATEGORIES.filter((c) => items.some((i) => i.category === c)).map((c) => (
            <Pill key={c} selected={category === c} onClick={() => rearrange(() => setCategory(category === c ? null : c))}>{CATEGORY_LABELS[c]}</Pill>
          ))}
          {special}
        </Pills></div>
      )}
      {hidden > 0 && shown.length > 0 && (picked > 0 || search.trim() !== "") && (
        <p className="appear mb-4 text-sm text-muted">
          {hidden === 1 ? "1 more match doesn't fit right now." : `${hidden} more matches don't fit right now.`}{" "}
          <button type="button" className="min-h-11 font-semibold text-accent underline underline-offset-4" onClick={() => rearrange(() => setMisfits(true))}>Show {hidden === 1 ? "it" : "them"}</button>
        </p>
      )}
      {shown.length === 0 && hidden > 0 ? (
        <Empty title="Nothing here fits right now" text={`${hidden === 1 ? "1 item matches, but it's" : `${hidden} items match, but they're`} hidden because of the fit.`}>
          <Button onClick={() => rearrange(() => setMisfits(true))}>Show {hidden === 1 ? "it" : "them"}</Button>
        </Empty>
      ) : shown.length === 0 ? (
        <Empty title="No matches" text="Try fewer words, or remove a filter.">
          <Button onClick={() => rearrange(clearFilters)}>Show everything</Button>
        </Empty>
      ) : hangs ? (
        <SlidingCloset items={shown} start={start} onPlace={(item) => { setPlace(item.id); setCategory(null); }} note={note} atWork={atWork ?? null} arriving={arriving} ready={ready} pills={special} low={!beside} />
      ) : (
        <>
        <Rail />
        <ul className="grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 sm:gap-x-4 lg:grid-cols-4 xl:grid-cols-5">
          {shown.map((item, n) => {
            const from = `closet-${item.id}`;
            return (
              <ViewTransition key={item.id} default={{ rearrange: "auto", default: "none" }} enter={{ rearrange: "auto", default: "none" }} exit={{ rearrange: "auto", default: "none" }}>
                <li className={`relative ${arriving && n < ON_SCREEN ? (ready ? "slide-in" : "opacity-0") : ""}`} style={{ "--wait": `${n * 55}ms` } as CSSProperties}>
                  <Hook place={n} />
                  <button type="button" onClick={() => open(item, from)} className="group block w-full text-left">
                    <span className={`stage relative block aspect-[4/5] overflow-hidden rounded-3xl p-4 transition-transform duration-300 group-active:scale-[0.97] ${atWork === item.id ? "sweep" : ""}`} style={cloth(item.primaryColor)}>
                      {openFrom !== from && (
                        <ViewTransition name={from} share={CARRY} default="none">
                          <span className={`block size-full transition-transform duration-300 group-hover:scale-105 ${arriving && n < ON_SCREEN ? "swing" : ""} ${item.inWash ? "opacity-45" : ""}`}><Garment item={item} /></span>
                        </ViewTransition>
                      )}
                      {item.inWash && atWork !== item.id && (
                        <span className="absolute bottom-3 left-3 flex size-9 items-center justify-center rounded-full bg-white/90 text-[#5c1226]"><WashingMachine className="size-4.5" aria-hidden /></span>
                      )}
                      {atWork === item.id && (
                        <span className="absolute bottom-3 left-3 z-10 inline-flex items-center gap-1.5 rounded-full bg-white/90 px-3 py-1.5 text-[0.8125rem] font-semibold text-[#5c1226]">
                          <LoaderCircle className="size-3.5 animate-spin" aria-hidden /> Smoothing
                        </span>
                      )}
                    </span>
                    <span className="mt-2.5 block truncate px-1 font-semibold">{itemName(item)}</span>
                    <span className="block truncate px-1 text-sm text-muted">{note(item)}</span>
                  </button>
                </li>
              </ViewTransition>
            );
          })}
        </ul>
        </>
      )}
    </>
  );
}

function Empty({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  return (
    <div className="appear stage rounded-[1.75rem] px-6 py-16 text-center short:py-10 text-[#260d13]" style={cloth("light blue")}>
      <h2 className="text-3xl font-medium">{title}</h2>
      <p className="mx-auto mt-2 mb-6 max-w-sm">{text}</p>
      {children}
    </div>
  );
}

function SavedLooks() {
  const { data, error } = useStore("favorites");
  const { data: items } = useStore("items");
  // A look whose heart is taken off stays until you leave, so a slip is easy to fix.
  if (!data || !items) return <Loading error={error} />;
  if (data.length === 0 && stillNeeded(items).length > 0) {
    return (
      <Empty title="No saved outfits yet" text="Add at least a top and a bottom, or a dress. Then you can make outfits and save the ones you like.">
        <Link href="/scan" transitionTypes={["back"]} className={buttonClass("primary")}>Add clothes</Link>
      </Empty>
    );
  }
  const mix = (
    <Link href="/create" transitionTypes={["forward"]} className={buttonClass("primary", data.length ? "w-full sm:w-auto" : "")}>
      <Dices className="size-5" aria-hidden /> Mix and match
    </Link>
  );
  if (data.length === 0) {
    return <Empty title="No saved outfits yet" text="Make one yourself, or tap the heart on an outfit you like.">{mix}</Empty>;
  }
  const later = data.filter((look) => look.items.some((item) => item.leftOut));
  const now = data.filter((look) => !later.includes(look));
  const grid = (looks: Outfit[]) => (
    <div className="grid gap-x-6 gap-y-12 md:grid-cols-2 lg:grid-cols-3">
      {looks.map((look, index) => <OutfitCard key={look.id} outfit={look} wait={Math.min(index, 5) * 70} />)}
    </div>
  );
  return (
    <>
      <div className="mb-6">{mix}</div>
      {grid(now)}
      {later.length > 0 && (
        <section className={now.length > 0 ? "mt-14" : ""}>
          <h2 className="text-2xl font-medium">Outfits that don&apos;t fit right now</h2>
          <p className="mt-1 mb-5 text-muted">Something in {later.length === 1 ? "this outfit" : "each of these outfits"} doesn&apos;t fit right now.</p>
          {grid(later)}
        </section>
      )}
    </>
  );
}
