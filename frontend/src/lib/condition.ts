import { fromKey, isPlural, itOrThem, listed, monthName, sentenceCase } from "./format";
import { t } from "./i18n";
import { materialOf } from "./material";
import type { Condition, Flaw, FlawKind, Item, Leaving, Plenty } from "./types";
import { middle, undamaged } from "./value";

const DAY = 86_400_000;

export const FLAWS: Record<FlawKind, string> = {
  get stain() { return t("Stain"); }, get yellowing() { return t("Sweat marks"); }, get hole() { return t("Hole"); }, get tear() { return t("Rip"); }, get seam() { return t("Loose seam"); }, get fastener() { return t("Button or zipper"); }, get pilling() { return t("Pilling"); },
  get fading() { return t("Fading"); }, get stretched() { return t("Stretched out"); }, get scuff() { return t("Scuffs"); }, get sole() { return t("Worn sole"); }, get other() { return t("Something else"); },
};
export const CONDITIONS: Record<Exclude<Condition, "">, string> = { get excellent() { return t("Excellent"); }, get good() { return t("Good"); }, get fair() { return t("Fair"); } };
export const LEAVING: Record<Exclude<Leaving, "">, { list: string; button: string; done: string }> = {
  sell: { get list() { return t("To sell"); }, get button() { return t("Sell it"); }, get done() { return t("Sold"); } },
  donate: { get list() { return t("To donate"); }, get button() { return t("Donate it"); }, get done() { return t("Donated"); } },
  recycle: { get list() { return t("To recycle"); }, get button() { return t("Recycle it"); }, get done() { return t("Recycled"); } },
};

export const openFlaws = (item: Pick<Item, "flaws">) => item.flaws.filter((flaw) => flaw.state === "open");

// Whole texts, because "small" depends on the word next to it in many languages.
const SIZED: Partial<Record<FlawKind, string[]>> = {
  get stain() { return [t("small stain"), t("large stain")]; }, get hole() { return [t("small hole"), t("large hole")]; },
  get tear() { return [t("small rip"), t("large rip")]; }, get seam() { return [t("small loose seam"), t("large loose seam")]; },
};

/** "Small stain, left cuff" */
export function flawText({ kind, where, size }: Flaw): string {
  const name = kind === "fastener" ? t("broken or missing button or zipper") : kind === "other" ? t("flaw") : FLAWS[kind].toLowerCase();
  const sized = SIZED[kind]?.[size === "small" ? 0 : 1] ?? name;
  return sentenceCase(where ? `${sized}, ${where}` : sized);
}

const DELICATE = ["silk", "wool", "cashmere", "velvet", "lace", "viscose", "satin"];
const SKIN = ["leather", "suede", "faux leather"];

/** What to do about one flaw. */
export function fixFor(item: Item, { kind, size }: Flaw): string {
  const material = materialOf(item) ?? "";
  const shoes = item.category === "shoes";
  const cobbler = shoes || SKIN.includes(material);
  switch (kind) {
    case "stain":
      if (material === "suede") return t("Let it dry, then rub it gently with a suede eraser. Don't use water. A shoe repair shop or leather cleaner can help if it stays.");
      if (SKIN.includes(material)) return t("Wipe it with a damp cloth and a little mild soap, then let it air dry. Don't soak it.");
      if (shoes) return t("Scrub it gently with a soft brush and mild soapy water, then let them air dry.");
      if (DELICATE.includes(material)) return t("Dab it with cool water, without rubbing. If it stays, take it to a dry cleaner and tell them what caused it, if you know.");
      return t("Rub in a little liquid laundry detergent, wait 15 minutes and wash as the label says. Check that it's gone before you use the dryer, because heat can set a stain.");
    case "yellowing":
      if (cobbler || DELICATE.includes(material)) return t("Take it to a dry cleaner. Home remedies can damage this material.");
      return t("Soak it in cool water with oxygen bleach, following the pack, then wash it. Don't use chlorine bleach, which can make sweat marks darker.");
    case "hole":
    case "tear":
      if (cobbler) return t("A shoe or leather repair shop can patch this.");
      if (size === "large") return t("This needs a patch or a tailor. Ask for the price first.");
      if (["wool", "cashmere"].includes(material) || /sweater|cardigan|knit/.test(item.subCategory)) return t("Darn it with matching yarn soon, before it runs further. Some tailors do this too.");
      return t("Sew it closed by hand from the inside, or iron a patch on the back if the label allows ironing.");
    case "seam":
      return cobbler ? t("A shoe or leather repair shop can stitch this again.") : t("Sew along the old stitching line. It's a quick job for a tailor too.");
    case "fastener":
      return t("Look for a spare button on the inside label or seam. A tailor can replace a button or a zipper.");
    case "pilling":
      return t("Use a fabric shaver or a sweater comb on a flat surface. Then it will look much newer.");
    case "fading":
      return t("Fabric dye can bring back cotton, linen or denim in one color. From now on, wash it cold and inside out.");
    case "stretched":
      return t("Wash it as the label says, press it back into shape while it's damp and dry it flat. It may not go back completely.");
    case "scuff":
      return material === "suede" ? t("Brush it with a suede brush.") : t("Clean it, then use a matching polish or cream. Let it dry and buff it with a soft cloth.");
    case "sole":
      return t("A shoe repair shop can glue or replace a sole. Ask for the price first, because it's mostly worth it for good shoes.");
    default:
      return t("Have a close look at it before you decide what to do.");
  }
}

export interface Advice {
  /** What to do: get it in order, wear it as it is, or let it go. */
  action: "fix" | "wear" | "sell" | "donate" | "recycle";
  title: string;
  why: string;
}

/** From here on, a repair by a professional usually costs less than the item is worth. */
const WORTH_REPAIRING = 60;
const WORTH_SELLING = 15;
export const YEAR = 365;
/** Soon enough when they own several like it. */
const HALF_A_YEAR = 180;

/** The last time they wore it, as far as anyone knows. */
const lastSeen = (item: Item) => (item.lastWornAt ? new Date(item.lastWornAt) : item.idleSince ? fromKey(item.idleSince) : new Date(item.createdAt));

/** For how many days they haven't worn it. */
export const idleDays = (item: Item) => Math.floor((Date.now() - lastSeen(item).getTime()) / DAY);

const isKept = (item: Item) => item.keptOn !== "" && Date.now() - fromKey(item.keptOn).getTime() < YEAR * DAY;

/** Worth pointing out: still in the closet for no reason they gave. */
export const unwornForAYear = (item: Item) => !item.leaving && item.category !== "pajamas" && !isKept(item) && idleDays(item) >= YEAR;

/** After "You haven't worn it": "since March", "in over a year" or "since you added it in October". */
export function notWorn(item: Item): string {
  if (item.lastWornAt) return t("since {month}", { month: monthName(lastSeen(item)) });
  return item.idleSince ? t("in over a year") : t("since you added {it} in {month}", { it: itOrThem(item), month: monthName(lastSeen(item)) });
}

/** What makes sense for an item, going by its damage, what it's worth, how it fits and how long it hasn't been worn. Null when there is nothing to do. `plenty` are the groups of clothes that do the same job. */
export function adviceFor(item: Item, plenty: Plenty[] = []): Advice | null {
  const flaws = openFlaws(item);
  const worth = middle(undamaged(item));
  const kept = isKept(item);
  if (flaws.length > 0 && worth < WORTH_REPAIRING && unwornForAYear(item)) {
    return { action: "recycle", title: t("You could recycle {it}", { it: itOrThem(item) }), why: t("You haven't worn {it} {since}, and most places won't take clothes with stains or damage.", { it: itOrThem(item), since: notWorn(item) }) };
  }
  if (flaws.length > 0) {
    const large = flaws.filter((flaw) => flaw.size === "large");
    if (large.length === 0) {
      if (flaws.every(({ kind }) => ["fading", "stretched", "other"].includes(kind))) return { action: "wear", title: t("Fine to keep wearing"), why: t("It shows some wear, but nothing that needs a repair.") };
      return { action: "fix", title: t("Worth fixing"), why: t("This is small enough to fix at home.") };
    }
    if (large.every(({ kind }) => kind === "stain" || kind === "yellowing")) return { action: "fix", title: t("Try to clean it first"), why: t("If the stain doesn't come out, recycle it. Most places won't take stained clothes.") };
    if (large.every(({ kind }) => ["seam", "fastener", "pilling", "scuff"].includes(kind))) return { action: "fix", title: t("Worth fixing"), why: t("This can usually be fixed without spending much.") };
    if (worth >= WORTH_REPAIRING && large.every(({ kind }) => !["fading", "other"].includes(kind))) return { action: "fix", title: t("Ask what a repair costs"), why: t("It's worth enough that a repair can make sense.") };
    if (kept) return null;
    return { action: "recycle", title: t("Time to let it go"), why: t("A repair would probably cost more than it's worth, and most places won't take damaged clothes. Cut it up for cleaning cloths, or take it to a textile recycling bin.") };
  }
  if (kept) return null;
  const idle = item.category === "pajamas" ? 0 : idleDays(item);
  const alike = plenty.find((group) => group.itemIds.includes(item.id));
  const why = item.fit === "no" ? isPlural(item) ? t("They don't fit you right now") : t("It doesn't fit you right now")
    : alike && idle >= HALF_A_YEAR ? t("You haven't worn {it} {since} and you own {n} {name}", { it: itOrThem(item), since: notWorn(item), n: alike.itemIds.length, name: alike.name })
    : idle >= YEAR ? t("You haven't worn {it} {since}", { it: itOrThem(item), since: notWorn(item) }) : "";
  if (!why) return null;
  return worth >= WORTH_SELLING
    ? { action: "sell", title: t("You could sell {it}", { it: itOrThem(item) }), why: `${why}. ${isPlural(item) ? t("They should still be worth something.") : t("It should still be worth something.")}` }
    : { action: "donate", title: t("You could donate {it}", { it: itOrThem(item) }), why: `${why}. ${isPlural(item) ? t("They probably wouldn't sell for much.") : t("It probably wouldn't sell for much.")}` };
}

/** What to know before it goes where they want it to go, or nothing. */
export function warningFor(item: Item): string {
  const flaws = openFlaws(item);
  if (flaws.length === 0) return "";
  if (item.leaving === "donate") return t("Most places only take clean clothes without damage. Fix it first, or ask them.");
  if (item.leaving === "sell") return t("Your listing mentions this: {flaws}.", { flaws: listed(flaws.map((flaw) => flawText(flaw).toLowerCase())) });
  return "";
}
