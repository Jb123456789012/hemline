"use client";

import { Dices, LayoutGrid, LoaderCircle, Plus, Ruler, ScanText, Search, Shirt, SlidersHorizontal, Sparkles, WashingMachine } from "lucide-react";
import Link from "next/link";
import { addTransitionType, startTransition, useCallback, useEffect, useMemo, useRef, useState, ViewTransition, type CSSProperties, type ReactNode } from "react";
import { cloth, Garment, itemName } from "@/components/garment";
import { useItems } from "@/components/item-provider";
import { OutfitCard } from "@/components/outfit-card";
import { CARRY, Settled } from "@/components/screen";
import { useToast } from "@/components/toast";
import { Button, buttonClass, inputClass, Loading, PageTitle, Pill, Segmented, Select } from "@/components/ui";
import { api } from "@/lib/api";
import { GROUP_LABELS, groupOf, GROUPS, type Group } from "@/lib/clothes";
import { LEAVING } from "@/lib/condition";
import { heading, lastWorn, sentenceCase } from "@/lib/format";
import { plural, t } from "@/lib/i18n";
import { canFlatten, stillNeeded } from "@/lib/looks";
import { firstPictures, keepOnRail, ON_SCREEN, onRail, useAllReady } from "@/lib/pictures";
import { railOrder, railStart } from "@/lib/rails";
import { readPrints, stopReading, useReading } from "@/lib/reading";
import { find } from "@/lib/search";
import { put, useKept, useStore } from "@/lib/store";
import { SEASONS, WARMTH, type Item, type Outfit, type Season } from "@/lib/types";
import { middle, valueOf } from "@/lib/value";
import { colorWord } from "@/lib/words";
import { Insights } from "./insights";
import { Pills } from "./pills";
import { Hook, Rail } from "./rail";
import { SlidingCloset } from "./sliding";

type View = "items" | "looks" | "insights";

const SORTS = {
  get newest() { return t("Newest first"); },
  get rested() { return t("Not worn lately"); },
  get most() { return t("Most worn"); },
  get worth() { return t("Highest value"); },
  get name() { return t("Name"); },
};
type Sort = keyof typeof SORTS;

const ORDER: Record<Sort, (a: Item, b: Item) => number> = {
  newest: () => 0, // the server's order
  rested: (a, b) => (a.lastWornAt ?? "").localeCompare(b.lastWornAt ?? ""),
  most: (a, b) => b.wearCount - a.wearCount,
  worth: (a, b) => middle(valueOf(b)) - middle(valueOf(a)),
  name: (a, b) => itemName(a).localeCompare(itemName(b)),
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
      <PageTitle title={t("Closet")}>
        <Segmented
          label={t("Show")}
          value={view}
          onChange={setView}
          className="w-full sm:w-auto"
          options={[{ value: "items", label: t("Clothes") }, { value: "looks", label: t("Outfits") }, { value: "insights", label: t("Insights") }]}
        />
      </PageTitle>
      <Settled key={view}>{view === "looks" ? <SavedLooks /> : view === "insights" ? <Insights onShow={() => setView("items")} /> : <Clothes arriving={arriving} onArrived={settled} />}</Settled>
    </div>
  );
}

function Clothes({ arriving, onArrived }: { arriving: boolean; onArrived: () => void }) {
  const { data: items, error } = useStore("items");
  const { flatten, open, openFrom } = useItems();
  const [category, setCategory] = useKept<Group | null>("closet.category", null);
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
          (hangs || !category || groupOf(i) === category) &&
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
    const wanted = category ? shown.findIndex((i) => groupOf(i) === category) : shown.findIndex((i) => i.id === place);
    return wanted >= 0 ? wanted : railStart(shown.length);
  }, [shown, category, place]);
  const ready = useAllReady(firstPictures(shown, hangs, start), PATIENCE);
  const hung = arriving && ready && shown.length > 0;
  useEffect(() => {
    if (!hung) return;
    const timer = setTimeout(onArrived, 2200);
    return () => clearTimeout(timer);
  }, [hung, onArrived]);

  // On a phone the chosen group can be further along the row than the screen is wide.
  const groups = useRef<HTMLDivElement>(null);
  const loaded = items !== undefined;
  useEffect(() => {
    const pill = groups.current?.querySelector<HTMLElement>("[aria-pressed=true]");
    if (groups.current && pill) groups.current.scrollLeft = pill.offsetLeft - (groups.current.clientWidth - pill.offsetWidth) / 2;
  }, [loaded, hangs, category]);

  if (!items) return <Loading error={error} />;
  if (items.length === 0) {
    return (
      <Empty title={t("Your closet is empty")} text={t("Add photos of your clothes, or start with some basics.")}>
        <Link href="/scan" transitionTypes={["back"]} className={buttonClass("primary")}>
          <Plus className="size-4" aria-hidden /> {t("Add clothes")}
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
    item.leaving ? LEAVING[item.leaving].list : item.inWash ? t("In the wash") : item.leftOut ? (item.fit === "no" ? t("Doesn't fit right now") : t("Might not fit well")) : item.brand || (item.lastWornAt ? lastWorn(item.lastWornAt) : sentenceCase(colorWord(item.primaryColor)));

  async function flattenAll() {
    setStarting(true);
    await flatten.start(unflattened);
    setStarting(false);
  }

  async function readAll() {
    const result = await readPrints(unread);
    if (result?.error) fail(result.error);
    else if (result) notify(result.found > 0 ? plural(result.found, "Found words or a graphic on {n} item", "Found words or a graphic on {n} items") : t("No words or graphics found"));
  }

  async function allClean() {
    try {
      put("items", await api.allClean());
      setWashing(false);
      notify(inWash === 1 ? t("Marked as clean") : t("{inWash} items marked as clean", { inWash }));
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
      {(inWash > 0 || washing) && <Pill selected={washing} onClick={() => rearrange(() => { setWashing(!washing); setMisfits(false); })}><WashingMachine className="size-4" aria-hidden />{t("Wash {inWash}", { inWash })}</Pill>}
      {(leftOut > 0 || misfits) && <Pill selected={misfits} onClick={() => rearrange(() => { setMisfits(!misfits); setWashing(false); })}><Ruler className="size-4" aria-hidden />{t("Doesn't fit {leftOut}", { leftOut })}</Pill>}
    </>
  );

  return (
    <>
      <div className={`-mt-1 mb-2 flex min-h-12 items-center gap-1 ${beside ? "max-sm:absolute max-sm:top-0 max-sm:right-0 max-sm:m-0" : ""}`}>
        <span className={`mr-auto min-w-0 text-muted ${flatten.running ? "" : "whitespace-nowrap"} ${beside ? "max-[389px]:sr-only max-sm:mr-1" : ""}`} role="status">
          {flatten.running && flatten.status
            ? flatten.status.message || t("Smoothing {n} of {total}", { n: Math.min(flatten.status.done + 1, flatten.status.total), total: flatten.status.total })
            : plural(shown.length, "{n} item", "{n} items")}
        </span>
        {flatten.running && <Button variant="quiet" className="px-3.5" onClick={flatten.stop}>{t("Stop")}</Button>}
        {washing && inWash > 0 && <Button variant="quiet" className="px-3.5" onClick={() => void allClean()}>{t("Mark all clean")}</Button>}
        {filtered && <Button variant="quiet" className={`px-3.5 ${sought ? "" : "max-sm:hidden"}`} onClick={() => rearrange(clearFilters)}>{t("Clear")}</Button>}
        {!flatten.running && unflattened.length > 0 && (
          <Button variant="quiet" className="px-3.5! max-[399px]:px-2!" busy={starting} title={t("Straighten these photos and smooth out the creases")} icon={<Sparkles className="size-4" aria-hidden />} onClick={() => void flattenAll()}>
            {t("Smooth out {n}", { n: unflattened.length })}
          </Button>
        )}
        <Button variant="quiet" className="px-3! max-[399px]:px-2!" aria-label={hangs ? t("Show as tiles") : t("Show on the rack")} title={hangs ? t("Show as tiles") : t("Show on the rack")} onClick={() => { keepOnRail(!hangs); setHangs(!hangs); }}>
          {hangs ? <LayoutGrid className="size-4.5" aria-hidden /> : <Shirt className="size-4.5" aria-hidden />}
        </Button>
        <Button variant="quiet" className="-mr-2 px-3.5! max-[399px]:px-2!" aria-expanded={filtersOpen} aria-controls="filters" icon={<SlidersHorizontal className="size-4" aria-hidden />} onClick={() => setFiltersOpen(!filtersOpen)}>
          {picked > 0 ? t("Find ({n})", { n: picked }) : t("Find")}
        </Button>
      </div>
      <div id="filters" className={`mb-5 grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-[minmax(0,2fr)_repeat(5,minmax(0,1fr))] ${filtersOpen ? "appear grid" : "hidden"}`}>
        <span className="relative col-span-2 sm:col-span-1">
          <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <input type="search" aria-label={t("Search your closet")} placeholder={t("Name, brand or words on it")} value={search} onChange={(e) => setSearch(e.target.value)} className={`${inputClass} pl-11`} />
        </span>
        <Select aria-label={t("Color")} value={color} onChange={(e) => setColor(e.target.value)}>
          <option value="">{t("Color")}</option>
          {colors.map((c) => <option key={c} value={c}>{sentenceCase(colorWord(c))}</option>)}
        </Select>
        <Select aria-label={t("Brand")} value={brand} onChange={(e) => setBrand(e.target.value)}>
          <option value="">{t("Brand")}</option>
          {brands.map((b) => <option key={b} value={b}>{b}</option>)}
        </Select>
        <Select aria-label={t("Season")} value={season} onChange={(e) => setSeason(e.target.value as Season | "")}>
          <option value="">{t("Season")}</option>
          {SEASONS.map((s) => <option key={s} value={s}>{heading(s)}</option>)}
        </Select>
        <Select aria-label={t("Warmth")} value={warmth} onChange={(e) => setWarmth(e.target.value)}>
          <option value="">{t("Warmth")}</option>
          {WARMTH.map((label, i) => <option key={label} value={i + 1}>{t(label)}</option>)}
        </Select>
        {!hangs && <Select aria-label={t("Sort")} className="col-span-2 sm:col-span-1" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
          {Object.entries(SORTS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </Select>}
      </div>
      {filtersOpen && status?.aiReady && (reading.running || unread.length > 0) && (
        <div className="appear -mt-2 mb-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-3xl bg-panel py-2.5 pr-2.5 pl-5">
          <p role="status" className="min-w-48 flex-1 text-sm text-muted">
            {reading.running
              ? t("Reading {n} of {total}", { n: reading.done + 1, total: reading.total })
              : plural(unread.length, "{n} item hasn't been checked for printed words yet, so searching for those words won't find everything.", "{n} items haven't been checked for printed words yet, so searching for those words won't find everything.")}
          </p>
          {reading.running ? <Button variant="quiet" onClick={stopReading}>{t("Stop")}</Button> : <Button icon={<ScanText className="size-4" aria-hidden />} onClick={() => void readAll()}>{t("Check them")}</Button>}
        </div>
      )}
      {(!hangs || shown.length === 0) && (
        <div className="mb-4"><Pills ref={groups}>
          {!hangs && <Pill selected={category === null} onClick={() => rearrange(() => setCategory(null))}>{t("All")}</Pill>}
          {!hangs && GROUPS.filter((c) => items.some((i) => groupOf(i) === c)).map((c) => (
            <Pill key={c} selected={category === c} onClick={() => rearrange(() => setCategory(category === c ? null : c))}>{GROUP_LABELS[c]}</Pill>
          ))}
          {special}
        </Pills></div>
      )}
      {hidden > 0 && shown.length > 0 && (picked > 0 || search.trim() !== "") && (
        <p className="appear mb-4 text-sm text-muted">
          {hidden === 1 ? t("1 more match doesn't fit right now.") : t("{hidden} more matches don't fit right now.", { hidden })}{" "}
          <button type="button" className="min-h-11 font-semibold text-accent underline underline-offset-4" onClick={() => rearrange(() => setMisfits(true))}>{plural(hidden, "Show it", "Show them")}</button>
        </p>
      )}
      {shown.length === 0 && hidden > 0 ? (
        <Empty title={t("Nothing here fits right now")} text={plural(hidden, "{n} item matches, but it's hidden because of the fit.", "{n} items match, but they're hidden because of the fit.")}>
          <Button onClick={() => rearrange(() => setMisfits(true))}>{plural(hidden, "Show it", "Show them")}</Button>
        </Empty>
      ) : shown.length === 0 ? (
        <Empty title={t("No matches")} text={t("Try fewer words, or remove a filter.")}>
          <Button onClick={() => rearrange(clearFilters)}>{t("Show everything")}</Button>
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
                          <LoaderCircle className="size-3.5 animate-spin" aria-hidden /> {t("Smoothing")}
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
      <Empty title={t("No saved outfits yet")} text={t("Add at least a top and a bottom, or a dress. Then you can make outfits and save the ones you like.")}>
        <Link href="/scan" transitionTypes={["back"]} className={buttonClass("primary")}>{t("Add clothes")}</Link>
      </Empty>
    );
  }
  const mix = (
    <Link href="/create" transitionTypes={["forward"]} className={buttonClass("primary", data.length ? "w-full sm:w-auto" : "")}>
      <Dices className="size-5" aria-hidden /> {t("Mix and match")}
    </Link>
  );
  if (data.length === 0) {
    return <Empty title={t("No saved outfits yet")} text={t("Make one yourself, or tap the heart on an outfit you like.")}>{mix}</Empty>;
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
          <h2 className="text-2xl font-medium">{t("Outfits that don't fit right now")}</h2>
          <p className="mt-1 mb-5 text-muted">{plural(later.length, "Something in this outfit doesn't fit right now.", "Something in each of these outfits doesn't fit right now.")}</p>
          {grid(later)}
        </section>
      )}
    </>
  );
}
