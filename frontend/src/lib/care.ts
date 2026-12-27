import { materialOf, type Material } from "./material";
import type { Item } from "./types";

export interface Care {
  /** What the tips are for: "Cashmere", or "Sneakers" when the kind matters more than the material. */
  title: string;
  wash: string;
  dry: string;
  keep: string;
  tip?: string;
}

const KNIT = { dry: "Roll it in a towel, then dry it flat. Never hang it wet.", keep: "Fold it. Hangers stretch the shoulders." };

const MATERIAL: Record<Material, Care> = {
  cashmere: { title: "Cashmere", wash: "By hand in cool water with wool wash, after every three to five wears.", ...KNIT, tip: "Pills are normal. Take them off with a cashmere comb, and store it clean, because moths go for worn wool." },
  wool: { title: "Wool", wash: "Seldom. Air it overnight, and wash by hand or on the wool cycle, cool.", ...KNIT, tip: "Store it clean, with cedar or lavender against moths." },
  silk: { title: "Silk", wash: "By hand in cool water with a gentle detergent, or dry clean.", dry: "Out of the sun, on a towel or a padded hanger. Don't wring it.", keep: "On a padded hanger, away from light.", tip: "Let perfume and deodorant dry before you put it on. They stain silk." },
  leather: { title: "Leather", wash: "Never in the machine. Wipe it with a damp cloth.", dry: "In the air, away from heaters and sun.", keep: "On a wide hanger, with room around it. Not in plastic.", tip: "Use leather conditioner once or twice a year so it doesn't crack." },
  suede: { title: "Suede", wash: "Never in water. Brush it with a suede brush, in one direction.", dry: "If it gets wet, blot it and let it dry by itself.", keep: "In a cloth bag, away from light.", tip: "A protector spray before the first wear keeps rain and stains out." },
  "faux leather": { title: "Faux leather", wash: "Wipe it with a damp cloth and mild soap.", dry: "In the air. Heat makes it crack.", keep: "On a hanger, not folded, because creases stay." },
  velvet: { title: "Velvet", wash: "Usually dry clean. Check the label first.", dry: "Hanging, without anything pressing on it.", keep: "On a hanger, because folds crush the pile.", tip: "Steam it from the inside instead of ironing." },
  down: { title: "Down", wash: "Once or twice a season, on gentle and cool, with down detergent.", dry: "In the dryer on low with two clean tennis balls, until no clumps are left.", keep: "Hanging loose. Squashed down loses its warmth.", tip: "Leave out fabric softener." },
  fleece: { title: "Fleece", wash: "Cool and inside out, without fabric softener.", dry: "In the air, or on low.", keep: "Folded.", tip: "Never iron it. It melts." },
  linen: { title: "Linen", wash: "Cool or warm on gentle, with room in the drum.", dry: "Hang it while damp and smooth it by hand.", keep: "On a hanger.", tip: "Iron it slightly damp, or enjoy the creases." },
  denim: { title: "Denim", wash: "Seldom, cold and inside out, so the color stays.", dry: "In the air. The dryer shrinks it and wears out the stretch.", keep: "Folded or hung by the waistband.", tip: "Wash dark denim by itself the first few times." },
  viscose: { title: "Viscose", wash: "Cool, on delicate. It is weak when wet, so don't wring it.", dry: "Flat or on a hanger, never in the dryer.", keep: "On a hanger.", tip: "It can shrink in warm water." },
  satin: { title: "Satin", wash: "Cool, on delicate and in a mesh bag, or dry clean if the label says so.", dry: "On a hanger, out of the sun.", keep: "On a padded hanger.", tip: "Iron it on the inside, on low." },
  lace: { title: "Lace", wash: "By hand, or on delicate in a mesh bag.", dry: "Flat on a towel.", keep: "Folded, away from zippers and hooks." },
  corduroy: { title: "Corduroy", wash: "Cool and inside out, so the ridges stay.", dry: "In the air. Smooth the ridges while it's damp.", keep: "On a hanger.", tip: "Steam it instead of ironing it flat." },
  cotton: { title: "Cotton", wash: "Cool or warm with similar colors, inside out if it has a print.", dry: "On a line or on low. High heat shrinks it.", keep: "Fold knits, and hang shirts." },
  synthetic: { title: "Synthetics", wash: "Cool, on gentle, without fabric softener.", dry: "In the air. It dries fast, and high heat damages it.", keep: "Folded or on a hanger." },
};

/** Where what it is says more than what it is made of. */
const KIND: [RegExp, Care][] = [
  [/watch/, { title: "Watch", wash: "Wipe the case and band with a soft, dry cloth.", dry: "Dry the band after sweat or rain.", keep: "Apart from other metal, so nothing scratches it.", tip: "Take it off for the shower. Steam gets past most seals." }],
  [/sunglasses|glasses/, { title: "Glasses", wash: "Lukewarm water and a drop of dish soap.", dry: "With a microfiber cloth. Shirts and paper scratch.", keep: "In a hard case, never in a hot car." }],
  [/necklace|bracelet|earring|\bring\b|jewel/, { title: "Jewelry", wash: "Wipe it with a soft cloth after wearing.", dry: "Completely, before you put it away.", keep: "Each piece on its own, so chains don't tangle.", tip: "Put it on last, after perfume and lotion." }],
  [/\bcap\b|baseball|\bhat\b|visor/, { title: "Hats and caps", wash: "Spot clean by hand with cool, soapy water. A machine bends the brim.", dry: "In the air, over a bowl to keep its shape.", keep: "On a shelf or hook, with nothing on top." }],
  [/\bbelt\b/, { title: "Belts", wash: "Wipe it with a damp cloth.", dry: "In the air, away from heat.", keep: "Hanging or loosely rolled." }],
  [/\btie\b/, { title: "Ties", wash: "Spot clean, or take it to a dry cleaner that knows ties.", dry: "In the air.", keep: "Untie it after wearing, then hang or roll it.", tip: "Hang it in a steamy bathroom to get creases out." }],
  [/workout|running (tee|top|shirt|shorts)|legging|jogger|track (pants|jacket)|sports bra/, { title: "Activewear", wash: "Soon after wearing, cool and inside out, without fabric softener.", dry: "In the air. Heat wears out the stretch.", keep: "Folded.", tip: "Softener clogs the fabric, and then it holds on to smells." }],
  [/rain ?(jacket|coat)|windbreaker|shell/, { title: "Rainwear", wash: "Cool, on gentle, with a detergent for rainwear.", dry: "In the air. Many labels allow low heat, which helps water bead off again.", keep: "On a hanger, dry.", tip: "When water stops beading, wash in a new water repellent." }],
  [/puffer|padded|quilted/, { title: "Padded clothes", wash: "Once or twice a season, on gentle and cool.", dry: "On low with two clean tennis balls, so the filling doesn't clump.", keep: "Hanging loose, not squashed." }],
  [/blazer|suit|dress pants|overcoat|trench|tuxedo|sport coat/, { title: "Tailoring", wash: "Seldom. Brush it, air it, and dry clean it when it needs it.", dry: "On a wide hanger, in the air.", keep: "On a shaped hanger, with empty pockets.", tip: "Give it a day of rest between wears, so creases fall out." }],
  [/sweater|cardigan|pullover|knit/, { title: "Knitwear", wash: "Cool, by hand or on delicate, in a mesh bag.", ...KNIT }],
];

const SHOES: Partial<Record<Material, Care>> = {
  leather: { title: "Leather shoes", wash: "Wipe off dirt with a damp cloth, then polish or condition them.", dry: "In the air with paper inside, never on a heater.", keep: "On shoe trees, which keep their shape.", tip: "Give them a day of rest between wears." },
  suede: { title: "Suede shoes", wash: "Dry brush them. Rub marks with a suede eraser.", dry: "In the air with paper inside.", keep: "In a cloth bag, with paper inside.", tip: "Use a protector spray before the first wear." },
};
const SHOE: Care = { title: "Shoes", wash: "Brush off dirt, then use a soft brush with mild soapy water. Wash laces apart.", dry: "In the air with paper inside. Heat loosens the glue.", keep: "Somewhere dry, not stacked.", tip: "Two pairs in turn last longer than one worn every day." };

/** How to look after an item, or null when there is too little to go on. */
export function careFor(item: Item): Care | null {
  const material = materialOf(item);
  const name = item.subCategory.toLowerCase();
  if (item.category === "shoes") return (material && SHOES[material]) ?? (/dress shoe|loafer|oxford shoe|brogue/.test(name) && !material ? SHOES.leather ?? SHOE : SHOE);
  const kind = KIND.find(([pattern]) => pattern.test(name))?.[1];
  if (item.category === "accessory") {
    // A scarf is about its material, a watch isn't.
    return kind && !(/\btie\b|\bbelt\b/.test(name) && material && material in { leather: 1, suede: 1, silk: 1 }) ? kind : material ? MATERIAL[material] : null;
  }
  // Cotton and synthetics say less than what it is: running tights, or a raincoat.
  if (material && !(kind && (material === "cotton" || material === "synthetic"))) return MATERIAL[material];
  if (kind) return kind;
  return /t-shirt|\btee\b|hoodie|sweatshirt|polo|chino|tank|henley/.test(name) ? MATERIAL.cotton : null;
}
