import { t } from "./i18n";

/** Judges a picture of a piece of clothing, live from the camera or after it was taken. It all runs on the phone. */

export type Side = "top" | "right" | "bottom" | "left";
export type Color = [red: number, green: number, blue: number];

/** Where something is. For an item, as parts of the picture's width and height. */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Shot {
  /** How bright the lightest parts are, from 0 to 255. Black jeans in good light aren't a dark picture. */
  light: number;
  /** The item in front of its background. Null when nothing stands out clearly. */
  item: Box | null;
  /** The item's average color. */
  color: Color | null;
  /** The sides where the item runs out of the picture. */
  cut: Side[];
  /** 0 is sharp, 1 is a smear. */
  blur: number;
}

/** Pixels as a canvas gives them: red, green, blue and alpha. */
export interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/** What the picture is shrunk to first. Shapes need few pixels, focus needs more. */
export const SHAPE_SIZE = { width: 120, height: 160 } as const;
export const FOCUS_SIZE = { width: 360, height: 480 } as const;

// Tuned on photos of real clothes on carpet, and on worse versions of them: dark, blurred, too close, too far.
const DARK = 85;
const BLURRED = 0.44;
const SMALL = 0.45;
const NEAR = 10; // colors closer than this look alike
const STEP = 3; // colors this close, side by side, belong to one surface
const MIDDLE = 0.02; // a color on less of the middle than this isn't the item's
const ALIKE = 1.5; // shades of one fabric
const RIM = 5; // pixels along the edge that are taken to be mostly background

// ---- Light, focus and movement ----

export function lumaOf({ data, width, height }: Pixels): Float32Array {
  const luma = new Float32Array(width * height);
  for (let i = 0, p = 0; i < luma.length; i++, p += 4) luma[i] = 0.299 * data[p]! + 0.587 * data[p + 1]! + 0.114 * data[p + 2]!;
  return luma;
}

/** The brightness that only 1 in 20 pixels goes over. */
function brightest(luma: Float32Array): number {
  const counts = new Uint32Array(256);
  for (const value of luma) counts[Math.min(255, Math.round(value))]!++;
  let left = luma.length / 20;
  let level = 255;
  while (level > 0 && (left -= counts[level]!) > 0) level--;
  return level;
}

function average(values: Float32Array): number {
  let sum = 0;
  for (const value of values) sum += value;
  return sum / values.length;
}

/** How different two pictures of the same size are. A change of light alone counts little. */
export function difference(a: Float32Array, b: Float32Array): number {
  const shift = average(a) - average(b);
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i]! - b[i]! - shift);
  return sum / a.length;
}

/**
 * Smears the picture and measures how much detail that takes away. A sharp picture loses a lot, one that was
 * blurred already loses little, whatever is in it (after Crété and others, 2007).
 */
export function blurOf(luma: Float32Array, width: number, height: number, box: Box | null = null): number {
  const { x, y, width: w, height: h } = box ?? { x: 0, y: 0, width: 1, height: 1 };
  const reach = 4;
  const measure = (step: number, marginX: number, marginY: number) => {
    let detail = 0;
    let lost = 0;
    const right = Math.min(Math.ceil((x + w) * width), width - marginX);
    const bottom = Math.min(Math.ceil((y + h) * height), height - marginY);
    for (let row = Math.max(Math.floor(y * height), marginY); row < bottom; row++) {
      for (let column = Math.max(Math.floor(x * width), marginX); column < right; column++) {
        const i = row * width + column;
        const change = Math.abs(luma[i]! - luma[i - step]!);
        // Averages over neighbouring stretches differ only by the pixels at their two ends.
        const smeared = Math.abs(luma[i + reach * step]! - luma[i - (reach + 1) * step]!) / (reach * 2 + 1);
        detail += change;
        lost += Math.max(0, change - smeared);
      }
    }
    return detail === 0 ? 1 : 1 - lost / detail;
  };
  return Math.max(measure(1, reach + 1, 0), measure(width, 0, reach + 1));
}

export const isBlurred = (blur: number) => blur > BLURRED;

// ---- Finding the item ----

/** Color with less weight on brightness, so a shadow on the floor is still floor. */
function colorsOf({ data, width, height }: Pixels): Float32Array {
  const colors = new Float32Array(width * height * 3);
  for (let i = 0, p = 0; i < colors.length; i += 3, p += 4) {
    const r = data[p]!, b = data[p + 2]!;
    const luma = 0.299 * r + 0.587 * data[p + 1]! + 0.114 * b;
    colors[i] = luma * 0.6;
    colors[i + 1] = (b - luma) * 0.9;
    colors[i + 2] = (r - luma) * 1.1;
  }
  return colors;
}

/** The distance between two colors, squared. */
const apart = (colors: Float32Array, i: number, others: ArrayLike<number>, j = 0) =>
  (colors[i]! - others[j]!) ** 2 + (colors[i + 1]! - others[j + 1]!) ** 2 + (colors[i + 2]! - others[j + 2]!) ** 2;

type PerSide = [top: number, right: number, bottom: number, left: number];

interface Patch {
  color: Color;
  count: number;
  sides: PerSide;
}

/** The colors along the rim, most common first, and how much of each side they take up. */
function rimColors(colors: Float32Array, width: number, height: number): Patch[] {
  const patches: Patch[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x === RIM && y >= RIM && y < height - RIM) x = width - RIM; // on to the right-hand rim
      const side = y < RIM ? 0 : y >= height - RIM ? 2 : x < RIM ? 3 : 1;
      const i = (y * width + x) * 3;
      let best: Patch | null = null;
      let least = NEAR * NEAR;
      for (const patch of patches) {
        const distance = apart(colors, i, patch.color);
        if (distance < least) [best, least] = [patch, distance];
      }
      if (!best) {
        best = { color: [colors[i]!, colors[i + 1]!, colors[i + 2]!], count: 0, sides: [0, 0, 0, 0] };
        patches.push(best);
      }
      best.count++;
      best.sides[side]++;
      for (const c of [0, 1, 2] as const) best.color[c] += (colors[i + c]! - best.color[c]) / best.count;
    }
  }
  return patches.sort((a, b) => b.count - a.count);
}

/** The colors of the background. A floor is lighter in one corner than in another, so its shades are taken together. */
function backgroundOf(patches: Patch[], width: number, height: number): Patch[] {
  const lengths: PerSide = [width * RIM, (height - 2 * RIM) * RIM, width * RIM, (height - 2 * RIM) * RIM];
  const rim = lengths.reduce((sum, length) => sum + length, 0);
  const left = new Set(patches.filter((patch) => patch.count > 4));
  const chosen: Patch[] = [];
  let likeliest: Patch[] = []; // for when things lie all around the item
  let most = rim * 0.15;
  for (const first of left) {
    left.delete(first);
    const group = [first];
    for (const patch of group) {
      for (const other of left) {
        const tint = Math.hypot(patch.color[1] - other.color[1], patch.color[2] - other.color[2]);
        if (tint < NEAR * 0.6 && Math.abs(patch.color[0] - other.color[0]) < NEAR * 1.5) {
          left.delete(other);
          group.push(other);
        }
      }
    }
    const count = group.reduce((sum, patch) => sum + patch.count, 0);
    const wide = ([0, 1, 2, 3] as const).filter((side) => group.reduce((sum, patch) => sum + patch.sides[side], 0) > lengths[side] * 0.15).length;
    if (count > rim * 0.45 || (count > rim * 0.12 && wide >= 3)) chosen.push(...group);
    else if (count > most && wide === 2) [likeliest, most] = [group, count];
  }
  return chosen.length > 0 ? chosen : likeliest;
}

/**
 * Other things that reach the rim, like feet, the end of a blanket or a shadow: their colors are at the rim and hardly
 * in the middle. The color of an item that runs out of the picture is in both.
 */
function clutterOf(patches: Patch[], background: Patch[], colors: Float32Array, width: number, height: number): Patch[] {
  const rim = patches.reduce((sum, patch) => sum + patch.count, 0);
  const others = patches.filter((patch) => patch.count > 4 && !background.includes(patch));
  const inside = new Map(others.map((patch) => [patch, 0]));
  let total = 0;
  for (let y = Math.floor(height * 0.25); y < height * 0.75; y++) {
    for (let x = Math.floor(width * 0.25); x < width * 0.75; x++, total++) {
      const i = (y * width + x) * 3;
      for (const patch of others) if (apart(colors, i, patch.color) < NEAR * NEAR) inside.set(patch, inside.get(patch)! + 1);
    }
  }
  const own = others.filter((patch) => inside.get(patch)! / total >= Math.max(MIDDLE, patch.count / rim / 2));
  return others.filter((patch) => !own.some((other) => Math.hypot(...patch.color.map((value, c) => value - other.color[c]!)) < NEAR * ALIKE));
}

/** The pixel left of this one (0), right (1), above (2) or below (3). It's -1 outside the picture. */
function beside(i: number, side: number, width: number, length: number): number {
  if (side === 0) return i % width > 0 ? i - 1 : -1;
  if (side === 1) return i % width < width - 1 ? i + 1 : -1;
  if (side === 2) return i - width; // below 0 above the top row
  return i + width < length ? i + width : -1;
}

/** Light falls off slowly over a floor and changes at once at the edge of a garment, so the background grows until such an edge. */
function spread(mask: Uint8Array, colors: Float32Array, width: number) {
  const shade = Float32Array.from(colors);
  const queue: number[] = [];
  for (let i = 0; i < mask.length; i++) if (!mask[i]) queue.push(i);
  for (const i of queue) {
    for (let side = 0; side < 4; side++) {
      const next = beside(i, side, width, mask.length);
      if (next < 0 || !mask[next] || apart(colors, next * 3, shade, i * 3) > STEP * STEP) continue;
      mask[next] = 0;
      for (let c = 0; c < 3; c++) shade[next * 3 + c] = shade[i * 3 + c]! * 0.7 + colors[next * 3 + c]! * 0.3;
      queue.push(next);
    }
  }
}

/** Drops specks and closes pinholes: a pixel follows most of the 5 by 5 pixels around it. */
function smooth(mask: Uint8Array, width: number, height: number): Uint8Array {
  const row = width + 1;
  const sums = new Int32Array(row * (height + 1)); // of everything above and to the left
  for (let y = 0; y < height; y++) {
    for (let x = 0, sum = 0; x < width; x++) {
      sum += mask[y * width + x]!;
      sums[(y + 1) * row + x + 1] = sums[y * row + x + 1]! + sum;
    }
  }
  return mask.map((_, i) => {
    const x = i % width;
    const y = (i - x) / width;
    const l = Math.max(0, x - 2), r = Math.min(width, x + 3), t = Math.max(0, y - 2), b = Math.min(height, y + 3);
    const sum = sums[b * row + r]! - sums[t * row + r]! - sums[b * row + l]! + sums[t * row + l]!;
    return sum * 2 > (r - l) * (b - t) ? 1 : 0;
  });
}

interface Part {
  pixels: number[];
  /** Its size, counting more near the middle of the picture. */
  weight: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
  /** How many of its pixels lie on each edge of the picture. */
  edges: PerSide;
}

/** Everything that hangs together is one part. */
function partsOf(mask: Uint8Array, width: number, height: number): Part[] {
  const seen = new Uint8Array(mask.length);
  const parts: Part[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    const part: Part = { pixels: [start], weight: 0, left: width, right: 0, top: height, bottom: 0, edges: [0, 0, 0, 0] };
    seen[start] = 1;
    for (const i of part.pixels) {
      const x = i % width;
      const y = (i - x) / width;
      part.weight += Math.max(0, 1 - Math.hypot((x / width - 0.5) * 2, (y / height - 0.5) * 2));
      part.left = Math.min(part.left, x);
      part.right = Math.max(part.right, x);
      part.top = Math.min(part.top, y);
      part.bottom = Math.max(part.bottom, y);
      if (y < 2) part.edges[0]++;
      if (x >= width - 2) part.edges[1]++;
      if (y >= height - 2) part.edges[2]++;
      if (x < 2) part.edges[3]++;
      for (let side = 0; side < 4; side++) {
        const next = beside(i, side, width, mask.length);
        if (next < 0 || !mask[next] || seen[next]) continue;
        seen[next] = 1;
        part.pixels.push(next);
      }
    }
    parts.push(part);
  }
  return parts;
}

const SIDES = ["top", "right", "bottom", "left"] as const satisfies Side[];

/**
 * Finds the item by what it lies on. The background is what goes round the picture on several sides, and the item
 * is the largest thing near the middle that has another color. Clutter near the edge is left out.
 */
export function findItem(pixels: Pixels): Pick<Shot, "item" | "color" | "cut"> {
  const { width, height } = pixels;
  const nothing = { item: null, color: null, cut: [] };
  const colors = colorsOf(pixels);
  const patches = rimColors(colors, width, height);
  const background = backgroundOf(patches, width, height);
  if (background.length === 0) return nothing;
  background.push(...clutterOf(patches, background, colors, width, height));

  const mask = new Uint8Array(width * height);
  const shades = Float32Array.from(background.flatMap(({ color }) => color));
  for (let i = 0; i < mask.length; i++) {
    let j = 0;
    while (j < shades.length && apart(colors, i * 3, shades, j) >= NEAR * NEAR) j += 3;
    mask[i] = j < shades.length ? 0 : 1;
  }
  spread(mask, colors, width);
  const parts = partsOf(smooth(mask, width, height), width, height).sort((a, b) => b.weight - a.weight);
  const main = parts[0];
  if (!main || main.pixels.length < mask.length * 0.02) return nothing;

  // The second shoe, or a hood of another color.
  const kept = parts.filter((part) => part === main || (part.pixels.length > main.pixels.length * 0.2 && part.weight > main.weight * 0.2));
  const left = Math.min(...kept.map((part) => part.left)), right = Math.max(...kept.map((part) => part.right)) + 1;
  const top = Math.min(...kept.map((part) => part.top)), bottom = Math.max(...kept.map((part) => part.bottom)) + 1;
  const color: Color = [0, 0, 0];
  const all = kept.flatMap((part) => part.pixels);
  for (const i of all) for (const c of [0, 1, 2] as const) color[c] += pixels.data[i * 4 + c]! / all.length;
  return {
    item: { x: left / width, y: top / height, width: (right - left) / width, height: (bottom - top) / height },
    color,
    cut: SIDES.filter((_, side) => kept.reduce((sum, part) => sum + part.edges[side]!, 0) > 2 * 0.05 * (side % 2 ? height : width)),
  };
}

// ---- What to say about it ----

/** Everything there is to know about one picture. Both sizes show the same picture. */
export function judge(shape: Pixels, focus: Pixels): Shot {
  const found = findItem(shape);
  const luma = lumaOf(focus);
  return { ...found, light: brightest(luma), blur: blurOf(luma, focus.width, focus.height, found.item) };
}

export function sameColor(a: Shot, b: Shot): boolean {
  return a.color !== null && b.color !== null && Math.hypot(a.color[0] - b.color[0], a.color[1] - b.color[1], a.color[2] - b.color[2]) < 24;
}

/** Whether two pictures seem to show the same item, so it isn't added twice. */
export function sameItem(a: Shot, b: Shot): boolean {
  if (!a.item || !b.item) return false;
  const shape = (box: Box) => box.width / box.height;
  return sameColor(a, b) && Math.abs(Math.log(shape(a.item) / shape(b.item))) < 0.18;
}

export type Flaw = "dark" | "missing" | "cut" | "small" | "blurred";

export interface Advice {
  flaw: Flaw;
  /** What to do about it. */
  tip: string;
}

const MOVE: Record<Side, string> = { get top() { return t("Move up a little"); }, get right() { return t("Move right a little"); }, get bottom() { return t("Move down a little"); }, get left() { return t("Move left a little"); } };

/** The room between the item and the side across from this one. */
const roomAcross = ({ x, y, width, height }: Box, side: Side) =>
  ({ top: 1 - y - height, right: x, bottom: y, left: 1 - x - width })[side];

/**
 * What is wrong with a photo that was already taken, or null. Whoever took it has seen it, so this only speaks up about
 * what is easy to miss on a small screen. Where the item ends is a guess, and too often a wrong one to stop someone for.
 */
export function problemOf({ light, blur }: Shot): string | null {
  if (light < DARK) return t("This photo is very dark, so the colors may be off.");
  return isBlurred(blur) ? t("This photo is blurry.") : null;
}

/** The one thing that would help this picture most while the camera is open, or null when it's good. */
export function advise({ light, item, cut, blur }: Shot): Advice | null {
  if (light < DARK) return { flaw: "dark", tip: t("It's too dark here. Turn on a light") };
  if (!item) {
    return { flaw: "missing", tip: t("Lay one item flat in the frame") };
  }
  const [side] = cut;
  if (side) {
    const alone = cut.length === 1;
    return {
      flaw: "cut",
      tip: alone && roomAcross(item, side) > 0.25 ? MOVE[side] : t("Step back to fit all of it"),
    };
  }
  if (Math.max(item.width, item.height) < SMALL) return { flaw: "small", tip: t("Move closer so the item fills the frame") };
  if (isBlurred(blur)) return { flaw: "blurred", tip: t("Hold still while it focuses") };
  return null;
}

// ---- When to take the photo by itself ----

const HOLD_MS = 600; // of good moments, which needn't be in a row
const WAIT_MS = 500; // at most this much longer, for a moment when the hand is calmer
const MOVING = 12; // more change than this from one look to the next is walking or aiming, not a hand that sways a little
const STEEP = 20; // degrees
const PATIENCE_MS = 2500; // held steady for this long, a small flaw no longer matters

export const isSteep = (lean: number) => lean > STEEP;

export interface Moment {
  shot: Shot;
  /** How different the picture is from the last one, see `difference`. Null for the first one. */
  moved: number | null;
  /** By how many degrees the phone is held wrong. */
  lean: number;
  /** The item that was just taken may still be in view, so only a flawless picture counts. */
  wary: boolean;
}

/**
 * Decides when to take the photo. Nobody holds a phone perfectly still, so good moments add up and a bad one only
 * takes a little away. Someone who keeps holding the phone there wants this photo, even if it isn't perfect.
 */
export class AutoShutter {
  private ready = 0;
  private steady = 0;
  private at = 0;
  private calmest = Infinity;
  private sharpest = 1;

  reset() {
    this.ready = this.steady = 0;
  }

  look({ shot, moved, lean, wary }: Moment, now: number): { good: boolean; moving: boolean; progress: number; take: boolean } {
    const passed = this.at ? Math.min(300, now - this.at) : 0;
    this.at = now;
    const moving = moved === null || moved > MOVING;
    this.steady = moving || !shot.item ? Math.max(0, this.steady - passed * 2) : this.steady + passed;
    const flawed = advise(shot) !== null || isSteep(lean);
    // When several sides seem cut off, it's more likely that the phone is still too close.
    const patient = !wary && this.steady > PATIENCE_MS * (shot.cut.length > 1 ? 2 : 1);
    const fine = !moving && shot.item !== null && (!flawed || patient);

    if (this.ready === 0) [this.calmest, this.sharpest] = [Infinity, 1];
    this.ready = fine ? this.ready + passed : Math.max(0, this.ready - passed * 1.5);
    if (fine) {
      this.calmest = Math.min(this.calmest, moved);
      this.sharpest = Math.min(this.sharpest, shot.blur);
    }
    const calm = fine && moved <= this.calmest * 1.25 + 0.5 && shot.blur <= this.sharpest + 0.03;
    return {
      good: fine || this.ready > 0,
      moving,
      progress: Math.min(1, this.ready / HOLD_MS),
      take: fine && this.ready >= HOLD_MS && (calm || this.ready >= HOLD_MS + WAIT_MS),
    };
  }
}
