import { groupOf } from "./clothes";
import { swatch } from "./format";
import { later } from "./i18n";
import { wornAs } from "./looks";
import type { Item } from "./types";

type Named = Pick<Item, "category" | "subCategory">;

const HAT = /\b(hat|cap|beanie|beret|visor|fedora|headband)\b/;
export const isHat = (item: Named) => item.category === "accessory" && HAT.test(item.subCategory.toLowerCase());

/** Stands on a shelf instead of hanging from the rail. */
export const stands = (item: Named) => item.category === "shoes" || item.category === "accessory";

/** What the closet is sorted by, in this order. The first one that matches an item is its kind. */
const KINDS: [name: string, where: ReturnType<typeof wornAs>[], words: RegExp][] = [
  [later("Sweaters"), ["top", "outerwear"], /sweater|cardigan|pullover|jumper|knit/],
  [later("Hoodies"), ["top"], /hoodie|sweatshirt|fleece/],
  [later("Tank tops"), ["top"], /\btank|cami/],
  [later("Polos"), ["top"], /\bpolo\b/],
  [later("Long sleeves"), ["top"], /long[ -]sleeve/],
  [later("T-shirts"), ["top"], /t-shirt|\btee\b/],
  [later("Shirts"), ["top"], /shirt|blouse|henley|flannel|button/],
  [later("Coats"), ["outerwear"], /coat|parka/],
  [later("Shorts"), ["bottom"], /shorts/],
  [later("Skirts"), ["bottom"], /skirt/],
  [later("Jeans"), ["bottom"], /jean/],
  [later("Sweatpants"), ["bottom"], /sweatpant|jogger|track/],
  [later("Leggings"), ["bottom"], /legging/],
];

/** From left to right on the rail. */
const ORDER: string[] = [
  later("Dresses and bodysuits"), later("Tank tops"), later("T-shirts"), later("Polos"), later("Shirts"), later("Long sleeves"), later("Other tops"), later("Hoodies"), later("Sweaters"), later("Jackets"), later("Coats"),
  later("Shorts"), later("Skirts"), later("Jeans"), later("Pants"), later("Leggings"), later("Sweatpants"), later("Pajamas"), later("Hats"), later("Accessories"), later("Shoes"),
];
const REST = { top: later("Other tops"), outerwear: later("Jackets"), bottom: later("Pants"), shoes: later("Shoes"), accessory: later("Accessories") };

/** The kind of clothes an item hangs with, such as "T-shirts". Say it with t(). */
export function kindOf(item: Named): string {
  if (item.category === "pajamas") return later("Pajamas");
  if (groupOf(item) === "dress") return later("Dresses and bodysuits");
  if (isHat(item)) return later("Hats");
  const name = item.subCategory.toLowerCase();
  const where = wornAs(item);
  return KINDS.find(([, places, words]) => places.includes(where) && words.test(name))?.[0] ?? REST[where];
}

/** A place for a color: white, earth colors, the rainbow, and then gray to black. */
function shade(color: string): number {
  const hex = swatch(color);
  if (!hex) return 900;
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255) as [number, number, number];
  const [high, low] = [Math.max(r, g, b), Math.min(r, g, b)];
  const [light, range] = [(high + low) / 2, high - low];
  if (light > 0.9) return 1 - light;
  if (range < 0.1) return 800 - light * 100;
  const turn = high === r ? ((g - b) / range + 6) % 6 : high === g ? (b - r) / range + 2 : (r - g) / range + 4;
  if (turn > 0.3 && turn < 1 && range < 0.36) return 100 - light * 50;
  return 200 + Math.round(turn * 2) * 40 + (1 - light) * 30;
}

/** Sorted the way people sort a closet: by kind, and then by color. */
export function railOrder<T extends Item>(items: T[]): T[] {
  const place = new Map(items.map((item) => [item.id, ORDER.indexOf(kindOf(item)) * 1000 + shade(item.primaryColor)]));
  return [...items].sort((a, b) => (place.get(a.id) ?? 0) - (place.get(b.id) ?? 0) || a.primaryColor.localeCompare(b.primaryColor) || a.id - b.id);
}

/** Where the rail starts: with clothes on both sides, when there are enough. */
export const railStart = (count: number) => Math.min(5, Math.max(0, Math.floor((count - 1) / 2)));

/** How much a fabric moves, from 0 to 1. */
export function softness(item: Named): number {
  if (stands(item)) return 0;
  const name = item.subCategory.toLowerCase();
  if (/dress|gown|skirt|blouse|silk|satin|robe/.test(name)) return 1;
  if (/jean|denim|leather|blazer/.test(name)) return 0.35;
  if (/puffer|down|parka|coat/.test(name)) return 0.3;
  if (item.category === "outerwear" || /hoodie|sweat|fleece|sweater/.test(name)) return 0.55;
  return 0.85;
}
