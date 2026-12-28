"use client";

import { ScanSearch, Shirt } from "lucide-react";
import Link from "next/link";
import { Children, startTransition, useState, type ReactNode } from "react";
import { cloth, Garment, itemName } from "@/components/garment";
import { ItemGrid } from "@/components/item-grid";
import { useItems } from "@/components/item-provider";
import { ListingSheet } from "@/components/listing-sheet";
import { useToast } from "@/components/toast";
import { Button, buttonClass, inputClass, Loading, Row, Sheet, SheetFoot } from "@/components/ui";
import { api } from "@/lib/api";
import { checking } from "@/lib/checking";
import { adviceFor, flawText, LEAVING, openFlaws, warningFor } from "@/lib/condition";
import { onDay } from "@/lib/format";
import { plural, rich, t } from "@/lib/i18n";
import { money } from "@/lib/looks";
import { startPrice } from "@/lib/listing";
import { dropItem, put, putItem, refresh, useStore } from "@/lib/store";
import type { Item, Leaving } from "@/lib/types";
import { Section } from "./section";

const GONE = {
  sell: (n: number) => plural(n, "{n} item sold", "{n} items sold"),
  donate: (n: number) => plural(n, "{n} item donated", "{n} items donated"),
  recycle: (n: number) => plural(n, "{n} item recycled", "{n} items recycled"),
};
const count = (n: number) => plural(n, "{n} item", "{n} items");
const PILES = ["sell", "donate", "recycle"] as const;

/** Clothes on their way out: what's worth fixing, what to let go of, and what has left. */
export function ClearOutPage() {
  const { data: items, error } = useStore("items");
  return (
    <Section title={t("Clear out")} intro={t("Decide what to sell, donate, recycle or fix. Clothes stay in your closet until you say they're gone.")}>
      {items ? <Lists items={items} /> : <Loading error={error} />}
    </Section>
  );
}

function Lists({ items }: { items: Item[] }) {
  const { fail, notify } = useToast();
  const { data: buying } = useStore("buying");
  const [listing, setListing] = useState<Item | null>(null);
  const advised = items.filter((item) => !item.leaving).flatMap((item) => { const advice = adviceFor(item, buying?.plenty); return advice ? [{ item, advice }] : []; });
  const fix = advised.filter(({ advice }) => advice.action === "fix");
  const letGo = advised.filter(({ advice }) => PILES.some((way) => way === advice.action));
  const empty = fix.length + letGo.length === 0 && items.every((item) => !item.leaving);

  async function leave(item: Item, leaving: Leaving) {
    try {
      const next = await api.planToLeave(item.id, leaving);
      putItem(next);
      if (leaving === "sell") startTransition(() => setListing(next));
    } catch (error) {
      fail(error);
    }
  }

  async function keep(item: Item) {
    try {
      putItem(await api.keepItem(item.id));
      notify(t("Okay, it stays. Hemline won't bring it up for a year"));
    } catch (error) {
      fail(error);
    }
  }

  if (items.length === 0) {
    return (
      <div className="space-y-10">
        <div className="stage rounded-[1.75rem] px-6 py-16 text-center text-[#260d13] short:py-10" style={cloth("tan")}>
          <h2 className="text-3xl font-medium">{t("Nothing to clear out yet")}</h2>
          <p className="mx-auto mt-2 mb-6 max-w-sm">{t("Once your clothes are in Hemline, you'll see here what you could sell, donate or fix.")}</p>
          <Link href="/scan" transitionTypes={["forward"]} className={buttonClass("primary")}>{t("Add clothes")}</Link>
        </div>
        <Gone />
      </div>
    );
  }

  return (
    <div className="space-y-10">
      <Unworn items={items} />
      {empty && <p className="text-muted">{t("Nothing on your lists yet. Open any item and choose Sell it, Donate it or Recycle it.")}</p>}
      {PILES.map((way) => <Pile key={way} way={way} items={items.filter((item) => item.leaving === way)} onKeep={(item) => void leave(item, "")} />)}
      {letGo.length > 0 && (
        <Group title={t("You could let these go")} note={t("Tap Sell it for a listing you can copy, or keep what you still want.")}>
          {letGo.map(({ item, advice }) => (
            <Line key={item.id} item={item} place="advice" text={advice.why}>
              <Button className="px-4" onClick={() => void leave(item, advice.action as Leaving)}>{LEAVING[advice.action as keyof typeof LEAVING].button}</Button>
              <Button variant="quiet" className="px-3" onClick={() => void keep(item)}>{t("Keep")}</Button>
            </Line>
          ))}
        </Group>
      )}
      <section className="space-y-5">
        {fix.length > 0 && (
          <Group title={t("Worth fixing")} note={t("Tap an item to see how.")}>
            {fix.map(({ item, advice }) => <Line key={item.id} item={item} place="fix" text={`${openFlaws(item).map(flawText).join(". ")}.${advice.title === t("Worth fixing") ? "" : ` ${advice.title}.`}`} />)}
          </Group>
        )}
        <CheckAll items={items} />
      </section>
      <Gone />
      {listing && <ListingSheet item={listing} onClose={() => startTransition(() => setListing(null))} />}
    </div>
  );
}

/** Hemline has only seen what was worn since it was installed, so it asks about the time before. */
function Unworn({ items }: { items: Item[] }) {
  const [open, setOpen] = useState(false);
  const show = (next: boolean) => startTransition(() => setOpen(next));
  const unknown = items.filter((item) => !item.leaving && !item.lastWornAt && item.category !== "pajamas");
  if (unknown.length === 0) return null;
  return (
    <div className="rounded-3xl bg-panel p-2">
      <Row icon={Shirt} title={t("What haven't you worn in a year?")} opens detail={t("Tap those clothes, and see which to sell or donate")} onClick={() => show(true)} />
      {open && <UnwornSheet items={unknown} onClose={() => show(false)} />}
    </div>
  );
}

function UnwornSheet({ items, onClose }: { items: Item[]; onClose: () => void }) {
  const { fail } = useToast();
  const [chosen, setChosen] = useState(() => new Set(items.filter((item) => item.idleSince).map((item) => item.id)));
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    try {
      put("items", await api.sayUnworn([...chosen]));
      onClose();
    } catch (error) {
      fail(error);
      setBusy(false);
    }
  }

  return (
    <Sheet title={t("Not worn in a year")} onClose={onClose}>
      <p className="mb-4 text-muted">{t("Tap everything you haven't worn in the last year. These are the clothes you haven't marked as worn yet.")}</p>
      <ItemGrid items={items} chosen={chosen} onChange={setChosen} />
      <SheetFoot><Button variant="primary" className="w-full" busy={busy} onClick={() => void save()}>{chosen.size === 0 ? t("I've worn everything") : plural(chosen.size, "I haven't worn this one", "I haven't worn these {n}")}</Button></SheetFoot>
    </Sheet>
  );
}

/** Looks at everything that hasn't been checked, when there's an AI helper to do it. */
function CheckAll({ items }: { items: Item[] }) {
  const { notify, fail } = useToast();
  const { data: status } = useStore("status");
  const progress = checking.use();
  const unchecked = items.filter((item) => !item.checkedOn && !item.isBasic).map((item) => item.id);
  if (status && !status.aiReady) {
    return <p className="rounded-3xl bg-panel p-5 text-muted">{rich("With an AI helper, Hemline can look for stains and damage in your photos. <ai>Connect one for free</ai>, or open an item and use Add a flaw.", {
      ai: (text) => <Link href="/settings/ai" transitionTypes={["forward"]} className="font-semibold text-accent underline underline-offset-4">{text}</Link>,
    })}</p>;
  }
  if (!status || (!progress.running && unchecked.length === 0)) return null;

  async function start() {
    const result = await checking.run(unchecked);
    if (result?.error) fail(result.error);
    else if (result) notify(result.found > 0 ? plural(result.found, "Found something on {n} item", "Found something on {n} items") : t("No stains or damage found"));
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-3xl bg-panel p-5">
      <div className="min-w-56 flex-1" role="status">
        <p className="font-semibold">{progress.running ? t("Checking {n} of {total}", { n: progress.done + 1, total: progress.total }) : plural(unchecked.length, "{n} item not checked yet", "{n} items not checked yet")}</p>
        <p className="mt-0.5 text-sm text-muted">{progress.running ? t("You can use other screens meanwhile.") : t("The AI helper looks for stains and damage in your photos, with one or two requests per item. It only sees what's in the photo.")}</p>
      </div>
      {progress.running ? <Button onClick={checking.stop}>{t("Stop")}</Button> : <Button variant="primary" icon={<ScanSearch className="size-4" aria-hidden />} onClick={() => void start()}>{t("Check them")}</Button>}
    </div>
  );
}

/** How many of a long list are there at first, so the next list is never far away. */
const AT_FIRST = 4;

function Group({ title, note, foot, children }: { title: string; note?: string; foot?: ReactNode; children: ReactNode }) {
  const [all, setAll] = useState(false);
  const lines = Children.toArray(children);
  // Hiding just one would take as much room as showing it.
  const shown = all || lines.length <= AT_FIRST + 1 ? lines : lines.slice(0, AT_FIRST);
  return (
    <section>
      <h2 className="text-2xl font-medium">{title}</h2>
      {note && <p className="mt-1 text-muted">{note}</p>}
      <ul className="mt-4 space-y-5">{shown}</ul>
      {shown.length < lines.length && <Button className="mt-5 w-full sm:w-auto" onClick={() => setAll(true)}>{t("Show all {n}", { n: lines.length })}</Button>}
      {foot}
    </section>
  );
}

function Line({ item, place, text, children }: { item: Item; place: string; text: string; children?: ReactNode }) {
  const { open, openFrom } = useItems();
  const from = `clearout-${place}-${item.id}`;
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
      <button type="button" onClick={() => open(item, from)} className="flex min-w-56 flex-1 items-center gap-3.5 rounded-2xl text-left transition active:scale-[0.99]">
        <span className="stage block size-18 shrink-0 rounded-2xl p-2" style={cloth(item.primaryColor)}>{openFrom !== from && <Garment item={item} />}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{itemName(item)}</span>
          <span className="block text-sm leading-snug text-muted">{text}</span>
        </span>
      </button>
      {children && <span className="flex gap-2 max-sm:pl-[5.375rem]">{children}</span>}
    </li>
  );
}

function Pile({ way, items, onKeep }: { way: (typeof PILES)[number]; items: Item[]; onKeep: (item: Item) => void }) {
  const { fail, notify } = useToast();
  const [listing, setListing] = useState<Item | null>(null);
  const [selling, setSelling] = useState<Item | null>(null);
  const [busy, setBusy] = useState(false);
  if (items.length === 0) return null;

  async function gone(leaving: Item[], soldFor = 0) {
    setBusy(true);
    try {
      put("gone", await api.markGone(leaving.map((item) => item.id), soldFor));
      for (const item of leaving) dropItem(item.id);
      void refresh("status");
      notify(soldFor ? t("Sold for {soldFor}", { soldFor: money(soldFor) }) : GONE[way](leaving.length));
      setSelling(null);
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  }

  const about = (item: Item) => {
    if (way === "sell") return [t("Asking {price}", { price: money(startPrice(item)) }), ...openFlaws(item).map(flawText)].join(". ");
    return warningFor(item) || (openFlaws(item).length ? openFlaws(item).map(flawText).join(". ") : item.size ? t("Size {size}", { size: item.size }) : t("Ready to go"));
  };

  const foot = (
    <>
      {way !== "sell" && items.length > 1 && <Button variant="primary" className="mt-5 w-full sm:w-auto" busy={busy} onClick={() => void gone(items)}>{way === "donate" ? t("All {n} are donated", { n: items.length }) : t("All {n} are recycled", { n: items.length })}</Button>}
      {listing && <ListingSheet item={listing} onClose={() => setListing(null)} />}
      {selling && <SoldSheet item={selling} busy={busy} onClose={() => setSelling(null)} onSold={(amount) => void gone([selling], amount)} />}
    </>
  );
  return (
    <Group title={LEAVING[way].list} note={way === "donate" ? t("Wash them first. Each place has its own rules, so check what yours takes.") : way === "recycle" ? t("Many towns and some clothing stores have bins for old textiles. They have to be clean and dry.") : undefined} foot={foot}>
      {items.map((item) => (
        <Line key={item.id} item={item} place={way} text={about(item)}>
          {way === "sell" && <Button className="px-4" onClick={() => setListing(item)}>{t("Listing")}</Button>}
          {way === "sell" && <Button className="px-4" onClick={() => setSelling(item)}>{t("Sold")}</Button>}
          {way !== "sell" && <Button className="px-4" disabled={busy} onClick={() => void gone([item])}>{LEAVING[way].done}</Button>}
          <Button variant="quiet" className="px-3" onClick={() => onKeep(item)}>{t("Keep")}</Button>
        </Line>
      ))}
    </Group>
  );
}

function SoldSheet({ item, busy, onClose, onSold }: { item: Item; busy: boolean; onClose: () => void; onSold: (amount: number) => void }) {
  const [price, setPrice] = useState(String(startPrice(item) || ""));
  return (
    <Sheet title={t("What did it sell for?")} onClose={onClose}>
      <form onSubmit={(event) => { event.preventDefault(); onSold(Number(price.replace(",", ".")) || 0); }}>
        <p className="mb-4 text-muted">{t("{item} leaves your closet. You can bring it back later.", { item: itemName(item) })}</p>
        <input className={inputClass} aria-label={t("What it sold for")} inputMode="decimal" maxLength={9} placeholder={t("Optional")} value={price} onChange={(event) => setPrice(event.target.value.replace(/[^\d.,]/g, ""))} />
        <Button type="submit" variant="primary" className="mt-4 w-full" busy={busy}>{t("Mark as sold")}</Button>
      </form>
    </Sheet>
  );
}

function Gone() {
  const { fail, notify } = useToast();
  const { data: gone } = useStore("gone");
  if (!gone?.length) return null;
  const earned = gone.reduce((sum, item) => sum + item.soldFor, 0);

  async function back(item: Item) {
    try {
      putItem(await api.bringBack(item.id));
      put("gone", (list) => list.filter((other) => other.id !== item.id));
      for (const key of ["items", "favorites", "outfits", "plan", "trips", "status"] as const) void refresh(key);
      notify(t("Back in your closet"));
    } catch (error) {
      fail(error);
    }
  }

  return (
    <section>
      <h2 className="text-2xl font-medium">{t("No longer yours")}</h2>
      <p className="mt-1 text-muted">{count(gone.length)}{earned > 0 && t(". You made {earned}", { earned: money(earned) })}.</p>
      <ul className="mt-4 space-y-4">
        {gone.map((item) => (
          <li key={item.id} className="flex items-center gap-3.5">
            <span className="stage block size-14 shrink-0 rounded-2xl p-1.5" style={cloth(item.primaryColor)}><Garment item={item} /></span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold">{itemName(item)}</span>
              <span className="block text-sm text-muted">{item.leaving ? LEAVING[item.leaving].done : t("Gone")} {onDay(item.goneOn)}{item.soldFor > 0 && t(" for {soldFor}", { soldFor: money(item.soldFor) })}</span>
            </span>
            <Button variant="quiet" className="px-3" onClick={() => void back(item)}>{t("Bring back")}</Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
