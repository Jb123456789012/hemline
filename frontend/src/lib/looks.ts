import { later, locale, t } from "./i18n";
import { CATEGORIES, type Category, type DiaryDay, type Item, type Outfit } from "./types";

export const MOODS = [later("Relaxed"), later("Work"), later("Date Night"), later("Cozy"), later("Sharp"), later("Outdoors"), later("Workout")] as const;

export const CATEGORY_LABELS: Record<Category, string> = {
  get top() { return t("Tops"); }, get bottom() { return t("Bottoms"); }, get outerwear() { return t("Outerwear"); }, get shoes() { return t("Shoes"); }, get accessory() { return t("Accessories"); }, get pajamas() { return t("Pajamas"); },
};

// The same words as in backend/app/wardrobe.py.
const ONE_PIECE = /dress(es)?\b(?![ -](t-?shirt|shirt|blouse|top|tee|polo|sweater|vest))|jumpsuit|romper|overalls|dungarees|one[ -]piece|playsuit|catsuit|unitard|boiler ?suit|pinafore|gown/;

/** Needs nothing below it. A dress shirt is a top, and a shirt dress is a dress. */
export function isOnePiece(item: Pick<Item, "category" | "subCategory">): boolean {
  return item.category === "top" && ONE_PIECE.test(item.subCategory.toLowerCase());
}

/** What still has to be added before there is a whole outfit to wear. */
export function stillNeeded(items: Item[]): ("top" | "bottom")[] {
  if (items.some(isOnePiece)) return [];
  return (["top", "bottom"] as const).filter((category) => !items.some((item) => item.category === category));
}

// The same lists as in backend/app/pajamas.py.
const LOWER = /\b(bottoms?|pants?|shorts|trousers|joggers|leggings|sweatpants)\b/;
const UPPER = /\b(tops?|shirt|t-shirt|tee|tank|henley|camisole|cami|sweatshirt|hoodie)\b/;
const SET = /\b(sets?|two[ -]piece)\b/;

/** The category an item hangs and is laid out like. Only pajamas differ from their own. */
export function wornAs(item: Pick<Item, "category" | "subCategory">): Exclude<Category, "pajamas"> {
  if (item.category !== "pajamas") return item.category;
  const name = item.subCategory.toLowerCase();
  return LOWER.test(name) && !SET.test(name) && !/robe\b/.test(name) ? "bottom" : "top";
}

/** Whether a photo of it can be smoothed out. A top next to its bottoms has no single shape to straighten. */
export function canFlatten(item: Item): boolean {
  if (item.isBasic || item.category === "shoes" || item.category === "accessory") return false;
  const name = item.subCategory.toLowerCase();
  return item.category !== "pajamas" || (!SET.test(name) && (LOWER.test(name) || UPPER.test(name) || /robe\b|night|gown|dress|onesie|romper/.test(name)));
}

/** The pieces of a look by where they are worn. */
export function pieces(outfit: Pick<Outfit, "items">, ...categories: Category[]): Item[] {
  return categories.flatMap((category) => outfit.items.filter((item) => wornAs(item) === category));
}

/** Everything someone wore on a day, each item once. */
export function wornOn(day: DiaryDay): Item[] {
  const all = new Map([...day.looks.flatMap((look) => look.items), ...day.items].map((item) => [item.id, item]));
  return CATEGORIES.flatMap((category) => [...all.values()].filter((item) => item.category === category));
}

const CURRENCIES: Record<string, string> = {
  US: "USD", CA: "CAD", GB: "GBP", AU: "AUD", NZ: "NZD", IN: "INR", JP: "JPY", CH: "CHF", SE: "SEK", NO: "NOK", DK: "DKK", PL: "PLN", MX: "MXN", BR: "BRL",
  DE: "EUR", FR: "EUR", ES: "EUR", IT: "EUR", NL: "EUR", BE: "EUR", AT: "EUR", IE: "EUR", PT: "EUR", FI: "EUR", GR: "EUR",
};

/** The currency of where they live, such as "USD". Empty when that isn't known. */
export const currencyCode = () => CURRENCIES[new Intl.Locale(navigator.language).region ?? ""] ?? "";

/** An amount in the currency of where they live, or as a plain number when that isn't known. */
export function money(amount: number): string {
  const digits = Number.isInteger(amount) || amount >= 100 ? 0 : 2;
  const currency = currencyCode();
  return amount.toLocaleString(locale(), { minimumFractionDigits: digits, maximumFractionDigits: digits, ...(currency ? { style: "currency", currency } : {}) });
}
