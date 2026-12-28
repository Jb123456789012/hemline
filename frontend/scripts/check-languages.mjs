// Compares what the app says with the files in src/lib/languages: npm run languages
// Lists what is missing, no longer used, or has a {placeholder} or <link> that the code doesn't fill in.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const SRC = fileURLToPath(new URL("../src", import.meta.url));
const TEXTS = { t: 1, later: 1, rich: 1, plural: 2 }; // how many of the arguments are texts, and `plural` starts with a number

/** By text, the names the code gives a value for. */
const said = new Map();
for (const file of readdirSync(SRC, { recursive: true }).filter((name) => /\.tsx?$/.test(name))) {
  const source = ts.createSourceFile(file, readFileSync(join(SRC, file), "utf8"), ts.ScriptTarget.Latest, true);
  const visit = (node) => {
    const name = ts.isCallExpression(node) && ts.isIdentifier(node.expression) ? node.expression.text : "";
    if (Object.hasOwn(TEXTS, name)) {
      const from = name === "plural" ? 1 : 0;
      const values = node.arguments[from + TEXTS[name]];
      const given = values && ts.isObjectLiteralExpression(values) ? values.properties.map((property) => property.name?.getText(source)) : [];
      if (name === "plural") given.push("n");
      for (const text of node.arguments.slice(from, from + TEXTS[name])) {
        if (ts.isStringLiteralLike(text)) said.set(text.text, new Set([...(said.get(text.text) ?? []), ...given]));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}

const holes = (text) => [...text.matchAll(/\{(\w+)\}|<(\w+)>/g)].map((match) => match[1] ?? match[2]);
let wrong = 0;
const tell = (language, problem, text) => {
  wrong++;
  console.log(`${language}  ${problem}: ${text}`);
};
if (process.argv.includes("--list")) {
  console.log(JSON.stringify([...said.keys()], null, 1));
  process.exit();
}
for (const [text, given] of said) for (const hole of holes(text)) if (!given.has(hole)) tell("en", `nothing for {${hole}}`, text);
for (const file of readdirSync(join(SRC, "lib/languages"))) {
  const { words } = JSON.parse(readFileSync(join(SRC, "lib/languages", file), "utf8"));
  for (const [text, given] of said) {
    if (!words[text]) tell(file, "missing", text);
    else {
      for (const hole of holes(words[text])) if (!given.has(hole)) tell(file, `nothing for {${hole}}`, text);
      for (const [, tag] of text.matchAll(/<(\w+)>/g)) if (!words[text].includes(`<${tag}>`) || !words[text].includes(`</${tag}>`)) tell(file, `lost <${tag}>`, text);
    }
  }
  for (const text of Object.keys(words)) if (!said.has(text)) tell(file, "not used", text);
}
console.log(wrong ? `${wrong} to look at.` : `${said.size} texts, all translated.`);
process.exit(wrong ? 1 : 0);
