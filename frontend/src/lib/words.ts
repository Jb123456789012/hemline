import { languageNames, type Names } from "./i18n";

/**
 * Names for clothes and colors in the language of the app. What is stored about an item is always in English ("t-shirt",
 * "white"), because the rules for matching clothes go by those words. So they are translated where they're shown.
 * backend/app/words.py does the same for what the backend says.
 */

/** Masculine or feminine, and p for more than one. */
type Form = "m" | "f" | "mp" | "fp";

const FORMS: Form[] = ["m", "f", "mp", "fp"];

/** "blanco/blanca/blancos/blancas" has a form for each, "azul/azules" one for each number, and "beige" is always the same. */
function agree(forms: string, form: Form): string {
  const all = forms.split("/");
  if (all.length === 4) return all[FORMS.indexOf(form)] ?? forms;
  return (all.length === 2 && form.endsWith("p") ? all[1] : all[0]) ?? forms;
}

/** Splits words into those a dictionary knows, the longest first, and runs of those it doesn't. */
function known(words: string[], find: (text: string) => string | undefined): string[] {
  const said: string[] = [];
  let strange: string[] = [];
  for (let at = 0; at < words.length; ) {
    let length = words.length - at;
    let found: string | undefined;
    for (; length > 0 && !found; length--) found = find(words.slice(at, at + length).join(" "));
    if (found) {
      if (strange.length > 0) said.push(strange.join(" "));
      strange = [];
      said.push(found);
      at += length + 1;
    } else {
      strange.push(words[at++] ?? "");
    }
  }
  if (strange.length > 0) said.push(strange.join(" "));
  return said;
}

function shade(names: Names, color: string, form: Form): string {
  const forms = names.colors[color];
  if (forms) return agree(forms, form);
  const parts = color.split(/\s*[/&+]\s*|\s+and\s+/);
  if (parts.length > 1) return joined(names, parts.map((part) => shade(names, part, form)));
  const [first = "", ...rest] = color.split(" ");
  const base = names.colors[rest.join(" ")];
  const how = names.shades[first];
  return base && how ? `${agree(base, "m")} ${how}` : color;
}

const joined = (names: Names, parts: string[]) => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} ${names.and} ${parts[parts.length - 1]}`);

function noun(names: Names, name: string): { text: string; form: Form } {
  const words = name.trim().toLowerCase().split(/\s+/);
  for (let from = 0; from < words.length; from++) {
    const found = names.clothes[words.slice(from).join(" ")];
    if (!found) continue;
    const cut = found.lastIndexOf(" ");
    const form = found.slice(cut + 1) as Form;
    const more = known(words.slice(0, from), (text) => {
      const forms = names.kinds[text] ?? names.colors[text];
      if (forms) return agree(forms, form);
      const mixed = shade(names, text, form); // such as "dark green"
      return mixed === text ? undefined : mixed;
    });
    return { text: [found.slice(0, cut), ...more.reverse()].join(" "), form };
  }
  // Someone's own word. Most end the way their gender does.
  const first = words[0] ?? "";
  return { text: name, form: (/as$/.test(first) ? "fp" : /s$/.test(first) ? "mp" : /a$/.test(first) ? "f" : "m") };
}

/** "white t-shirt", or "camiseta blanca". */
export function garment(name: string, color = "", printed = ""): string {
  const names = languageNames();
  const plain = color.trim().toLowerCase();
  if (!names) {
    const full = printed ? `“${printed}” ${name.replace(/^graphic /i, "")}` : name;
    return !plain || full.toLowerCase().includes(plain) ? full : `${color.trim()} ${full}`;
  }
  const { text, form } = noun(names, name);
  return [text, plain && !name.toLowerCase().includes(plain) && shade(names, plain, form), printed && `“${printed}”`].filter(Boolean).join(" ");
}

/** A color by itself: "white" or "blanco". */
export function colorWord(color: string): string {
  const names = languageNames();
  return names && color ? shade(names, color.trim().toLowerCase(), "m") : color;
}

/** What is stored about clothes besides their type and color: a season, a material, what it's for. */
export function word(text: string): string {
  const names = languageNames();
  if (!names || !text) return text;
  const low = text.trim().toLowerCase();
  return names.words[low] ?? known(low.split(/\s+/), (part) => names.words[part]).join(" ");
}

/** Small words that go with an item, for sentences: { it, your, the }. */
export function small(name: string): { it: string; your: string; the: string } {
  const names = languageNames();
  if (!names) return { it: /[^s]s$/i.test(name.trim()) ? "them" : "it", your: "your", the: "the" };
  const { form } = noun(names, name);
  return { it: names.it[form] ?? "", your: names.your[form] ?? "", the: names.the[form] ?? "" };
}

const low = (text: string) => text.trim().toLowerCase().replace(/\s+/g, " ");

/** The other way around, for what someone types: "camiseta" is stored as "t-shirt". Words that aren't known stay as they are. */
export function toEnglish(text: string, kind: "clothes" | "colors" | "words"): string {
  const names = languageNames();
  const typed = low(text);
  if (!names || !typed) return text.trim();
  if (kind === "words") return Object.entries(names.words).find(([, said]) => low(said) === typed)?.[0] ?? text.trim();
  const color = (said: string) =>
    Object.entries(names.colors).find(([, forms]) => forms.split("/").includes(said))?.[0] ??
    Object.keys(names.shades).flatMap((how) => Object.keys(names.colors).map((base) => `${how} ${base}`)).find((name) => shade(names, name, "m") === said);
  if (kind === "colors") return color(typed) ?? text.trim();
  const words = typed.split(" ");
  for (let to = words.length; to > 0; to--) {
    const start = words.slice(0, to).join(" ");
    const found = Object.entries(names.clothes).find(([, said]) => said.slice(0, said.lastIndexOf(" ")) === start)?.[0];
    if (!found) continue;
    const more = known(words.slice(to), (part) => Object.entries(names.kinds).find(([, forms]) => forms.split("/").includes(part))?.[0] ?? color(part));
    return [...more.reverse(), found].join(" ");
  }
  return text.trim();
}
