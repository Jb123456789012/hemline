import { later, locale, t } from "./i18n";
import { small, word } from "./words";

export function titleCase(text: string): string {
  return text.replace(/(^|[\s-])(\p{L})/gu, (_, gap: string, letter: string) => gap + letter.toUpperCase());
}

function dayNumber(date: Date): number {
  return Math.round(new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime() / 86_400_000);
}

/** The local date as YYYY-MM-DD, which is how the server writes days. */
export function dayKey(date: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** Midday, so that no clock change can move it to another date. */
export function fromKey(day: string): Date {
  return new Date(`${day}T12:00:00`);
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, 12);
}

export function daysUntil(day: string): number {
  return dayNumber(fromKey(day)) - dayNumber(new Date());
}

/** "Today", "Tomorrow" or "Thursday" */
export function dayName(day: string, style: "long" | "short" = "long"): string {
  const away = daysUntil(day);
  if (away === 0) return t("Today");
  if (away === 1) return t("Tomorrow");
  return sentenceCase(fromKey(day).toLocaleDateString(locale(), { weekday: style }));
}

/** A day inside a sentence: "today", "tomorrow", "Thursday" or "Thursday, Jan 7". */
export function onDay(day: string): string {
  const away = daysUntil(day);
  if (away === 0) return t("today");
  if (away === 1) return t("tomorrow");
  if (away === -1) return t("yesterday");
  const weekday = fromKey(day).toLocaleDateString(locale(), { weekday: "long" });
  return away > 0 && away < 7 ? t("{weekday}", { weekday }) : t("{weekday}, {date}", { weekday, date: shortDate(day) });
}

export function shortDate(day: string): string {
  return fromKey(day).toLocaleDateString(locale(), { month: "short", day: "numeric" });
}

/** "Dec 28 to Jan 2" */
export function dateRange(start: string, end: string): string {
  return start === end ? shortDate(start) : t("{start} to {end}", { start: shortDate(start), end: shortDate(end) });
}

export function isToday(iso: string | null): boolean {
  return iso !== null && dayNumber(new Date(iso)) === dayNumber(new Date());
}

/** When that was, for after "worn": "today", "3 days ago" or "Dec 1". */
export function when(iso: string): string {
  const days = dayNumber(new Date()) - dayNumber(new Date(iso));
  if (days <= 0) return t("today");
  if (days === 1) return t("yesterday");
  if (days < 30) return t("{days} days ago", { days });
  const date = new Date(iso);
  const thisYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString(locale(), { month: "short", day: "numeric", ...(thisYear ? {} : { year: "numeric" }) });
}

export function lastWorn(iso: string | null): string {
  if (!iso) return t("Not worn yet");
  const days = dayNumber(new Date()) - dayNumber(new Date(iso));
  return days < 30 ? t("Worn {when}", { when: when(iso) }) : t("Last worn {when}", { when: when(iso) });
}

/** "March", or "March 2025" when that isn't this year. */
export function monthName(date: Date): string {
  const thisYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString(locale(), { month: "long", ...(thisYear ? {} : { year: "numeric" }) });
}

/** Heading for a set of outfits, such as "Picked yesterday". */
export function pickedOn(iso: string): string {
  const days = dayNumber(new Date()) - dayNumber(new Date(iso));
  if (days <= 0) return t("Picked today");
  if (days === 1) return t("Picked yesterday");
  return t("Picked {date}", { date: new Date(iso).toLocaleDateString(locale(), { weekday: "long", month: "long", day: "numeric" }) });
}

const SWATCHES: Record<string, string> = {
  black: "#1c1c1e", white: "#ffffff", gray: "#8b9099", grey: "#8b9099", charcoal: "#3d434b", silver: "#c2c7cd",
  navy: "#1f2f56", blue: "#2f66c5", "light blue": "#9cc3ea", denim: "#4a6b94", indigo: "#37408c", teal: "#1f7f82",
  turquoise: "#3fb8b5", green: "#2f8a4c", olive: "#6b6d34", khaki: "#b7a678", sage: "#9caf8b", mint: "#a9dcc0",
  brown: "#6f4a30", tan: "#c49e73", camel: "#bd8f58", beige: "#dccdb2", cream: "#f3ead6", ivory: "#f7f2e4",
  red: "#c22f35", burgundy: "#6d1f32", maroon: "#6a1f2b", pink: "#eba3b7", coral: "#ee7d67", orange: "#e27a2c",
  rust: "#a8492a", yellow: "#ecc53a", mustard: "#c4952b", gold: "#c9a24a", purple: "#6d4aa3", magenta: "#b52a6b", slate: "#5d6b7a", lavender: "#b9a8df",
};

/** A display color for a color name, matching "dark navy" to "navy". */
export function swatch(name: string): string | null {
  const color = name.trim().toLowerCase();
  if (SWATCHES[color]) return SWATCHES[color];
  const known = Object.keys(SWATCHES).find((key) => color.split(/[\s/-]+/).includes(key));
  return known ? (SWATCHES[known] ?? null) : null;
}

/** The plain color a shade belongs to, so "dark navy" and "navy" count as one. */
export function plainColor(name: string): string {
  const color = name.trim().toLowerCase().replace(/\bgrey\b/, "gray");
  if (SWATCHES[color]) return color;
  return Object.keys(SWATCHES).find((key) => color.split(/[\s/-]+/).includes(key)) ?? color;
}

// Black, gray and white have no color of their own to put behind them, so these set them off.
const NEUTRAL_BACKDROPS: Record<string, string> = {
  black: "#5f93c9", charcoal: "#c98a72", gray: "#b58aa0", grey: "#b58aa0", silver: "#5f93c9", white: "#c4705f", ivory: "#c4705f", cream: "#8f9f6a",
};

/** The color to light the wall with behind a garment. */
export function backdrop(color: string): string {
  const name = color.trim().toLowerCase();
  const neutral = Object.keys(NEUTRAL_BACKDROPS).find((key) => name.split(/[\s/-]+/).includes(key));
  return (neutral && NEUTRAL_BACKDROPS[neutral]) || swatch(color) || "var(--rack)";
}

/** "Navy, black and white" */
export function listed(parts: string[]): string {
  return parts.length < 2 ? parts.join("") : t("{first} and {last}", { first: parts.slice(0, -1).join(", "), last: parts[parts.length - 1] ?? "" });
}

export function sentenceCase(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Jeans and shoes are "them". A dress is "it". */
export const itOrThem = (item: { subCategory: string }) => small(item.subCategory).it;

export const isPlural = (item: { subCategory: string }) => /[^s]s$/i.test(item.subCategory.trim());

/** A season, material or occasion by itself, such as "Summer". */
export const heading = (text: string) => sentenceCase(word(text));

/** The weather as the backend names it, for in a sentence. */
const SKIES: string[] = [later("Clear"), later("Partly cloudy"), later("Overcast"), later("Fog"), later("Drizzle"), later("Rain"), later("Snow"), later("Rain showers"), later("Snow showers"), later("Thunderstorm"), later("Mixed")];

export const sky = (condition: string) => (SKIES.includes(condition) ? t(condition) : condition).toLowerCase();
