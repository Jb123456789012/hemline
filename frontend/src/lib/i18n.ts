import { createElement, Fragment, type ReactNode } from "react";

/**
 * The language of the app. The English text in the code is also its key: t("Save changes") looks that up in the file of
 * the language, such as languages/es.json, and says it in English when it isn't there. docs/developers.md says how to
 * add a language.
 */

/** What a language file holds. backend/app/languages has one too, for what the backend says, with the same names. */
export interface Language {
  /** Everything the app says, by its English text. */
  words: Record<string, string>;
  names: Names;
}

/** Words for clothes and colors, which words.ts puts together into names such as "camiseta blanca". */
export interface Names {
  and: string;
  /** By gender and number: "m", "f", "mp" and "fp". */
  the: Record<string, string>;
  your: Record<string, string>;
  it: Record<string, string>;
  /** Ends with its gender and number: "camiseta f". */
  clothes: Record<string, string>;
  /** Every form of it, "blanco/blanca/blancos/blancas" or "azul/azules", or just one when that never changes. */
  colors: Record<string, string>;
  /** "light" and "dark", which go with any color. */
  shades: Record<string, string>;
  /** Other words that describe clothes, such as "slim" and "denim", in the same forms as the colors. */
  kinds: Record<string, string>;
  /** Materials, seasons and the like, which stand by themselves. */
  words: Record<string, string>;
}

const FILES: Record<string, () => Promise<{ default: Language }>> = {
  es: () => import("./languages/es.json"),
};

/** The languages to choose from, each by its own name. */
export const LANGUAGES = [
  { code: "en", name: "English" },
  { code: "es", name: "Español" },
] as const;

const KEPT = "hemline:language"; // what this device used last, so it's right before anyone has signed in

let code = "en";
let words: Record<string, string> = {};
let names: Names | null = null;

export const languageCode = () => code;
export const languageNames = () => names;

const known = (wanted: string) => LANGUAGES.find((language) => language.code === wanted.toLowerCase().split("-")[0])?.code;

/** The first language of this device that the app speaks. */
export function deviceLanguage(): string {
  for (const wanted of navigator.languages ?? [navigator.language]) {
    const found = known(wanted);
    if (found) return found;
  }
  return "en";
}

/** What to start in, before it's known who uses the app. */
export function startLanguage(): string {
  try {
    return known(localStorage.getItem(KEPT) ?? "") ?? deviceLanguage();
  } catch {
    return deviceLanguage(); // some browsers block storage
  }
}

/** Switches to a language, or to that of the device when it's "". Says whether anything changed. What is on screen has to be drawn again after that. */
export async function speak(wanted: string): Promise<boolean> {
  const next = known(wanted) ?? deviceLanguage();
  const changed = next !== code;
  if (changed) {
    const file = FILES[next] ? (await FILES[next]()).default : null;
    code = next;
    words = file?.words ?? {};
    names = file?.names ?? null;
  }
  document.documentElement.lang = code;
  try {
    localStorage.setItem(KEPT, code);
  } catch {
    // It's only for the next start.
  }
  return changed;
}

/** For dates and numbers: the language of the app, the way it's written where the device is. */
export function locale(): string {
  const region = new Intl.Locale(navigator.language).region;
  return navigator.language.toLowerCase().startsWith(code) || !region ? (region ? navigator.language : code) : `${code}-${region}`;
}

type Values = Record<string, string | number>;

/** A word with two meanings has a hint after a bar, which is never shown: t("Size|how large a stain is"). */
const look = (text: string) => words[text] ?? text.replace(/\|.*$/, "");

/** Says something in the language of the app. `{name}` in the text stands for a value. */
export function t(text: string, values?: Values): string {
  const said = look(text);
  return values ? said.replace(/\{(\w+)\}/g, (all, name: string) => String(values[name] ?? all)) : said;
}

/** The same for a number of things. `{n}` is the number. */
export const plural = (n: number, one: string, many: string, values: Values = {}): string =>
  t(n === 1 ? one : many, { n: n.toLocaleString(locale()), ...values });

/** Marks a text that is said later, with t(). It stays in English until then. */
export const later = <T extends string>(text: T): T => text;

/**
 * A text with a link or something else in it: rich("Open <a>the settings</a> first.", { a: (text) => <Link>{text}</Link> }).
 * `{name}` can stand for an element too.
 */
export function rich(text: string, parts: Record<string, ReactNode | ((text: string) => ReactNode)>): ReactNode {
  const pieces = look(text).split(/(<(\w+)>.*?<\/\2>|\{\w+\})/g);
  const said: ReactNode[] = [];
  for (let n = 0; n < pieces.length; n += 3) {
    said.push(pieces[n]);
    const piece = pieces[n + 1];
    if (piece === undefined) continue;
    const tag = pieces[n + 2];
    const part = parts[tag ?? piece.slice(1, -1)];
    said.push(typeof part === "function" ? part(tag ? piece.slice(tag.length + 2, -tag.length - 3) : "") : (part ?? piece));
  }
  return createElement(Fragment, null, ...said);
}
