import type { Category, Item, Outfit } from "./types";

export const MOODS = ["Relaxed", "Work", "Date Night", "Cozy", "Sharp", "Outdoors", "Workout"] as const;

export const CATEGORY_LABELS: Record<Category, string> = {
  top: "Tops", bottom: "Bottoms", outerwear: "Outerwear", shoes: "Shoes", accessory: "Accessories",
};

/** Needs nothing below it. A dress shirt is a top, not a dress. */
export function isOnePiece(item: Pick<Item, "category" | "subCategory">): boolean {
  const name = item.subCategory.toLowerCase();
  return item.category === "top" && !name.includes("shirt") && /dress|jumpsuit|romper|overalls|one-piece|playsuit|gown/.test(name);
}

/** What still has to be added before there is a whole outfit to wear. */
export function stillNeeded(items: Item[]): ("top" | "bottom")[] {
  if (items.some(isOnePiece)) return [];
  return (["top", "bottom"] as const).filter((category) => !items.some((item) => item.category === category));
}

/** The pieces of a look by where they are worn. */
export function pieces(outfit: Pick<Outfit, "items">, ...categories: Category[]): Item[] {
  return categories.flatMap((category) => outfit.items.filter((item) => item.category === category));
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
  return amount.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits, ...(currency ? { style: "currency", currency } : {}) });
}
