import { languageCode, t } from "./i18n";
import type { Item } from "./types";
import { colorWord, garment, word } from "./words";

/** Lower case, without accents and punctuation, so "dr. pepper" finds "Dr Pepper" and "dont" finds "Don't". */
export const plain = (text: string) =>
  text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[\u0300-\u036f'’`.]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\bgrey\b/g, "gray")
    .trim();

/** Other words people use for a category. */
const ALSO: Partial<Record<Item["category"], string>> = { pajamas: "pjs pyjamas sleepwear nightwear" };

/** The same in the language of the app, so that "blanca" and "camiseta" find a white t-shirt. */
const translated = (item: Item) =>
  languageCode() === "en" ? [] : [garment(item.subCategory || item.category, item.primaryColor), ...[item.primaryColor, ...item.secondaryColors].map(colorWord), word(item.category), word(item.material), word(item.formality), item.isGift ? t("gift") : ""];

const details = (item: Item) =>
  plain([item.category, ALSO[item.category] ?? "", item.subCategory, item.primaryColor, ...item.secondaryColors, item.brand, item.size, item.printText, item.printAbout, item.formality, item.material, item.isGift ? "gift" : "", item.giftFrom, item.notes, ...translated(item)].join(" "));

/** The start of a word, or anywhere in it from four letters on: "red" isn't in "featured", but "shirt" is in "sweatshirt". */
const has = (text: string, word: string) => ` ${text}`.includes(` ${word}`) || (word.length > 3 && text.includes(word));

/** Whether two words are the same but for one typing mistake: a wrong, missing, extra or swapped letter. */
function slip(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let start = 0;
  while (start < a.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < Math.min(a.length, b.length) - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  const [restA, restB] = [a.slice(start, a.length - end), b.slice(start, b.length - end)];
  return Math.max(restA.length, restB.length) < 2 || (restA.length === 2 && restA === [...restB].reverse().join(""));
}

/** Close enough: a typing mistake in a longer word, or words written together. */
const nearly = (text: string, word: string) =>
  has(text, word) || (word.length > 3 && (text.replaceAll(" ", "").includes(word) || text.split(" ").some((other) => slip(other, word))));

/** The items with every word somewhere in their details. If there are none, the ones that come close. */
export function find(items: Item[], search: string): Item[] {
  const words = plain(search).split(" ").filter(Boolean);
  if (words.length === 0) return items;
  const texts = new Map(items.map((item) => [item, details(item)]));
  const matching = (match: typeof has) => items.filter((item) => words.every((word) => match(texts.get(item) ?? "", word)));
  const exact = matching(has);
  return exact.length > 0 ? exact : matching(nearly);
}
