import type { CSSProperties } from "react";
import { backdrop, titleCase } from "@/lib/format";
import { pieces } from "@/lib/looks";
import { plain } from "@/lib/search";
import type { ClothingTags, Item, Outfit } from "@/lib/types";
import { Picture } from "./picture";

type Named = Pick<ClothingTags, "category" | "subCategory" | "brand" | "printText">;

/** The words on an item, short enough for its name. Nothing when they only repeat the brand, which stands below the name. */
function printed({ printText, brand }: Named): string {
  if (plain(printText) === plain(brand)) return "";
  if (printText.length <= 26) return printText;
  return `${printText.slice(0, 25).replace(/\s+\S*$/, "")}…`;
}

function named(item: Named, kind: string): string {
  const words = printed(item);
  return words ? `“${words}” ${kind.replace(/^graphic /i, "")}` : kind;
}

/** "Oxford Shirt", or "“Dr Pepper” T-Shirt" for something with words on it. */
export const itemName = (item: Named) => named(item, titleCase(item.subCategory || item.category));

/** The same inside a sentence: "“Dr Pepper” t-shirt". */
export const nameInText = (item: Named) => named(item, (item.subCategory || item.category).toLowerCase());

/** "White T-Shirt", for where two of a kind stand in one list. */
export function fullName(item: Item): string {
  const color = titleCase(item.primaryColor.trim());
  const name = itemName(item);
  return !color || name.toLowerCase().includes(color.toLowerCase()) ? name : `${color} ${name}`;
}

/** Inside a sentence: "green puffer jacket". */
export function colorName(item: Item): string {
  const color = item.primaryColor.trim().toLowerCase();
  const name = nameInText(item);
  return !color || name.includes(color) ? name : `${color} ${name}`;
}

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
