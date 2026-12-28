"use client";

import Link from "next/link";
import { ShoppingBag, Sparkles, Tag } from "lucide-react";
import { useState, type ReactNode } from "react";
import { BasicTile } from "@/components/basic-tile";
import { useBuyCheck } from "@/components/buy-check";
import { cloth, fullName, Garment, itemName } from "@/components/garment";
import { useItems } from "@/components/item-provider";
import { SpreadsheetButton } from "@/components/spreadsheet-button";
import { useToast } from "@/components/toast";
import { Button, buttonClass, Loading } from "@/components/ui";
import { api } from "@/lib/api";
import { unwornForAYear } from "@/lib/condition";
import { lastWorn, plainColor, sentenceCase, swatch, titleCase, when } from "@/lib/format";
import { locale, plural, t } from "@/lib/i18n";
import { CATEGORY_LABELS, currencyCode, money } from "@/lib/looks";
import { keep, putItem, useStore } from "@/lib/store";
import { CATEGORIES, type Buying, type Category, type Item } from "@/lib/types";
import { hasAiEstimate, middle, range, total, valueOf } from "@/lib/value";
import { colorWord, garment } from "@/lib/words";

const DAY = 86_400_000;
const daysSince = (iso: string) => (Date.now() - new Date(iso).getTime()) / DAY;

export function Insights({ onShow }: { onShow: () => void }) {
  const { data: items, error } = useStore("items");
  const { data: buying } = useStore("buying");
  if (!items) return <Loading error={error} />;
  if (items.length < 3) {
    return (
      <div className="stage rounded-[1.75rem] px-6 py-16 text-center short:py-10 text-[#260d13]" style={cloth("green")}>
        <h2 className="text-3xl font-medium">{t("Nothing to show yet")}</h2>
        <p className="mx-auto mt-2 mb-6 max-w-sm">{t("Add a few more clothes to see what you wear most, what you haven't worn in a while and what each wear costs you.")}</p>
        <Link href="/scan" transitionTypes={["back"]} className={buttonClass("primary")}>{t("Add clothes")}</Link>
      </div>
    );
  }

  const recent = items.filter((item) => item.lastWornAt && daysSince(item.lastWornAt) < 30).length;
  const most = items.filter((item) => item.wearCount > 0).sort((a, b) => b.wearCount - a.wearCount).slice(0, 5);
  const favorites = new Set(most.slice(0, 3).map((item) => item.id));
  const waiting = items
    .filter((item) => !item.inWash && !item.leftOut && !item.leaving && item.category !== "pajamas" && !favorites.has(item.id) && (!item.lastWornAt || daysSince(item.lastWornAt) > 21))
    .sort((a, b) => (a.lastWornAt ?? "").localeCompare(b.lastWornAt ?? "") || a.id - b.id)
    .slice(0, 5);

  const overAYear = items.filter(unwornForAYear).length;

  const show = (category: Category) => {
    keep("closet.category", category);
    onShow();
  };

  return (
    <div className="grid gap-x-10 gap-y-11 lg:grid-cols-2">
      <section className="lg:col-span-2">
        <p className="font-display text-4xl leading-[1.1] font-medium text-balance md:text-5xl">
          {recent === 0 ? t("You have {n} items in your closet.", { n: items.length }) : t("You wore {recent} of your {n} items in the last 30 days.", { recent, n: items.length })}
        </p>
        <div className="mt-5 h-2 max-w-xl overflow-hidden rounded-full bg-tile" aria-hidden><div className="h-full rounded-full bg-accent" style={{ width: `${(recent / items.length) * 100}%` }} /></div>
        <p className="mt-4 min-h-[1.5em] max-w-prose text-muted">
          {buying && buying.outfits > 0 && plural(buying.outfits, "Your tops and bottoms make {outfits} outfit that goes well together.", "Your tops and bottoms make {outfits} different outfits that go well together.", { outfits: buying.outfits.toLocaleString(locale()) })}
        </p>
      </section>
      <Shelf title={t("Most worn")} items={most} empty={t("Tap Wear today on an outfit and your favorites will show up here.")} note={(item) => `${item.wearCount} ${item.wearCount === 1 ? "wear" : "wears"}`} />
      <Shelf title={t("Not worn in a while")} items={waiting} empty={t("You've worn everything lately.")} note={(item) => (item.lastWornAt ? when(item.lastWornAt) : item.idleSince ? t("Not in a year") : t("Not worn yet"))}>
        {overAYear > 0 && <Link href="/settings/clearout" transitionTypes={["forward"]} className={buttonClass("secondary", "mt-4")}><Tag className="size-4" aria-hidden /> {plural(overAYear, "Sell or donate one not worn in a year", "Sell or donate {n} not worn in a year")}</Link>}
      </Shelf>
      <ToBuy items={items} buying={buying} />
      <Colors items={items} />
      <Kinds items={items} onShow={show} />
      <Worth items={items} />
      <Value items={items} />
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="min-w-0">
      <h2 className="mb-4 text-2xl font-medium">{title}</h2>
      {children}
    </section>
  );
}

function Shelf({ title, items, note, empty, children }: { title: string; items: Item[]; note: (item: Item) => string; empty: string; children?: ReactNode }) {
  const { open, openFrom } = useItems();
  return (
    <Section title={title}>
      {items.length === 0 ? <p className="text-muted">{empty}</p> : (
        <ul className="grid grid-cols-3 gap-2.5 sm:grid-cols-5">
          {items.map((item, n) => {
            const from = `insight-${title}-${item.id}`;
            return (
              <li key={item.id} className={n > 2 ? "hidden sm:block" : ""}>
                <button type="button" aria-label={`${fullName(item)}, ${note(item)}`} onClick={() => open(item, from)} className="block w-full text-left">
                  <span className="stage block aspect-[4/5] rounded-2xl p-2.5 transition active:scale-95" style={cloth(item.primaryColor)}>{openFrom !== from && <Garment item={item} />}</span>
                  <span className="mt-1.5 block truncate text-sm font-semibold">{itemName(item)}</span>
                  <span className="block truncate text-sm text-muted">{note(item)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {children}
    </Section>
  );
}

/** What would add new outfits, what they have enough of, and a way to ask about anything else. */
function ToBuy({ items, buying }: { items: Item[]; buying: Buying | undefined }) {
  const { open, openFrom } = useItems();
  const check = useBuyCheck();
  const button = <Button variant="primary" icon={<ShoppingBag className="size-4" aria-hidden />} onClick={check.open}>{t("Check something before you buy it")}</Button>;
  return (
    <section className="min-w-0 lg:col-span-2">
      <h2 className="mb-2 text-2xl font-medium">{t("What to buy and what to skip")}</h2>
      {buying && (
        <div className="grid gap-x-10 gap-y-7 lg:grid-cols-2">
          {buying.add.length > 0 && (
            <div>
              <p className="text-muted">{t("These would go best with the clothes you own.")}</p>
              <ul className="mt-4 grid grid-cols-3 gap-2.5">
                {buying.add.slice(0, 3).map(({ name, color, outfits }) => (
                  <li key={name}>
                    <BasicTile name={name} color={color} className="aspect-[4/5] rounded-2xl! p-2.5" />
                    <span className="mt-1.5 block text-sm leading-snug font-semibold">{sentenceCase(garment(name, color))}</span>
                    <span className="block text-sm text-muted">{t("{outfits} new outfits", { outfits })}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {buying.plenty.length > 0 ? (
            <div>
              <p className="text-muted">{t("You have enough of these.")}</p>
              <ul className="mt-4 space-y-5">
                {buying.plenty.slice(0, 2).map(({ name, itemIds }) => (
                  <li key={name}>
                    <ul className="grid grid-cols-3 gap-2.5 sm:grid-cols-5">
                      {items.filter((item) => itemIds.includes(item.id)).slice(0, 5).map((item, n) => {
                        const from = `plenty-${item.id}`;
                        return (
                          <li key={item.id} className={n > 2 ? "hidden sm:block" : ""}>
                            <button type="button" aria-label={fullName(item)} onClick={() => open(item, from)} className="block w-full">
                              <span className="stage block aspect-[4/5] rounded-2xl p-2.5 transition active:scale-95" style={cloth(item.primaryColor)}>{openFrom !== from && <Garment item={item} />}</span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                    <p className="mt-1.5 text-sm font-semibold">{t("You own {n} {name}", { n: itemIds.length, name })}</p>
                  </li>
                ))}
              </ul>
              <div className="mt-5">{button}</div>
            </div>
          ) : (
            <div className={buying.add.length > 0 ? "" : "lg:col-span-2"}>
              <p className="text-muted">{buying.add.length > 0 ? t("Seen something you like?") : t("Nothing stands out right now. You can still check anything you see in a store.")}</p>
              <div className="mt-4 rounded-3xl bg-panel p-6">
                <h3 className="text-xl leading-tight font-medium">{t("Find out if it goes with your clothes")}</h3>
                <p className="mt-1.5 mb-5 max-w-prose text-muted">{t("Take a photo in the store, or choose what it is and its color. Hemline shows what you could wear it with, and if you already own one like it.")}</p>
                {button}
              </div>
            </div>
          )}
        </div>
      )}
      {check.sheet}
    </section>
  );
}

/** The closet as one band of its own colors. */
function Colors({ items }: { items: Item[] }) {
  const counts = new Map<string, number>();
  for (const item of items) if (item.primaryColor) counts.set(plainColor(item.primaryColor), (counts.get(plainColor(item.primaryColor)) ?? 0) + 1);
  const colors = [...counts].filter(([color]) => swatch(color)).sort((a, b) => b[1] - a[1]);
  if (colors.length === 0) return null;
  return (
    <Section title={t("Your colors")}>
      <div className="flex h-14 gap-0.5 overflow-hidden rounded-2xl" aria-hidden>
        {colors.map(([color, count]) => <span key={color} title={`${sentenceCase(colorWord(color))}: ${count}`} className="border border-ink/10 first:rounded-l-2xl last:rounded-r-2xl" style={{ flexGrow: count, flexBasis: 0, backgroundColor: swatch(color) ?? undefined }} />)}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
        {colors.map(([color, count]) => (
          <li key={color} className="inline-flex items-center gap-2">
            <span aria-hidden className="size-3 rounded-full border border-ink/20" style={{ backgroundColor: swatch(color) ?? undefined }} />
            {sentenceCase(colorWord(color))} <span className="text-muted tabular-nums">{count}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function Kinds({ items, onShow }: { items: Item[]; onShow: (category: Category) => void }) {
  const counts = CATEGORIES.map((category) => ({ category, count: items.filter((item) => item.category === category).length }));
  const longest = Math.max(...counts.map(({ count }) => count));
  return (
    <Section title={t("What you own")}>
      <ul className="-my-1">
        {counts.map(({ category, count }) => (
          <li key={category}>
            <button type="button" disabled={count === 0} onClick={() => onShow(category)} className="grid min-h-11 w-full grid-cols-[6.5rem_1fr] items-center gap-3 rounded-xl text-left transition hover:text-accent disabled:cursor-default">
              <span className="font-medium">{CATEGORY_LABELS[category]}</span>
              <span className="flex items-center gap-2.5">
                <span className="h-3 rounded-r-[4px] bg-accent" style={{ width: `${(count / longest) * 82}%` }} aria-hidden />
                <span className="text-sm text-muted tabular-nums">{count}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Section>
  );
}

const AT_ONCE = 40;

/** What everything would sell for, for insurance, a clear-out, or out of curiosity. */
function Worth({ items }: { items: Item[] }) {
  const { notify, fail } = useToast();
  const { data: status } = useStore("status");
  const [asking, setAsking] = useState(false);
  const sum = total(items);
  const gifts = items.filter((item) => item.isGift).length;
  const paid = items.reduce((all, item) => all + item.price, 0);
  const top = items.filter((item) => valueOf(item)).sort((a, b) => middle(valueOf(b)) - middle(valueOf(a))).slice(0, 5);
  const open = items.filter((item) => !item.worth && !hasAiEstimate(item));
  if (sum.count === 0) return null;

  async function ask() {
    setAsking(true);
    let found = 0;
    try {
      for (let at = 0; at < open.length; at += AT_ONCE) {
        const answer = await api.estimateItems(open.slice(at, at + AT_ONCE).map((item) => item.id), currencyCode() || "USD");
        answer.forEach(putItem);
        found += answer.filter(hasAiEstimate).length;
      }
      notify(plural(found, "New estimates for {n} item", "New estimates for {n} items"));
    } catch (error) {
      fail(error);
    } finally {
      setAsking(false);
    }
  }

  return (
    <section className="min-w-0 lg:col-span-2">
      <h2 className="mb-2 text-2xl font-medium">{t("What your closet is worth")}</h2>
      <p className="font-display text-3xl leading-tight font-medium">{t("About {amount}", { amount: range(sum) })}</p>
      <p className="mt-2 max-w-prose text-muted">
        {plural(sum.count, "This is a rough guess at what one item would sell for used. It isn't an official appraisal.", "This is a rough guess at what {n} items would sell for used. It isn't an official appraisal.")}{paid > 0 && t(" You paid {paid} for the ones with a price.", { paid: money(paid) })}{gifts > 0 && plural(gifts, " {n} was a gift.", " {n} were gifts.")}
      </p>
      <div className="mt-4 flex flex-wrap gap-2.5">
      {status?.aiReady && open.length > 0 && (
        <Button busy={asking} icon={<Sparkles className="size-4" aria-hidden />} onClick={() => void ask()}>{asking ? t("Estimating") : t("Ask the AI helper about {n}", { n: open.length })}</Button>
      )}
      <Link href="/settings/clearout" transitionTypes={["forward"]} className={buttonClass()}><Tag className="size-4" aria-hidden /> {t("Sell or donate clothes")}</Link>
      <SpreadsheetButton />
      </div>
      <div className="mt-6"><Shelf title={t("Worth the most")} items={top} empty="" note={(item) => { const value = valueOf(item); return value ? range(value) : ""; }} /></div>
    </section>
  );
}

function Value({ items }: { items: Item[] }) {
  const priced = items.filter((item) => item.price > 0);
  const perWear = priced.filter((item) => item.wearCount > 0).sort((a, b) => a.price / a.wearCount - b.price / b.wearCount);
  const best = perWear.slice(0, 3);
  return (
    <section className="min-w-0 lg:col-span-2">
      <h2 className="mb-2 text-2xl font-medium">{t("Cost per wear")}</h2>
      {priced.length === 0 ? (
        <p className="max-w-prose text-muted">{t("Add what you paid for an item to see how much each wear has cost you.")}</p>
      ) : (
        <>
          <p className="text-muted">{plural(priced.length, "{money} across {n} item with a price.", "{money} across {n} items with a price.", { money: money(priced.reduce((sum, item) => sum + item.price, 0)) })}</p>
          {best.length > 0 && (
            <ul className="mt-4 grid gap-3 sm:grid-cols-3">
              {best.map((item) => (
                <li key={item.id} className="flex items-center gap-3">
                  <span className="stage block size-16 shrink-0 rounded-2xl p-2" style={cloth(item.primaryColor)}><Garment item={item} /></span>
                  <span className="min-w-0">
                    <span className="block text-lg font-semibold">{t("{money} a wear", { money: money(item.price / item.wearCount) })}</span>
                    <span className="block truncate text-sm text-muted">{plural(item.wearCount, "{item}, worn {n} time", "{item}, worn {n} times", { item: fullName(item) })}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
