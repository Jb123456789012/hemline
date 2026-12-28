import { materialOf, type Material } from "./material";
import type { Item } from "./types";
import { later, t } from "./i18n";

export interface Care {
  /** What the tips are for: "Cashmere", or "Sneakers" when the kind matters more than the material. */
  title: string;
  wash: string;
  dry: string;
  keep: string;
  tip?: string;
}

const KNIT = { dry: later("Roll it in a towel to press out the water, then dry it flat. Don't hang it wet."), keep: later("Fold it. Hangers can stretch the shoulders.") };

const MATERIAL: Record<Material, Care> = {
  cashmere: { title: later("Cashmere"), wash: later("Wash by hand in cool water with wool detergent, every three to five wears."), ...KNIT, tip: later("Pilling is normal. Use a cashmere comb to remove it. Wash it before you store it, because moths like worn wool.") },
  wool: { title: later("Wool"), wash: later("Wool rarely needs washing. Air it out overnight, or wash it cool by hand or on the wool cycle."), ...KNIT, tip: later("Store it clean, with cedar or lavender to keep moths away.") },
  silk: { title: later("Silk"), wash: later("Wash by hand in cool water with a gentle detergent, or have it dry cleaned."), dry: later("Lay it on a towel or use a padded hanger, out of the sun. Don't wring it."), keep: later("Use a padded hanger and keep it out of the light."), tip: later("Let perfume and deodorant dry before you put it on. They can stain silk.") },
  leather: { title: later("Leather"), wash: later("Don't machine wash it. Wipe it with a damp cloth."), dry: later("Let it air dry, away from heaters and sun."), keep: later("Use a wide hanger and give it some space. Don't store it in plastic."), tip: later("Use leather conditioner once or twice a year to keep it from cracking.") },
  suede: { title: later("Suede"), wash: later("Don't use water. Brush it in one direction with a suede brush."), dry: later("If it gets wet, blot it and let it air dry."), keep: later("Keep it in a cloth bag, out of the light."), tip: later("Use a protector spray before you first wear it, to help with rain and stains.") },
  "faux leather": { title: later("Faux leather"), wash: later("Wipe it with a damp cloth and mild soap."), dry: later("Let it air dry. Heat can crack it."), keep: later("Hang it up. Creases from folding don't come out.") },
  velvet: { title: later("Velvet"), wash: later("Velvet usually needs dry cleaning. Check the label first."), dry: later("Hang it up, with nothing pressing against it."), keep: later("Hang it up. Folding leaves marks."), tip: later("Steam it from the inside instead of ironing it.") },
  down: { title: later("Down"), wash: later("Wash once or twice a season on a cool, gentle cycle with down detergent."), dry: later("Tumble dry on low with two clean tennis balls until there are no clumps."), keep: later("Hang it loosely. Down that stays squashed is less warm."), tip: later("Don't use fabric softener.") },
  fleece: { title: later("Fleece"), wash: later("Wash cool and inside out, without fabric softener."), dry: later("Air dry, or tumble dry on low."), keep: later("Fold it."), tip: later("Don't iron it. It can melt.") },
  linen: { title: later("Linen"), wash: later("Wash cool or warm on a gentle cycle. Don't overfill the machine."), dry: later("Hang it up damp and smooth it out by hand."), keep: later("Hang it up."), tip: later("Iron it while it's still a little damp.") },
  denim: { title: later("Denim"), wash: later("Wash it cold and inside out, and not too often, so it keeps its color."), dry: later("Air dry. The dryer can shrink it and wear out the stretch."), keep: later("Fold it, or hang it by the waistband."), tip: later("Wash dark denim separately the first few times.") },
  viscose: { title: later("Viscose"), wash: later("Wash cool on a delicate cycle. Don't wring it, because it's weak when wet."), dry: later("Dry it flat or on a hanger. Don't use the dryer."), keep: later("Hang it up."), tip: later("It can shrink in warm water.") },
  satin: { title: later("Satin"), wash: later("Wash cool on a delicate cycle in a mesh bag, or dry clean if the label says so."), dry: later("Hang it up, out of the sun."), keep: later("Use a padded hanger."), tip: later("Iron it inside out on low.") },
  lace: { title: later("Lace"), wash: later("Wash by hand, or in a mesh bag on a delicate cycle."), dry: later("Dry it flat on a towel."), keep: later("Fold it, and keep it away from zippers and hooks.") },
  corduroy: { title: later("Corduroy"), wash: later("Wash cool and inside out to protect the ridges."), dry: later("Air dry, and smooth out the ridges while it's damp."), keep: later("Hang it up."), tip: later("Steam it. Ironing can flatten the ridges.") },
  cotton: { title: later("Cotton"), wash: later("Wash cool or warm with similar colors. Turn prints inside out."), dry: later("Hang it to dry, or tumble dry on low. High heat can shrink it."), keep: later("Fold T-shirts and knits. Hang shirts.") },
  synthetic: { title: later("Synthetics"), wash: later("Wash cool on a gentle cycle, without fabric softener."), dry: later("Air dry. It dries fast, and high heat can damage it."), keep: later("Fold it or hang it up.") },
};

/** Where what it is says more than what it is made of. */
const KIND: [RegExp, Care][] = [
  [/watch/, { title: later("Watches"), wash: later("Wipe the case and band with a soft, dry cloth."), dry: later("Dry the band after sweat or rain."), keep: later("Keep it away from other metal so it doesn't get scratched."), tip: later("Take it off before you shower. Steam can get past most seals.") }],
  [/sunglasses|glasses/, { title: later("Glasses"), wash: later("Use lukewarm water and a drop of dish soap."), dry: later("Use a microfiber cloth. Shirts and paper towels can scratch."), keep: later("Keep them in a hard case, and don't leave them in a hot car.") }],
  [/necklace|bracelet|earring|\bring\b|jewel/, { title: later("Jewelry"), wash: later("Wipe it with a soft cloth after you wear it."), dry: later("Make sure it's completely dry before you put it away."), keep: later("Store each one separately so chains don't tangle."), tip: later("Put it on last, after perfume and lotion.") }],
  [/\bcap\b|baseball|\bhat\b|visor/, { title: later("Hats and caps"), wash: later("Spot clean by hand with cool, soapy water. A washing machine can bend the brim."), dry: later("Air dry it over a bowl to keep its shape."), keep: later("Keep it on a shelf or hook, with nothing on top.") }],
  [/\bbelt\b/, { title: later("Belts"), wash: later("Wipe it with a damp cloth."), dry: later("Let it air dry, away from heat."), keep: later("Hang it up or roll it loosely.") }],
  [/\btie\b/, { title: later("Ties"), wash: later("Spot clean it, or take it to a dry cleaner who does ties."), dry: later("Let it air dry."), keep: later("Untie it after you wear it, then hang it up or roll it."), tip: later("Hang it in a steamy bathroom to get creases out.") }],
  [/workout|running (tee|top|shirt|shorts)|legging|jogger|track (pants|jacket)|sports bra/, { title: later("Activewear"), wash: later("Wash it soon after you wear it, cool and inside out, without fabric softener."), dry: later("Air dry. Heat wears out the stretch."), keep: later("Fold it."), tip: later("Fabric softener builds up in the fabric and traps smells.") }],
  [/rain ?(jacket|coat)|windbreaker|shell/, { title: later("Rainwear"), wash: later("Wash cool on a gentle cycle, with a detergent made for rainwear."), dry: later("Air dry. If the label allows low heat, that helps it repel water again."), keep: later("Make sure it's dry, then hang it up."), tip: later("If water stops beading on it, use a wash-in water repellent.") }],
  [/puffer|padded|quilted/, { title: later("Padded clothes"), wash: later("Wash once or twice a season on a cool, gentle cycle."), dry: later("Tumble dry on low with two clean tennis balls so the filling doesn't clump."), keep: later("Hang it loosely so it doesn't get squashed.") }],
  [/blazer|\bsuit|pantsuit|dress pants|overcoat|trench|tuxedo|sport coat/, { title: later("Tailored clothes"), wash: later("Brush it and air it out. Dry clean it only when it needs it."), dry: later("Let it air dry on a wide hanger."), keep: later("Empty the pockets and use a shaped hanger."), tip: later("Give it a day off between wears so the creases can drop out.") }],
  [/sweater|cardigan|pullover|knit/, { title: later("Knitwear"), wash: later("Wash cool by hand, or in a mesh bag on a delicate cycle."), ...KNIT }],
];

const PAJAMAS: Care = { title: later("Pajamas"), wash: later("Wash them every three or four nights, in cool or warm water."), dry: later("Hang them to dry, or tumble dry on low."), keep: later("Fold them.") };

const SHOES: Partial<Record<Material, Care>> = {
  leather: { title: later("Leather shoes"), wash: later("Wipe off dirt with a damp cloth, then polish or condition them."), dry: later("Stuff them with paper and let them air dry. Don't put them on a heater."), keep: later("Use shoe trees to help them keep their shape."), tip: later("Give them a day off between wears.") },
  suede: { title: later("Suede shoes"), wash: later("Brush them dry, and use a suede eraser on marks."), dry: later("Stuff them with paper and let them air dry."), keep: later("Stuff them with paper and keep them in a cloth bag."), tip: later("Use a protector spray before you first wear them.") },
};
const SHOE: Care = { title: later("Shoes"), wash: later("Brush off dirt, then use a soft brush and mild soapy water. Wash the laces separately."), dry: later("Stuff them with paper and let them air dry. Heat can loosen the glue."), keep: later("Keep them somewhere dry, and don't stack them."), tip: later("Shoes last longer if you don't wear the same pair every day.") };

/** How to look after an item, or null when there is too little to go on. */
export function careFor(item: Item): Care | null {
  const care = tipsFor(item);
  return care && { title: t(care.title), wash: t(care.wash), dry: t(care.dry), keep: t(care.keep), tip: care.tip && t(care.tip) };
}

function tipsFor(item: Item): Care | null {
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
