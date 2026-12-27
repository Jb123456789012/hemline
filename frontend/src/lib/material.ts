import type { ClothingTags } from "./types";

type Described = Pick<ClothingTags, "category" | "subCategory" | "material" | "notes">;

/** The materials that change what something is worth or how to look after it. The first that fits counts. */
const MATERIALS = [
  ["faux leather", /\b(faux|vegan|imitation|synthetic|pu) (suede |leather)|pleather|leatherette/],
  ["cashmere", /cashmere/],
  ["suede", /suede|nubuck/],
  ["leather", /leather/],
  ["silk", /\bsilk/],
  ["velvet", /velvet/],
  ["down", /\bdown\b(?! (the|to))|duck feather|goose/],
  ["fleece", /fleece|sherpa/],
  ["wool", /wool|merino|alpaca|mohair|tweed/],
  ["linen", /linen/],
  ["denim", /denim/],
  ["viscose", /viscose|rayon|modal|lyocell|tencel|bamboo/],
  ["satin", /satin/],
  ["lace", /\blace\b(?!-?up)/],
  ["corduroy", /corduroy/],
  ["cotton", /cotton|jersey|canvas|twill|chambray|flannel|poplin/],
  ["synthetic", /polyester|nylon|spandex|elastane|acrylic|lycra|polyamide|mesh|gore-?tex|microfib/],
] as const;

export type Material = (typeof MATERIALS)[number][0];

/** Also found where it isn't the cloth: a leather patch on jeans, a wool lining, or something that only looks like it. */
const PART = /\b(\w+[ -])?(leather|suede|wool|denim|lace|silk|satin|velvet|fleece|cotton|sherpa|linen|down|cashmere)[ -](patch|patches|trim|trimmed|detail|details|lining|lined|accents?|label|collar|cuffs?|pull|logo|look|like|effect|feel)\b|\b(looks? like|imitates|no|not|without) \w+/g;

const search = (text: string): Material | null => {
  const words = text.toLowerCase().replace(PART, " ");
  return MATERIALS.find(([, pattern]) => pattern.test(words))?.[0] ?? null;
};

/** What it is made of: as they say, or from its name and description. Null when nothing says so. */
export function materialOf(item: Described): Material | null {
  if (item.material) return search(item.material);
  return search(item.subCategory) ?? search(item.notes) ?? (/\bjeans?\b/i.test(item.subCategory) ? "denim" : null);
}
