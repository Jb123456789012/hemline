import { categoryOf, EMPTY_TAGS, fromKind, KINDS, type Group } from "./clothes";
import { swatch } from "./format";
import type { Category, ClothingTags } from "./types";

/**
 * Drawings of everyday clothes, so a closet can be filled before the camera comes out.
 * Each is drawn in one color, with folds and seams in darker and lighter shades of it.
 */
interface Paint {
  /** The cloth itself. */
  base: string;
  /** Seams and edges. */
  line: string;
  /** The inside of a collar, and anything that lies behind. */
  deep: string;
  /** Soles, buttons and laces. */
  trim: string;
}

export interface Basic {
  group: Group;
  category: Category;
  name: string;
  width: number;
  height: number;
  draw: (paint: Paint) => string;
}

function mix(hex: string, toward: string, amount: number): string {
  const read = (color: string) => [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16));
  const [from, to] = [read(hex), read(toward)];
  return `#${from.map((value, n) => Math.round(value + ((to[n] ?? 0) - value) * amount).toString(16).padStart(2, "0")).join("")}`;
}

function brightness(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  return (r * 0.3 + g * 0.59 + b * 0.11) / 255;
}

function paint(color: string): Paint {
  const base = swatch(color) ?? "#8b9099";
  const light = brightness(base);
  return {
    base,
    line: light < 0.3 ? mix(base, "#ffffff", 0.24) : mix(base, "#1a1014", 0.3),
    deep: light < 0.3 ? mix(base, "#000000", 0.35) : mix(base, "#1a1014", 0.22),
    trim: light > 0.86 ? "#d9d3cd" : "#f4f1ec",
  };
}

const cloth = (d: string, { base, line }: Paint) =>
  `<path d="${d}" fill="${base}"/><path d="${d}" fill="url(#light)"/><path d="${d}" fill="none" stroke="${line}" stroke-width="2.5" stroke-linejoin="round"/>`;
const seams = (d: string, { line }: Paint, width = 2) => `<path d="${d}" fill="none" stroke="${line}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
const stitches = (d: string, { line }: Paint) => `<path d="${d}" fill="none" stroke="${line}" stroke-width="1.6" stroke-dasharray="5 4" stroke-linecap="round"/>`;
const folds = (d: string) => `<path d="${d}" fill="none" stroke="#1a1014" stroke-opacity="0.1" stroke-width="9" stroke-linecap="round"/>`;
const fill = (d: string, color: string) => `<path d="${d}" fill="${color}"/>`;
const buttons = (x: number, from: number, to: number, count: number, color: string) =>
  Array.from({ length: count }, (_, n) => `<circle cx="${x}" cy="${from + ((to - from) / Math.max(1, count - 1)) * n}" r="4.5" fill="${color}" stroke="#1a1014" stroke-opacity="0.35"/>`).join("");
/** Knitted edges. */
const ribs = (x1: number, x2: number, y1: number, y2: number, p: Paint) =>
  seams(Array.from({ length: Math.floor((x2 - x1) / 9) }, (_, n) => `M${x1 + 6 + n * 9} ${y1}V${y2}`).join(""), p, 1.4);

const TEE = "M140 30C160 54 240 54 260 30L300 44C322 52 340 70 352 96L386 168L326 200L302 158V350Q302 362 290 362H110Q98 362 98 350V158L74 200L14 168L48 96C60 70 78 52 100 44Z";
const LONG = "M140 30C160 54 240 54 260 30L300 44C322 52 334 72 340 100L380 322L332 332L302 180V350Q302 362 290 362H110Q98 362 98 350V180L68 332L20 322L60 100C66 72 78 52 100 44Z";
const NECK = "M140 30Q200 42 260 30C240 54 160 54 140 30Z";
const ARMS = "M99 158C110 118 110 80 103 46M301 158C290 118 290 80 297 46";
const CUFFS = "M24 300L72 310M376 300L328 310";
const TROUSERS = "M48 18H212C218 60 224 110 228 170L232 424Q232 430 226 430H166Q160 430 159 424L134 176H126L101 424Q100 430 94 430H34Q28 430 28 424L32 170C36 110 42 60 48 18Z";
const COLLAR = "M140 30L118 40L150 92L200 58L250 92L282 40L260 30C240 46 160 46 140 30Z";

const top = (d: string, p: Paint, more: string) => cloth(d, p) + folds(d === TEE ? "M150 200Q160 280 146 338M258 180Q246 270 256 336" : "M150 210Q160 280 146 330M258 200Q246 270 256 330") + seams(ARMS, p, 1.6) + more;

const DRAWINGS: Record<string, [Category, number, number, (p: Paint) => string]> = {
  "t-shirt": ["top", 400, 380, (p) => top(TEE, p, fill(NECK, p.deep) + seams("M140 30C156 68 244 68 260 30", p) + stitches("M22 152L80 183M378 152L320 183M98 347H302", p))],
  "long-sleeve t-shirt": ["top", 400, 380, (p) => top(LONG, p, fill(NECK, p.deep) + seams("M140 30C156 68 244 68 260 30", p) + stitches(`${CUFFS}M98 347H302`, p))],
  "button-up shirt": ["top", 400, 380, (p) => top(LONG, p, seams(`M200 62V362${CUFFS}`, p) + seams("M212 72V362", p, 1.4) + buttons(206, 96, 340, 6, p.trim) + seams("M232 130H276V168L254 178L232 168Z", p) + cloth(COLLAR, p) + fill("M150 34Q200 48 250 34L200 57Z", p.deep))],
  polo: ["top", 400, 380, (p) => top(TEE, p, seams("M190 62V140H212V62", p) + buttons(201, 84, 124, 3, p.trim) + seams("M22 152L80 183M378 152L320 183", p) + stitches("M98 347H302", p) + cloth(COLLAR, p) + fill("M150 34Q200 48 250 34L200 57Z", p.deep))],
  blouse: ["top", 400, 380, (p) => cloth("M150 30L200 96L250 30L296 46C322 56 334 78 340 104L378 296C380 316 330 326 324 306L300 184L308 350Q200 376 92 350L100 184L76 306C70 326 20 316 22 296L60 104C66 78 78 56 104 46Z", p) + fill("M150 30Q200 44 250 30L200 96Z", p.deep) + folds("M140 200Q156 280 138 344M262 200Q244 280 266 344M200 130V340") + seams("M150 30L200 96L250 30M200 96V180", p) + seams("M24 288Q48 304 74 292M376 288Q352 304 326 292", p)],
  "tank top": ["top", 400, 380, (p) => cloth("M138 26H162C164 96 236 96 238 26H262C264 90 276 130 306 150V350Q306 362 294 362H106Q94 362 94 350V150C124 130 136 90 138 26Z", p) + fill("M162 26C164 96 236 96 238 26Q200 66 162 26Z", p.deep) + folds("M150 200Q160 280 146 338M258 190Q246 270 256 336") + stitches("M94 347H306", p) + seams("M144 28C146 96 132 136 100 156M256 28C254 96 268 136 300 156", p, 1.5)],
  sweater: ["top", 400, 380, (p) => top(LONG, p, fill(NECK, p.deep) + seams("M140 30C156 70 244 70 260 30M136 34C152 84 248 84 264 34M98 330H302M28 284L78 294M372 284L322 294", p) + ribs(98, 302, 332, 360, p) + ribs(26, 72, 296, 320, p) + ribs(330, 376, 296, 320, p))],
  hoodie: ["top", 400, 400, (p) => `<g transform="translate(0 20)">${top(LONG, p, cloth("M132 34C120 -8 160 -18 200 -18C240 -18 280 -8 268 34C262 66 226 92 200 100C174 92 138 66 132 34Z", p) + fill("M154 30C150 4 176 -2 200 -2C224 -2 250 4 246 30C240 54 218 70 200 78C182 70 160 54 154 30Z", p.deep) + seams("M180 84V160M220 84V160", { ...p, line: p.trim }, 4) + seams("M130 330V268L156 236H244L270 268V330M98 330H302M28 284L78 294M372 284L322 294", p) + ribs(98, 302, 332, 360, p))}</g>`],
  dress: ["top", 320, 470, (p) => cloth("M112 22H128C134 74 186 74 192 22H208C210 70 222 96 238 108L218 206C238 280 272 380 284 440Q160 470 36 440C48 380 82 280 102 206L82 108C98 96 110 70 112 22Z", p) + fill("M128 22C134 74 186 74 192 22Q160 56 128 22Z", p.deep) + folds("M130 230Q118 340 92 440M190 230Q202 340 228 440M160 230V446") + seams("M102 206Q160 220 218 206", p)],
  jeans: ["bottom", 260, 446, (p) => cloth(TROUSERS, p) + folds("M80 190Q76 300 66 410M180 190Q184 300 194 410") + seams("M44 44H216M130 44V150C130 164 116 168 108 160M56 46C58 84 84 88 96 46M204 46C202 84 176 88 164 46", p) + stitches("M42 60C36 160 38 300 38 426M218 60C224 160 222 300 222 426M29 414H100M160 414H231", p) + seams("M72 18V44M108 18V44M152 18V44M188 18V44", p, 3) + `<circle cx="130" cy="31" r="5.5" fill="#c9a24a" stroke="#1a1014" stroke-opacity="0.4"/>`],
  chinos: ["bottom", 260, 446, (p) => cloth(TROUSERS, p) + folds("M80 190Q76 300 66 410M180 190Q184 300 194 410") + seams("M44 42H216M130 42V150C130 162 118 166 110 158M52 46L74 104M208 46L186 104", p) + stitches("M29 412H100M160 412H231", p) + seams("M76 18V42M184 18V42", p, 3) + buttons(130, 30, 30, 1, p.trim)],
  "dress pants": ["bottom", 260, 446, (p) => cloth(TROUSERS, p) + seams("M44 40H216M130 40V152M50 44L68 100M210 44L192 100", p) + seams("M88 70C80 180 70 320 64 428M172 70C180 180 190 320 196 428", p, 1.8) + buttons(136, 29, 29, 1, p.trim)],
  joggers: ["bottom", 260, 446, (p) => cloth("M48 18H212C220 60 228 120 226 190L212 388L208 428H168L164 388L134 180H126L96 388L92 428H52L48 388L34 190C32 120 40 60 48 18Z", p) + folds("M82 190Q80 300 72 384M178 190Q180 300 188 384") + seams("M43 46H217M54 50Q56 90 78 104M206 50Q204 90 182 104M48 390H96M164 390H212", p) + ribs(46, 214, 20, 44, p) + ribs(50, 94, 392, 426, p) + ribs(166, 210, 392, 426, p) + seams("M120 40V96M140 40V88", { ...p, line: p.trim }, 4)],
  leggings: ["bottom", 260, 446, (p) => cloth("M62 18H198C206 70 210 120 206 180L186 426H150L134 180H126L110 426H74L54 180C50 120 54 70 62 18Z", p) + folds("M84 120Q90 260 90 410M176 120Q170 260 170 410") + seams("M58 56H202M130 56V150", p) + seams("M60 100C66 220 78 320 82 424M200 100C194 220 182 320 178 424", p, 1.5)],
  shorts: ["bottom", 300, 280, (p) => cloth("M66 18H234C242 70 254 160 262 250Q263 260 252 260H168Q160 260 158 252L154 150H146L142 252Q140 260 132 260H48Q37 260 38 250C46 160 58 70 66 18Z", p) + folds("M92 110Q86 180 78 240M208 110Q214 180 222 240") + seams("M62 44H238M150 44V136C150 148 138 152 130 144M72 48L92 100M228 48L208 100", p) + stitches("M39 244H142M158 244H261", p) + buttons(150, 31, 31, 1, p.trim)],
  "workout shorts": ["bottom", 300, 270, (p) => cloth("M66 18H234C248 70 262 150 272 226C274 244 262 250 250 250H172Q164 250 162 242L154 140H146L138 242Q136 250 128 250H50C38 250 26 244 28 226C38 150 52 70 66 18Z", p) + folds("M96 110Q86 170 80 232M204 110Q214 170 220 232") + ribs(64, 236, 20, 42, p) + seams("M60 44H240M150 44V138", p) + seams("M52 90C50 160 58 210 72 250M248 90C250 160 242 210 228 250", { ...p, line: p.trim }, 5) + seams("M140 40V86M160 40V78", { ...p, line: p.trim }, 4)],
  skirt: ["bottom", 320, 350, (p) => cloth("M100 20H220L280 316Q160 344 40 316Z", p) + folds("M124 60Q112 200 88 318M196 60Q208 200 232 318M160 60V330") + seams("M96 44H224", p) + seams("M136 44L118 326M184 44L202 326", p, 1.5)],
  "denim jacket": ["outerwear", 400, 370, (p) => cloth(LONG.replaceAll("350", "322").replaceAll("362", "334"), p) + seams(ARMS, p, 1.6) + seams(`M194 70V334M208 70V334${CUFFS}M98 306H302M112 122H184M216 122H288M126 122V160L152 172L178 160V122M222 122V160L248 172L274 160V122M140 172L128 306M260 172L272 306`, p) + stitches("M118 128H180M220 128H284", p) + buttons(201, 96, 318, 6, "#c9a24a") + cloth(COLLAR, p) + fill("M150 34Q200 48 250 34L200 57Z", p.deep)],
  blazer: ["outerwear", 400, 400, (p) => cloth("M144 26L200 190L256 26L300 44C322 52 334 72 340 100L378 336L330 344L304 190L310 360Q312 380 292 380H214L200 330L186 380H108Q88 380 90 360L96 190L70 344L22 336L60 100C66 72 78 52 100 44Z", p) + fill("M150 28Q200 44 250 28L200 186Z", p.deep) + seams(ARMS, p, 1.6) + cloth("M144 26L118 40L108 96L136 108L122 122L200 226L200 186Z", p) + cloth("M256 26L282 40L292 96L264 108L278 122L200 226L200 186Z", p) + seams("M200 226V330M112 268H164M236 268H288M112 278H164M236 278H288M250 148H284", p) + buttons(208, 244, 284, 2, p.line) + seams("M26 312L72 320M374 312L328 320", p, 1.5)],
  cardigan: ["outerwear", 400, 380, (p) => top(LONG, p, fill("M140 30Q200 42 260 30L200 170Z", p.deep) + seams("M140 30L194 168V362M260 30L206 168V362M126 36L180 172V362M274 36L220 172V362M98 330H180M220 330H302M28 284L78 294M372 284L322 294", p) + ribs(98, 180, 332, 360, p) + ribs(220, 302, 332, 360, p) + buttons(200, 190, 340, 5, p.trim))],
  "leather jacket": ["outerwear", 400, 370, (p) => cloth(LONG.replaceAll("350", "322").replaceAll("362", "334"), p) + seams(ARMS, p, 1.6) + `<path d="M206 96L250 330" stroke="#c2c7cd" stroke-width="5" stroke-dasharray="4 3"/>` + cloth("M140 30L112 44L128 116L160 104L206 96L176 52Z", p) + cloth("M260 30L288 44L292 130L250 118L206 96L224 52Z", p) + fill("M146 30Q200 46 254 30L206 90Z", p.deep) + seams(`${CUFFS}M98 306H302M118 232L160 214M268 214L292 226`, p) + `<path d="M118 238L160 220M80 236L62 300M320 236L338 300" stroke="#c2c7cd" stroke-width="3" stroke-dasharray="4 3"/>` + seams("M140 300V334M176 300V334", p, 3)],
  "rain jacket": ["outerwear", 400, 420, (p) => `<g transform="translate(0 22)">${cloth(LONG.replaceAll("350", "372").replaceAll("362", "384"), p) + folds("M150 210Q160 290 146 350M258 200Q246 290 256 350") + seams(ARMS, p, 1.6) + cloth("M132 34C120 -8 160 -20 200 -20C240 -20 280 -8 268 34C262 66 226 88 200 96C174 88 138 66 132 34Z", p) + fill("M154 30C150 4 176 -4 200 -4C224 -4 250 4 246 30C240 54 218 68 200 76C182 68 160 54 154 30Z", p.deep) + seams(`M200 96V384M216 100V384${CUFFS}M112 268L172 254V320H112ZM288 268L228 254V320H288Z`, p) + buttons(208, 130, 360, 5, p.trim)}</g>`],
  "puffer jacket": ["outerwear", 400, 390, (p) => cloth("M136 26C160 40 240 40 264 26L306 44C332 54 346 80 352 108L388 316C390 336 340 344 334 326L306 196L310 350Q310 370 290 370H110Q90 370 90 350L94 196L66 326C60 344 10 336 12 316L48 108C54 80 68 54 94 44Z", p) + seams("M94 116Q148 132 196 116M204 116Q252 132 306 116M92 172Q144 188 196 172M204 172Q256 188 308 172M92 228Q144 244 196 228M204 228Q256 244 308 228M91 284Q144 300 196 284M204 284Q256 300 309 284M90 338Q144 352 196 338M204 338Q256 352 310 338M40 150Q66 168 96 160M30 208Q56 226 86 216M20 266Q48 282 76 272M360 150Q334 168 304 160M370 208Q344 226 314 216M380 266Q352 282 324 272", p, 3) + seams("M200 60V370", { ...p, line: p.trim }, 4) + cloth("M136 26C150 8 250 8 264 26L258 64Q200 84 142 64Z", p) + fill("M148 28Q200 14 252 28Q200 46 148 28Z", p.deep)],
  "wool coat": ["outerwear", 400, 500, (p) => cloth("M144 26L200 170L256 26L300 44C322 52 334 72 340 100L380 350L332 358L304 200L320 462Q322 480 302 480H98Q78 480 80 462L96 200L68 358L20 350L60 100C66 72 78 52 100 44Z", p) + fill("M150 28Q200 44 250 28L200 168Z", p.deep) + folds("M140 300Q136 400 126 466M264 300Q268 400 276 466") + seams(ARMS, p, 1.6) + cloth("M144 26L114 42L102 104L134 116L120 130L200 216L200 166Z", p) + cloth("M256 26L286 42L298 104L266 116L280 130L200 216L200 166Z", p) + seams("M200 216V480M108 312L160 304V330L108 338ZM292 312L240 304V330L292 338Z", p) + buttons(182, 244, 344, 3, p.line) + buttons(222, 244, 344, 3, p.line)],
  vest: ["outerwear", 360, 370, (p) => cloth("M124 26C150 40 210 40 236 26L276 46C270 100 276 140 296 172V336Q296 350 282 350H78Q64 350 64 336V172C84 140 90 100 84 46Z", p) + seams("M82 116Q130 130 176 116M184 116Q230 130 278 116M66 176Q124 192 176 176M184 176Q236 192 294 176M64 234Q124 250 176 234M184 234Q236 250 296 234M64 292Q124 308 176 292M184 292Q236 308 296 292", p, 3) + seams("M180 60V350", { ...p, line: p.trim }, 4) + cloth("M124 26C138 8 222 8 236 26L230 62Q180 82 130 62Z", p) + fill("M136 28Q180 14 224 28Q180 44 136 28Z", p.deep)],
};

/** One shoe from the side. The other of the pair stands behind it. */
const pair = (shoe: string) => `<g transform="translate(26 0) scale(0.98)" opacity="0.92">${shoe}</g><g transform="translate(0 34)">${shoe}</g>`;
const SNEAKER = "M40 62C58 66 92 60 112 44C134 82 176 92 204 104C246 126 306 126 342 146C360 156 366 170 366 184H36C30 146 32 96 40 62Z";

Object.assign(DRAWINGS, {
  sneakers: ["shoes", 420, 262, (p) => pair(cloth(SNEAKER, p) + seams("M112 44C104 86 96 128 100 184M252 124C240 146 240 166 246 184M150 84L128 122M176 96L156 132M202 104L184 142", p) + seams("M146 78L176 104M168 88L200 114M126 62L154 90", { ...p, line: p.trim }, 6) + `<path d="M30 182H368C378 198 372 214 356 214H46C30 214 26 198 30 182Z" fill="${p.trim}" stroke="#1a1014" stroke-opacity="0.3" stroke-width="2"/>`)],
  "running shoes": ["shoes", 420, 262, (p) => pair(cloth("M44 54C62 70 96 62 116 42C140 84 182 94 212 106C254 126 312 122 346 142C364 152 370 166 368 178H36C26 140 30 90 44 54Z", p) + seams("M70 176C110 170 140 130 150 92M120 178C160 168 184 136 194 104M260 122C250 142 252 162 262 178", { ...p, line: p.trim }, 7) + seams("M130 66L160 92M152 80L184 104", { ...p, line: p.line }, 5) + `<path d="M22 172C90 184 290 178 370 170C384 184 386 200 366 210C300 222 220 202 160 212C110 220 50 220 30 206C18 196 18 184 22 172Z" fill="${p.trim}" stroke="#1a1014" stroke-opacity="0.3" stroke-width="2"/>`)],
  boots: ["shoes", 380, 340, (p) => pair(cloth("M64 14H168C174 60 172 104 178 138C214 154 276 154 312 178C330 190 334 212 332 232H58C54 160 62 90 64 14Z", p) + seams("M66 34H170M178 138C150 150 128 178 126 232M170 60L146 72M172 84L146 96M174 108L148 120M178 134L156 146", p) + `<path d="M52 230H336V250Q336 258 326 258H142V250H120V258H60Q52 258 52 250Z" fill="#2b211d"/>`)],
  loafers: ["shoes", 420, 220, (p) => pair(cloth("M44 70C70 60 92 62 108 74C130 92 160 82 186 72C240 88 312 92 350 122C366 134 368 150 366 158H36C32 128 34 96 44 70Z", p) + fill("M46 72C70 60 92 62 108 74C128 92 152 86 178 76C150 66 80 50 46 72Z", p.deep) + seams("M186 72C168 96 168 130 178 158M186 72C220 88 236 110 232 138M168 96C190 92 214 96 230 112L226 130C206 116 186 112 166 116Z", p) + `<path d="M32 156H370V168Q370 174 360 174H124L118 168H100L94 174H40Q32 174 32 168Z" fill="#2b211d"/>`)],
  "dress shoes": ["shoes", 420, 226, (p) => pair(cloth("M46 60C70 66 96 58 112 44C134 70 172 76 200 88C250 108 320 108 356 134C370 144 370 156 368 164H38C32 130 36 90 46 60Z", p) + seams("M112 44C112 90 130 128 176 164M200 88C194 116 200 140 214 164M268 108C254 126 252 146 258 164M142 72L124 92M166 80L146 104M190 88L170 114", p) + `<path d="M34 162H372V172Q372 180 360 180H128V172H104V184H42Q34 184 34 176Z" fill="#2b211d"/>`)],
  heels: ["shoes", 400, 270, (p) => pair(cloth("M52 52C84 60 100 84 124 110C168 156 262 150 326 186C344 196 346 208 342 214H262C214 214 172 190 130 164C104 148 88 134 80 128C74 160 72 190 70 222H54C54 170 44 100 52 52Z", p) + fill("M56 54C86 62 100 86 124 112C166 156 226 152 276 166C210 166 150 160 112 128C88 108 72 76 56 54Z", p.deep) + `<path d="M260 212H344V220H262Z" fill="#2b211d"/>`)],
  sandals: ["shoes", 420, 210, (p) => pair(`<path d="M34 132C110 122 180 140 240 142C300 144 350 138 372 142C382 152 376 170 356 172H52C36 172 28 150 34 132Z" fill="#c9a77c" stroke="#7a5a38" stroke-width="2.5"/>` + cloth("M56 130C52 90 76 70 96 66L112 70C96 86 92 108 96 130Z", p) + cloth("M226 142C222 106 262 84 300 100C322 110 332 128 332 142H300C292 122 268 118 256 142Z", p) + cloth("M94 72C140 60 176 90 236 126L226 142C176 112 140 90 96 92Z", p) + `<circle cx="104" cy="82" r="6" fill="#c9a24a"/>`)],
  watch: ["accessory", 220, 420, (p) => cloth("M76 14H144Q150 14 150 22L156 134H64L70 22Q70 14 76 14ZM64 286H156L148 398Q146 408 134 408H86Q74 408 72 398Z", p) + stitches("M82 24L78 130M138 24L142 130M78 292L86 396M142 292L134 396", p) + `<circle cx="110" cy="210" r="84" fill="#c2c7cd" stroke="#6b7078" stroke-width="3"/><circle cx="110" cy="210" r="68" fill="#fbfaf7" stroke="#9aa0a8" stroke-width="2"/><rect x="192" y="198" width="14" height="24" rx="4" fill="#c2c7cd" stroke="#6b7078" stroke-width="2"/><path d="M110 210V164M110 210L142 228" stroke="#26262b" stroke-width="6" stroke-linecap="round"/><path d="M110 150V160M110 260V270M50 210H60M160 210H170" stroke="#26262b" stroke-width="4" stroke-linecap="round"/><circle cx="110" cy="210" r="5" fill="#a5162f"/>`],
  belt: ["accessory", 400, 300, (p) => `<path d="M200 40C300 40 366 86 366 150C366 214 300 260 200 260C100 260 34 214 34 150C34 86 100 40 200 40Z" fill="none" stroke="${p.line}" stroke-width="43"/><path d="M200 40C300 40 366 86 366 150C366 214 300 260 200 260C100 260 34 214 34 150C34 86 100 40 200 40Z" fill="none" stroke="${p.base}" stroke-width="38"/><path d="M200 52C292 52 354 92 354 150C354 208 292 248 200 248C108 248 46 208 46 150C46 92 108 52 200 52Z" fill="none" stroke="${p.line}" stroke-width="1.6" stroke-dasharray="6 5"/><rect x="164" y="226" width="72" height="66" rx="9" fill="none" stroke="#c9a24a" stroke-width="10"/><path d="M168 259H222" stroke="#c9a24a" stroke-width="8" stroke-linecap="round"/><circle cx="262" cy="258" r="4" fill="${p.deep}"/><circle cx="286" cy="254" r="4" fill="${p.deep}"/>`],
  cap: ["accessory", 400, 270, (p) => cloth("M66 176C60 84 124 28 206 28C288 28 330 90 328 168C250 148 140 148 66 176Z", p) + seams("M206 28C196 70 194 110 196 154M206 28C130 60 108 110 106 162M206 28C270 60 290 110 292 158", p) + `<circle cx="206" cy="28" r="7" fill="${p.line}"/>` + cloth("M66 176C140 148 250 148 328 168C366 184 384 206 380 226C300 196 190 192 92 210C76 204 66 192 66 176Z", { ...p, base: p.deep }) + stitches("M86 190C180 170 290 178 366 212", p)],
  beanie: ["accessory", 320, 300, (p) => cloth("M44 200C36 90 90 34 160 34C230 34 284 90 276 200Z", p) + seams("M160 34V196M126 40C104 90 98 140 98 196M194 40C216 90 222 140 222 196M96 58C70 100 66 150 68 196M224 58C250 100 254 150 252 196", p, 1.6) + cloth("M36 194Q36 184 48 184H272Q284 184 284 194V262Q284 274 272 274H48Q36 274 36 262Z", p) + ribs(36, 284, 188, 270, p) + `<circle cx="160" cy="26" r="20" fill="${p.trim}" stroke="#1a1014" stroke-opacity="0.2" stroke-width="2"/>`],
  scarf: ["accessory", 320, 420, (p) => cloth("M176 120L250 112L268 352H196Z", p) + cloth("M60 112L148 120L132 380H56Z", p) + cloth("M44 78C60 26 260 26 276 78C284 128 220 152 160 152C100 152 36 128 44 78Z", p) + fill("M86 74C110 50 210 50 234 74C214 96 106 96 86 74Z", p.deep) + folds("M94 170Q92 270 84 350M224 160Q230 250 234 330") + seams("M60 352H132M198 324H265M62 380V404M76 380V404M90 380V404M104 380V404M118 380V404M202 352V376M216 352V376M230 352V376M244 352V376M258 352V376", p, 3)],
  bag: ["accessory", 360, 380, (p) => `<path d="M112 150C112 20 248 20 248 150" fill="none" stroke="${p.line}" stroke-width="19" stroke-linecap="round"/><path d="M112 150C112 20 248 20 248 150" fill="none" stroke="${p.base}" stroke-width="14" stroke-linecap="round"/>` + cloth("M56 130H304Q316 130 318 142L334 342Q336 362 316 362H44Q24 362 26 342L42 142Q44 130 56 130Z", p) + stitches("M50 144H310M40 348H320", p) + seams("M112 130V176M248 130V176", p, 14) + `<circle cx="112" cy="168" r="6" fill="#c9a24a"/><circle cx="248" cy="168" r="6" fill="#c9a24a"/>`],
  sunglasses: ["accessory", 420, 190, (p) => `<path d="M40 54C96 30 170 38 190 66C200 58 220 58 230 66C250 38 324 30 380 54C392 60 392 80 384 92C378 140 346 158 308 158C262 158 238 132 232 92C222 82 198 82 188 92C182 132 158 158 112 158C74 158 42 140 36 92C28 80 28 60 40 54Z" fill="${p.base}" stroke="${p.line}" stroke-width="2.5"/><path d="M56 68C100 52 156 56 172 76C176 116 150 142 112 142C78 142 56 124 52 88C50 78 50 72 56 68ZM364 68C320 52 264 56 248 76C244 116 270 142 308 142C342 142 364 124 368 88C370 78 370 72 364 68Z" fill="#2a2430"/><path d="M70 82L104 70M264 84L298 72" stroke="#ffffff" stroke-opacity="0.35" stroke-width="8" stroke-linecap="round"/>`],
  necklace: ["accessory", 300, 340, (p) => `<path d="M50 24C54 170 110 256 150 256C190 256 246 170 250 24" fill="none" stroke="#a88434" stroke-width="7"/><path d="M50 24C54 170 110 256 150 256C190 256 246 170 250 24" fill="none" stroke="#dcbb68" stroke-width="4" stroke-dasharray="7 4"/><path d="M150 252L174 284L150 324L126 284Z" fill="${p.base}" stroke="#a88434" stroke-width="4"/><path d="M150 252L158 284L150 324M126 284H174" fill="none" stroke="#ffffff" stroke-opacity="0.4" stroke-width="2"/>`],
  tie: ["accessory", 180, 440, (p) => cloth("M66 74L114 74L142 350L90 424L38 350Z", p) + cloth("M58 18H122L112 74H68Z", p) + `<path d="M58 170L126 130M52 230L132 184M46 290L138 238M44 344L142 292M70 396L136 354" stroke="${p.line}" stroke-width="5" opacity="0.7"/>`],
} satisfies typeof DRAWINGS);

const pajamaTop = (p: Paint) => {
  const piping = { ...p, line: p.trim };
  return top(LONG, p, seams("M200 92V362", p) + buttons(208, 122, 334, 4, p.trim) + seams("M230 146H278V196H230Z", p) + seams("M230 154H278M26 290L74 300M374 290L326 300", piping, 4) + fill("M148 32Q200 46 252 32L200 104Z", p.deep) + cloth("M140 30L112 44L128 92L152 84L200 122L200 100Z", p) + cloth("M260 30L288 44L272 92L248 84L200 122L200 100Z", p) + seams("M112 44L128 92L152 84L200 122L248 84L272 92L288 44", piping, 3));
};
const pajamaBottoms = (p: Paint) =>
  cloth(TROUSERS, p) + folds("M80 190Q76 300 66 410M180 190Q184 300 194 410") + ribs(48, 212, 20, 42, p) + seams("M44 44H216", p) + seams("M126 34C104 60 104 82 112 104M134 34C156 60 156 76 150 96", { ...p, line: p.trim }, 5) + seams("M29 408H100M160 408H231", { ...p, line: p.trim }, 4);

Object.assign(DRAWINGS, {
  "pajama set": ["pajamas", 400, 640, (p) => `<g transform="translate(70 200)">${pajamaBottoms(p)}</g>${pajamaTop(p)}`],
  "pajama top": ["pajamas", 400, 380, pajamaTop],
  "pajama bottoms": ["pajamas", 260, 446, pajamaBottoms],
  "pajama shorts": ["pajamas", 300, 280, (p) => cloth("M66 18H234C242 70 254 160 262 250Q263 260 252 260H168Q160 260 158 252L154 150H146L142 252Q140 260 132 260H48Q37 260 38 250C46 160 58 70 66 18Z", p) + folds("M92 110Q86 180 78 240M208 110Q214 180 222 240") + ribs(66, 234, 20, 42, p) + seams("M62 44H238M150 44V136", p) + seams("M146 34C126 56 126 74 132 92M154 34C174 56 174 70 168 86", { ...p, line: p.trim }, 5) + seams("M39 240H141M159 240H261", { ...p, line: p.trim }, 4)],
  nightgown: ["pajamas", 320, 480, (p) => cloth("M104 20H112C118 70 202 70 208 20H216C218 66 226 92 242 110L296 440Q160 474 24 440L78 110C94 92 102 66 104 20Z", p) + fill("M112 20C118 70 202 70 208 20Q160 52 112 20Z", p.deep) + folds("M124 190Q112 320 84 436M196 190Q208 320 236 436M160 170V446") + seams("M82 128Q160 154 238 128", p) + seams("M110 26C118 78 202 78 210 26M29 424Q160 456 291 424", { ...p, line: p.trim }, 4)],
  robe: ["pajamas", 400, 520, (p) => cloth("M144 26L200 230L256 26L300 44C322 52 334 72 340 100L384 330L326 342L304 210L322 488Q322 500 302 500H98Q78 500 78 488L96 210L74 342L16 330L60 100C66 72 78 52 100 44Z", p) + fill("M148 28Q200 44 252 28L200 230Z", p.deep) + folds("M136 330Q132 420 122 486M268 330Q272 420 280 486") + seams(ARMS, p, 1.6) + cloth("M144 26C124 30 118 40 120 60C128 130 160 200 200 262L214 236C182 170 160 100 158 32Z", p) + cloth("M256 26C276 30 282 40 280 60C272 130 240 200 200 262L186 236C218 170 240 100 242 32Z", p) + seams("M200 290V500", p) + cloth("M94 254H306V284H94Z", p) + cloth("M192 280L176 392H196L206 284Z", p) + cloth("M208 280L222 372H240L222 280Z", p) + cloth("M184 248H224V290H184Z", p) + seams("M18 316L72 328M382 316L328 328", p)],
} satisfies typeof DRAWINGS);

/** The top of a jumpsuit or romper, and legs that end at `hem`. */
const suit = (hem: number, out: number, p: Paint) =>
  cloth(`M112 22H128C134 66 186 66 192 22H208C210 66 222 88 238 100L222 196C236 240 ${242 + out} 300 ${246 + out} ${hem}H${176 + out / 2}L163 268H157L${144 - out / 2} ${hem}H${74 - out}C${78 - out} 300 84 240 98 196L82 100C98 88 110 66 112 22Z`, p) +
  fill("M128 22C134 66 186 66 192 22Q160 52 128 22Z", p.deep) + folds(`M116 230Q108 270 ${104 - out} ${hem - 24}M204 230Q212 270 ${216 + out} ${hem - 24}`) + seams("M98 190Q160 204 222 190M98 202Q160 216 222 202M160 216V268", p);

Object.assign(DRAWINGS, {
  "maxi dress": ["top", 340, 600, (p) => cloth("M128 20H136C142 84 198 84 204 20H212C214 70 224 92 240 106L222 200C244 320 284 460 300 570Q170 604 40 570C56 460 96 320 118 200L100 106C116 92 126 70 128 20Z", p) + fill("M136 20C142 84 198 84 204 20Q170 66 136 20Z", p.deep) + folds("M146 230Q132 400 98 566M194 230Q208 400 242 566M170 240V576") + seams("M118 200Q170 214 222 200", p)],
  jumpsuit: ["top", 320, 540, (p) => suit(520, 0, p)],
  romper: ["top", 320, 370, (p) => suit(346, 14, p)],
  overalls: ["top", 300, 540, (p) => cloth("M88 24H108L114 120H186L192 24H212L206 130V204C226 210 232 230 234 260L246 510Q246 518 238 518H176Q168 518 168 510L153 310H147L132 510Q132 518 124 518H62Q54 518 54 510L66 260C68 230 74 210 94 204V130Z", p) + folds("M92 290Q90 400 86 500M208 290Q210 400 214 500") + stitches("M100 128H200M74 226H226", p) + seams("M122 146H178V190H122ZM150 226V306M84 232C84 258 74 270 68 272M216 232C216 258 226 270 232 272", p) + buttons(108, 134, 134, 1, p.trim) + buttons(192, 134, 134, 1, p.trim)],
  bodysuit: ["top", 300, 400, (p) => cloth("M84 22H104C110 92 190 92 196 22H216C216 76 226 104 246 122C238 180 236 220 240 262C212 286 186 320 176 366Q174 376 164 376H136Q126 376 124 366C114 320 88 286 60 262C64 220 62 180 54 122C74 104 84 76 84 22Z", p) + fill("M104 22C110 92 190 92 196 22Q150 68 104 22Z", p.deep) + folds("M108 150Q116 220 104 270M194 150Q184 220 196 270") + stitches("M68 266C96 288 120 322 132 368M232 266C204 288 180 322 168 368", p) + buttons(150, 366, 366, 1, p.trim)],
} satisfies typeof DRAWINGS);

/** Everything there is a drawing for, in the order people get dressed. */
export const BASICS: Basic[] = (Object.keys(KINDS) as Group[]).flatMap((group) =>
  KINDS[group].flatMap(({ name }) => {
    const [, width, height, draw] = DRAWINGS[name === "workout top" ? "t-shirt" : name] ?? [];
    return width && height && draw ? [{ group, category: categoryOf(group), name, width, height, draw }] : [];
  }),
);

export function basicSvg(basic: Basic, color: string): string {
  const pad = 8;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-pad} ${-pad} ${basic.width + pad * 2} ${basic.height + pad * 2}" width="${(basic.width + pad * 2) * 2}" height="${(basic.height + pad * 2) * 2}"><defs><linearGradient id="light" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0.2"/><stop offset="0.45" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#1a1014" stop-opacity="0.14"/></linearGradient></defs>${basic.draw(paint(color))}</svg>`;
}

export const basicUrl = (basic: Basic, color: string) => `data:image/svg+xml,${encodeURIComponent(basicSvg(basic, color))}`;

export function basicTags(basic: Basic, color: string): ClothingTags {
  const kind = KINDS[basic.group].find(({ name }) => name === basic.name);
  return { ...EMPTY_TAGS, category: basic.category, primaryColor: color, ...(kind ? fromKind(kind) : {}) };
}

/** The drawing as a picture with a clear background, like the cutout of a photo. */
export async function basicPicture(basic: Basic, color: string): Promise<File> {
  const image = new Image();
  image.src = basicUrl(basic, color);
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  canvas.getContext("2d")?.drawImage(image, 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("This browser can't draw the picture.");
  return new File([blob], "basic.png", { type: "image/png" });
}
