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

const KNIT = { dry: "Roll it in a towel to press out the water, then dry it flat. Don't hang it wet.", keep: "Fold it. Hangers can stretch the shoulders." };

const MATERIAL: Record<Material, Care> = {
  cashmere: { title: "Cashmere", wash: "Wash by hand in cool water with wool detergent, every three to five wears.", ...KNIT, tip: "Pilling is normal. Use a cashmere comb to remove it. Wash it before you store it, because moths like worn wool." },
  wool: { title: "Wool", wash: "Wool rarely needs washing. Air it out overnight, or wash it cool by hand or on the wool cycle.", ...KNIT, tip: "Store it clean, with cedar or lavender to keep moths away." },
  silk: { title: "Silk", wash: "Wash by hand in cool water with a gentle detergent, or have it dry cleaned.", dry: "Lay it on a towel or use a padded hanger, out of the sun. Don't wring it.", keep: "Use a padded hanger and keep it out of the light.", tip: "Let perfume and deodorant dry before you put it on. They can stain silk." },
  leather: { title: "Leather", wash: "Don't machine wash it. Wipe it with a damp cloth.", dry: "Let it air dry, away from heaters and sun.", keep: "Use a wide hanger and give it some space. Don't store it in plastic.", tip: "Use leather conditioner once or twice a year to keep it from cracking." },
  suede: { title: "Suede", wash: "Don't use water. Brush it in one direction with a suede brush.", dry: "If it gets wet, blot it and let it air dry.", keep: "Keep it in a cloth bag, out of the light.", tip: "Use a protector spray before you first wear it, to help with rain and stains." },
  "faux leather": { title: "Faux leather", wash: "Wipe it with a damp cloth and mild soap.", dry: "Let it air dry. Heat can crack it.", keep: "Hang it up. Creases from folding don't come out." },
  velvet: { title: "Velvet", wash: "Velvet usually needs dry cleaning. Check the label first.", dry: "Hang it up, with nothing pressing against it.", keep: "Hang it up. Folding leaves marks.", tip: "Steam it from the inside instead of ironing it." },
  down: { title: "Down", wash: "Wash once or twice a season on a cool, gentle cycle with down detergent.", dry: "Tumble dry on low with two clean tennis balls until there are no clumps.", keep: "Hang it loosely. Down that stays squashed is less warm.", tip: "Don't use fabric softener." },
  fleece: { title: "Fleece", wash: "Wash cool and inside out, without fabric softener.", dry: "Air dry, or tumble dry on low.", keep: "Fold it.", tip: "Don't iron it. It can melt." },
  linen: { title: "Linen", wash: "Wash cool or warm on a gentle cycle. Don't overfill the machine.", dry: "Hang it up damp and smooth it out by hand.", keep: "Hang it up.", tip: "Iron it while it's still a little damp." },
  denim: { title: "Denim", wash: "Wash it cold and inside out, and not too often, so it keeps its color.", dry: "Air dry. The dryer can shrink it and wear out the stretch.", keep: "Fold it, or hang it by the waistband.", tip: "Wash dark denim separately the first few times." },
  viscose: { title: "Viscose", wash: "Wash cool on a delicate cycle. Don't wring it, because it's weak when wet.", dry: "Dry it flat or on a hanger. Don't use the dryer.", keep: "Hang it up.", tip: "It can shrink in warm water." },
  satin: { title: "Satin", wash: "Wash cool on a delicate cycle in a mesh bag, or dry clean if the label says so.", dry: "Hang it up, out of the sun.", keep: "Use a padded hanger.", tip: "Iron it inside out on low." },
  lace: { title: "Lace", wash: "Wash by hand, or in a mesh bag on a delicate cycle.", dry: "Dry it flat on a towel.", keep: "Fold it, and keep it away from zippers and hooks." },
  corduroy: { title: "Corduroy", wash: "Wash cool and inside out to protect the ridges.", dry: "Air dry, and smooth out the ridges while it's damp.", keep: "Hang it up.", tip: "Steam it. Ironing can flatten the ridges." },
  cotton: { title: "Cotton", wash: "Wash cool or warm with similar colors. Turn prints inside out.", dry: "Hang it to dry, or tumble dry on low. High heat can shrink it.", keep: "Fold T-shirts and knits. Hang shirts." },
  synthetic: { title: "Synthetics", wash: "Wash cool on a gentle cycle, without fabric softener.", dry: "Air dry. It dries fast, and high heat can damage it.", keep: "Fold it or hang it up." },
};

/** Where what it is says more than what it is made of. */
const KIND: [RegExp, Care][] = [
  [/watch/, { title: "Watches", wash: "Wipe the case and band with a soft, dry cloth.", dry: "Dry the band after sweat or rain.", keep: "Keep it away from other metal so it doesn't get scratched.", tip: "Take it off before you shower. Steam can get past most seals." }],
  [/sunglasses|glasses/, { title: "Glasses", wash: "Use lukewarm water and a drop of dish soap.", dry: "Use a microfiber cloth. Shirts and paper towels can scratch.", keep: "Keep them in a hard case, and don't leave them in a hot car." }],
  [/necklace|bracelet|earring|\bring\b|jewel/, { title: "Jewelry", wash: "Wipe it with a soft cloth after you wear it.", dry: "Make sure it's completely dry before you put it away.", keep: "Store each one separately so chains don't tangle.", tip: "Put it on last, after perfume and lotion." }],
  [/\bcap\b|baseball|\bhat\b|visor/, { title: "Hats and caps", wash: "Spot clean by hand with cool, soapy water. A washing machine can bend the brim.", dry: "Air dry it over a bowl to keep its shape.", keep: "Keep it on a shelf or hook, with nothing on top." }],
  [/\bbelt\b/, { title: "Belts", wash: "Wipe it with a damp cloth.", dry: "Let it air dry, away from heat.", keep: "Hang it up or roll it loosely." }],
  [/\btie\b/, { title: "Ties", wash: "Spot clean it, or take it to a dry cleaner who does ties.", dry: "Let it air dry.", keep: "Untie it after you wear it, then hang it up or roll it.", tip: "Hang it in a steamy bathroom to get creases out." }],
  [/workout|running (tee|top|shirt|shorts)|legging|jogger|track (pants|jacket)|sports bra/, { title: "Activewear", wash: "Wash it soon after you wear it, cool and inside out, without fabric softener.", dry: "Air dry. Heat wears out the stretch.", keep: "Fold it.", tip: "Fabric softener builds up in the fabric and traps smells." }],
  [/rain ?(jacket|coat)|windbreaker|shell/, { title: "Rainwear", wash: "Wash cool on a gentle cycle, with a detergent made for rainwear.", dry: "Air dry. If the label allows low heat, that helps it repel water again.", keep: "Make sure it's dry, then hang it up.", tip: "If water stops beading on it, use a wash-in water repellent." }],
  [/puffer|padded|quilted/, { title: "Padded clothes", wash: "Wash once or twice a season on a cool, gentle cycle.", dry: "Tumble dry on low with two clean tennis balls so the filling doesn't clump.", keep: "Hang it loosely so it doesn't get squashed." }],
  [/blazer|suit|dress pants|overcoat|trench|tuxedo|sport coat/, { title: "Tailored clothes", wash: "Brush it and air it out. Dry clean it only when it needs it.", dry: "Let it air dry on a wide hanger.", keep: "Empty the pockets and use a shaped hanger.", tip: "Give it a day off between wears so the creases can drop out." }],
  [/sweater|cardigan|pullover|knit/, { title: "Knitwear", wash: "Wash cool by hand, or in a mesh bag on a delicate cycle.", ...KNIT }],
];

const PAJAMAS: Care = { title: "Pajamas", wash: "Wash them every three or four nights, in cool or warm water.", dry: "Hang them to dry, or tumble dry on low.", keep: "Fold them." };

const SHOES: Partial<Record<Material, Care>> = {
  leather: { title: "Leather shoes", wash: "Wipe off dirt with a damp cloth, then polish or condition them.", dry: "Stuff them with paper and let them air dry. Don't put them on a heater.", keep: "Use shoe trees to help them keep their shape.", tip: "Give them a day off between wears." },
  suede: { title: "Suede shoes", wash: "Brush them dry, and use a suede eraser on marks.", dry: "Stuff them with paper and let them air dry.", keep: "Stuff them with paper and keep them in a cloth bag.", tip: "Use a protector spray before you first wear them." },
};
const SHOE: Care = { title: "Shoes", wash: "Brush off dirt, then use a soft brush and mild soapy water. Wash the laces separately.", dry: "Stuff them with paper and let them air dry. Heat can loosen the glue.", keep: "Keep them somewhere dry, and don't stack them.", tip: "Shoes last longer if you don't wear the same pair every day." };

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
  if (item.category === "pajamas" && (!material || material === "cotton" || material === "synthetic")) return PAJAMAS;
  // Cotton and synthetics say less than what it is: running tights, or a raincoat.
  if (material && !(kind && (material === "cotton" || material === "synthetic"))) return MATERIAL[material];
  if (kind) return kind;
  return /t-shirt|\btee\b|hoodie|sweatshirt|polo|chino|tank|henley/.test(name) ? MATERIAL.cotton : null;
}
