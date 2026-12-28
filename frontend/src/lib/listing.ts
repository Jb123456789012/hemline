import { fullName } from "@/components/garment";
import { CONDITIONS, flawText, openFlaws } from "./condition";
import { sentenceCase } from "./format";
import { languageCode, t } from "./i18n";
import type { Item } from "./types";
import { middle, valueOf } from "./value";
import { word } from "./words";

/** Where people sell clothes, with the page that starts a listing. */
export const MARKETS = [
  { name: "eBay", url: "https://www.ebay.com/sl/sell" },
  { name: "Facebook", url: "https://www.facebook.com/marketplace/create/item" },
  { name: "Poshmark", url: "https://poshmark.com/create-listing" },
  { name: "Vinted", url: "https://www.vinted.com/items/new" },
] as const;

const TITLE_MAX = 80;
const REPAIRS = ["hole", "tear", "seam", "fastener", "sole"];

/** "Levi's Navy Slim Jeans, Size 32x30". What doesn't fit is left off, from the end. */
export function listingTitle(item: Item): string {
  const name = fullName(item);
  const brand = item.brand && !name.toLowerCase().includes(item.brand.toLowerCase()) ? `${item.brand} ` : "";
  const title = languageCode() === "en" || !brand ? `${brand}${name}` : `${name} ${brand.trim()}`;
  const size = item.size ? t(", Size {size}", { size: item.size }) : "";
  return title.length + size.length <= TITLE_MAX ? title + size : title.slice(0, TITLE_MAX - size.length).trim() + size;
}

/** Only what a buyer should know: nothing about who gave it, what it cost or the notes. */
export function listingText(item: Item): string {
  const flaws = openFlaws(item);
  const repaired = item.flaws.filter((flaw) => flaw.state === "fixed" && REPAIRS.includes(flaw.kind));
  const state = [
    item.condition && t("Condition: {condition}.", { condition: CONDITIONS[item.condition].toLowerCase() }),
    ...flaws.map((flaw) => `${flawText(flaw)}.`),
    ...repaired.map((flaw) => t("Repaired: {flaw}.", { flaw: flawText(flaw).toLowerCase() })),
    item.checkedOn && flaws.length === 0 && t("No stains or damage that I could find."),
  ].filter(Boolean).join(" ");
  return [
    `${listingTitle(item)}.`,
    item.material && t("Material: {material}.", { material: word(item.material) }),
    item.printAbout && t("On it: {picture}.", { picture: item.printAbout }),
    state && sentenceCase(state),
  ].filter(Boolean).join("\n");
}

/** A round price to start with. */
export function startPrice(item: Item): number {
  const guess = middle(valueOf(item));
  return item.asking || (guess < 20 ? Math.round(guess) : Math.round(guess / 5) * 5);
}
