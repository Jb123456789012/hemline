import type { CSSProperties } from "react";
import { backdrop, sentenceCase, titleCase } from "@/lib/format";
import { languageCode } from "@/lib/i18n";
import { pieces } from "@/lib/looks";
import { plain } from "@/lib/search";
import type { ClothingTags, Item, Outfit } from "@/lib/types";
import { garment } from "@/lib/words";
import { Picture } from "./picture";

type Named = Pick<ClothingTags, "category" | "subCategory" | "brand" | "printText">;

/** The words on an item, short enough for its name. Nothing when they only repeat the brand, which stands below the name. */
function printed({ printText, brand }: Named): string {
  if (plain(printText) === plain(brand)) return "";
  if (printText.length <= 26) return printText;
  return `${printText.slice(0, 25).replace(/\s+\S*$/, "")}…`;
}

const kind = (item: Named) => item.subCategory || item.category;

/** For the start of a line: "Oxford Shirt" in English, where names have capitals, and "Camisa Oxford" elsewhere. */
const headed = (item: Named, color = "") =>
  languageCode() === "en" ? garment(titleCase(kind(item)), titleCase(color.trim()), printed(item)) : sentenceCase(garment(kind(item), color, printed(item)));

/** "Oxford Shirt", or "“Dr Pepper” T-Shirt" for something with words on it. */
export const itemName = (item: Named) => headed(item);

/** The same inside a sentence: "“Dr Pepper” t-shirt". */
export const nameInText = (item: Named) => garment(kind(item).toLowerCase(), "", printed(item));

/** "White T-Shirt", for where two of a kind stand in one list. */
export const fullName = (item: Item) => headed(item, item.primaryColor);

/** Inside a sentence: "green puffer jacket". */
export const colorName = (item: Item) => garment(kind(item).toLowerCase(), item.primaryColor.toLowerCase(), printed(item));

/** Sets the color of a .stage. */
export const cloth = (color: string) => ({ "--cloth": backdrop(color) }) as CSSProperties;

/** A look takes its color from its most visible piece. */
export function lookColor(outfit: Pick<Outfit, "items">): string {
  return pieces(outfit, "top", "outerwear", "bottom", "shoes", "accessory")[0]?.primaryColor ?? "";
}

/** An item about as large as every other one. With `tight` it fills the room it gets, for looks, where the layout sets the sizes. */
export function Garment({ item, className = "", tight = false }: { item: Item; className?: string; tight?: boolean }) {
  return <Picture src={tight ? item.thumbUrl : item.evenUrl} alt="" draggable={false} className={`garment size-full object-contain ${className}`} />;
}
