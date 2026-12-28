import { t } from "./i18n";
import { CATEGORY_LABELS, isOnePiece } from "./looks";
import { CATEGORIES, type Category, type ClothingTags, type Formality, type Season } from "./types";

/**
 * The groups people see clothes in, everywhere in the app. Dresses and bodysuits have one of their own. They are kept
 * as tops with a name that tells them apart, because that's where they are worn. So count and list by this, not by category.
 */
export type Group = Category | "dress";
export const GROUPS: Group[] = CATEGORIES.flatMap((category): Group[] => (category === "bottom" ? ["bottom", "dress"] : [category]));
/** On top of the other labels, which are looked up each time because the language can change. */
export const GROUP_LABELS: Record<Group, string> = Object.create(CATEGORY_LABELS, { dress: { get: () => t("Dresses and bodysuits") } });

export const categoryOf = (group: Group): Category => (group === "dress" ? "top" : group);

export function groupOf(item: Pick<ClothingTags, "category" | "subCategory">): Group {
  return isOnePiece(item) || (item.category === "top" && /body ?suit|leotard/i.test(item.subCategory)) ? "dress" : item.category;
}

/** The name to keep for something from a group. "Maxi" alone would pass for a top. */
export function nameIn(group: Group, name: string): string {
  const typed = name.trim();
  return group !== "dress" || groupOf({ category: "top", subCategory: typed }) === "dress" || /dress/i.test(typed) ? typed : `${typed} dress`.trim();
}

/** A kind of clothing people know by name, with what is usually true of it. */
export interface Kind {
  name: string;
  warmth: number;
  season: Season[];
  formality: Formality;
}

const YEAR: Season[] = ["spring", "summer", "fall", "winter"];
const WARM: Season[] = ["spring", "summer"];
const COLD: Season[] = ["fall", "winter"];
const MILD: Season[] = ["spring", "fall"];
const NOT_SUMMER: Season[] = ["spring", "fall", "winter"];

const kind = (name: string, warmth: number, season: Season[], formality: Formality = "casual"): Kind => ({ name, warmth, season, formality });

export const KINDS: Record<Group, Kind[]> = {
  top: [
    kind("t-shirt", 1, YEAR), kind("long-sleeve t-shirt", 2, NOT_SUMMER), kind("button-up shirt", 2, YEAR, "smart-casual"), kind("polo", 1, WARM, "smart-casual"),
    kind("blouse", 2, YEAR, "smart-casual"), kind("tank top", 1, ["summer"]), kind("sweater", 4, COLD), kind("hoodie", 4, NOT_SUMMER),
    kind("workout top", 1, YEAR, "athletic"),
  ],
  dress: [
    kind("dress", 1, WARM, "smart-casual"), kind("maxi dress", 2, WARM, "smart-casual"), kind("jumpsuit", 2, YEAR, "smart-casual"), kind("romper", 1, WARM),
    kind("overalls", 3, YEAR), kind("bodysuit", 1, YEAR),
  ],
  bottom: [
    kind("jeans", 3, YEAR), kind("chinos", 2, YEAR, "smart-casual"), kind("dress pants", 2, YEAR, "formal"), kind("shorts", 1, WARM), kind("skirt", 1, WARM, "smart-casual"),
    kind("leggings", 2, YEAR, "athletic"), kind("joggers", 3, NOT_SUMMER), kind("workout shorts", 1, WARM, "athletic"),
  ],
  outerwear: [
    kind("denim jacket", 3, MILD), kind("blazer", 3, YEAR, "formal"), kind("cardigan", 3, NOT_SUMMER, "smart-casual"), kind("leather jacket", 3, MILD), kind("rain jacket", 3, NOT_SUMMER),
    kind("puffer jacket", 5, ["winter"]), kind("wool coat", 5, COLD, "smart-casual"), kind("vest", 3, MILD),
  ],
  shoes: [
    kind("sneakers", 2, YEAR), kind("running shoes", 2, YEAR, "athletic"), kind("boots", 4, COLD), kind("loafers", 2, YEAR, "smart-casual"), kind("dress shoes", 2, YEAR, "formal"),
    kind("heels", 2, YEAR, "formal"), kind("sandals", 1, ["summer"]),
  ],
  accessory: [
    kind("watch", 1, YEAR), kind("belt", 1, YEAR), kind("cap", 1, WARM), kind("beanie", 4, COLD), kind("scarf", 4, COLD), kind("bag", 1, YEAR), kind("sunglasses", 1, WARM),
    kind("necklace", 1, YEAR), kind("tie", 1, YEAR, "formal"),
  ],
  pajamas: [
    kind("pajama set", 3, YEAR), kind("pajama top", 3, YEAR), kind("pajama bottoms", 3, YEAR), kind("pajama shorts", 1, WARM), kind("nightgown", 2, YEAR), kind("robe", 4, NOT_SUMMER),
  ],
};

/** The colors most clothes come in, dark to light within each group. */
export const COLORS = [
  "black", "charcoal", "gray", "white", "cream", "beige", "tan", "brown", "navy", "blue", "light blue", "green", "olive", "burgundy", "red", "pink", "orange", "yellow", "purple",
] as const;

export const EMPTY_TAGS: ClothingTags = {
  category: "top",
  subCategory: "",
  primaryColor: "",
  secondaryColors: [],
  brand: "",
  size: "",
  printText: "",
  printAbout: "",
  season: [],
  warmthScore: 3,
  formality: "casual",
  notes: "",
  price: 0,
  material: "",
  isGift: false,
  giftFrom: "",
  worth: 0,
};

/** The details that follow from what something is. */
export const fromKind = ({ name, warmth, season, formality }: Kind): Partial<ClothingTags> => ({ subCategory: name, warmthScore: warmth, season, formality });
