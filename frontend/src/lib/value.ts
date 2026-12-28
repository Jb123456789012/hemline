import { currencyCode, money } from "./looks";
import { materialOf, type Material } from "./material";
import type { Item } from "./types";
import { t } from "./i18n";

export interface Value {
  low: number;
  high: number;
  /** Who says so: they do, the AI helper, or the app from its own rules of thumb. */
  by: "you" | "ai" | "app";
}

/** What ordinary ones cost new, in dollars. The first that fits counts. */
const NEW_PRICE: [RegExp, number][] = [
  [/\b(bath)?robe\b/, 40], [/pajama|nightgown/, 30],
  [/smart ?watch/, 250], [/watch/, 120], [/t-shirt|\btee\b|tank/, 20], [/dress shirt|button|oxford|linen shirt|flannel/, 40], [/\bdress (shoe|pants)/, 80], [/\bdress\b|jumpsuit|gown/, 65],
  [/puffer|parka|down jacket|wool coat|overcoat|trench/, 130], [/leather jacket|biker/, 220], [/blazer|suit|sport coat/, 120], [/jacket|coat/, 80], [/vest/, 50],
  [/boot/, 110], [/running shoe|trainer/, 90], [/sandal|slide|flip/, 40], [/sneaker|loafer|heel|shoe|flat/, 75],
  [/jeans/, 55], [/chino|trouser|slacks|dress pants|pants/, 50], [/shorts/, 30], [/legging|jogger|skirt/, 38], [/sweater|cardigan|knit|pullover/, 50], [/hoodie|sweatshirt|half.?zip|quarter.?zip/, 45],
  [/polo|blouse|henley/, 35], [/bag/, 60], [/belt|scarf|cap\b|hat|beanie|tie\b/, 25], [/sunglasses/, 40], [/necklace|bracelet|earring|ring\b/, 40],
];
const BY_CATEGORY = { top: 32, bottom: 45, outerwear: 90, shoes: 75, accessory: 30, pajamas: 30 } as const;

/** How much a brand adds to the price of an ordinary one. */
const BRANDS: [RegExp, number][] = [
  [/gucci|prada|louis vuitton|chanel|herm[eè]s|dior|balenciaga|saint laurent|\bysl\b|fendi|givenchy|bottega|burberry|versace|valentino|moncler|loewe|celine|brunello/, 9],
  [/canada goose|arc.?teryx|rag ?& ?bone|acne studios|theory|kenzo|stone island|coach|tory burch|vince\b|frame\b|allsaints|\bboss\b|hugo boss|barbour|ralph lauren purple/, 3],
  [/patagonia|the north face|north face|lululemon|ralph lauren|\bpolo\b|filson|reformation|madewell|kate spade|michael kors|lacoste|tommy bahama|vuori|ugg|dr\.? ?martens|red wing|birkenstock|\bon\b|hoka/, 1.8],
  [/nike|jordan|adidas|levi|carhartt|columbia|tommy hilfiger|calvin klein|new balance|vans|converse|under armour|j\.? ?crew|banana republic|puma|champion/, 1.2],
  [/shein|temu|h&m|primark|forever 21|old navy|walmart|george|cat ?& ?jack|goodfellow|wonder nation|fruit of the loom|gildan|hanes|amazon essentials/, 0.5],
];
const MATERIAL_ADDS: Partial<Record<Material, number>> = { cashmere: 2.6, silk: 1.8, leather: 1.6, suede: 1.4, wool: 1.3, down: 1.3 };

/** Currencies that are close enough to a dollar for a rough guess. In the others, only what they paid says something. */
const LIKE_DOLLARS = ["", "USD", "EUR", "GBP", "CAD", "AUD", "NZD", "CHF"];

function nice(amount: number): number {
  const step = amount < 20 ? 1 : amount < 100 ? 5 : amount < 500 ? 10 : 50;
  return Math.max(1, Math.round(amount / step) * step);
}

/** Second-hand clothes go for a part of what they cost new, and less the more they were worn. */
function ruleOfThumb(item: Item): Value | null {
  const name = `${item.subCategory} ${item.category}`.toLowerCase();
  let price = item.price;
  if (!price) {
    if (!LIKE_DOLLARS.includes(currencyCode())) return null;
    const material = materialOf(item);
    const brand = item.brand.toLowerCase();
    // The usual price of a leather jacket already counts the leather.
    const adds = material && !name.includes(material) ? (MATERIAL_ADDS[material] ?? 1) : 1;
    price = (NEW_PRICE.find(([kind]) => kind.test(name))?.[1] ?? BY_CATEGORY[item.category]) * ((brand && BRANDS.find(([known]) => known.test(brand))?.[1]) || 1) * adds;
  }
  const left = 0.2 + 0.25 * 0.97 ** item.wearCount;
  return { low: nice(price * left * 0.65), high: nice(price * left * 1.3), by: "app" };
}

/** What it would be worth without its stains and damage. Estimates are for things in good used condition. */
export function undamaged(item: Item): Value | null {
  if (item.worth > 0) return { low: item.worth, high: item.worth, by: "you" };
  if (hasAiEstimate(item)) return { low: item.estimateLow, high: item.estimateHigh, by: "ai" };
  return ruleOfThumb(item);
}

/** What an item is worth today: their own number first, then the AI helper's estimate, then a rule of thumb. Damage takes off a part of a guess. */
export function valueOf(item: Item): Value | null {
  const value = undamaged(item);
  const flaws = item.flaws.filter((flaw) => flaw.state === "open");
  if (!value || value.by === "you" || flaws.length === 0) return value;
  const left = flaws.some((flaw) => flaw.size === "large") ? 0.35 : 0.7;
  return { ...value, low: nice(value.low * left), high: nice(value.high * left) };
}

export const hasAiEstimate = (item: Item) => item.estimateHigh > 0 && item.estimateCurrency === (currencyCode() || "USD");

/** The middle of the range, to add up and to sort by. */
export const middle = (value: Value | null) => (value ? (value.low + value.high) / 2 : 0);

/** "$20 to $35", or one amount when both ends are the same. */
export const range = ({ low, high }: Pick<Value, "low" | "high">) => (low === high ? money(low) : t("{low} to {high}", { low: money(low), high: money(high) }));

/** Everything together. The ends of a sum are nearer to its middle than those of one item, but this stays on the safe side. */
export function total(items: Item[]): { low: number; high: number; count: number } {
  const values = items.map(valueOf).filter((value) => value !== null);
  return { low: nice(values.reduce((sum, value) => sum + value.low, 0)), high: nice(values.reduce((sum, value) => sum + value.high, 0)), count: values.length };
}
