import { GROUP_LABELS, groupOf, GROUPS } from "./clothes";
import { fullName } from "@/components/garment";
import { CONDITIONS, flawText, LEAVING, openFlaws } from "./condition";
import { dayKey, heading, listed, sentenceCase } from "./format";
import { t } from "./i18n";
import { currencyCode } from "./looks";
import { SEASONS, WARMTH, type Item } from "./types";
import { valueOf } from "./value";
import { colorWord, garment, word } from "./words";

/** The clothes as an Excel file, which Excel, Numbers and Google Sheets all open. It's a zip with a few XML files in it. */

type Cell = string | number | Date | null;
type Format = "text" | "count" | "money" | "date";

interface Column {
  title: string;
  width: number;
  format?: Format;
  of: (item: Item) => Cell;
}

function columns(): Column[] {
  const currency = currencyCode();
  const amount = (title: string) => (currency ? `${title} (${currency})` : title);
  /** Their own number has a column to itself, so it's clear which ones are a guess. */
  const guess = (item: Item) => {
    const value = valueOf(item);
    return value && value.by !== "you" ? value : null;
  };
  return [
    { title: t("Item"), width: 32, of: fullName },
    { title: t("Category"), width: 22, of: (item) => GROUP_LABELS[groupOf(item)] },
    { title: t("Type"), width: 20, of: (item) => sentenceCase(garment(item.subCategory)) },
    { title: t("Color"), width: 13, of: (item) => sentenceCase(colorWord(item.primaryColor)) },
    { title: t("Other colors"), width: 18, of: (item) => sentenceCase(listed(item.secondaryColors.map(colorWord))) },
    { title: t("Brand"), width: 18, of: (item) => item.brand },
    { title: t("Size"), width: 10, of: (item) => item.size },
    { title: t("Material"), width: 14, of: (item) => heading(item.material) },
    { title: amount(t("Paid")), width: 13, format: "money", of: (item) => item.price || null },
    { title: amount(t("Worth today")), width: 18, format: "money", of: (item) => item.worth || null },
    { title: amount(t("Estimate, low")), width: 19, format: "money", of: (item) => guess(item)?.low ?? null },
    { title: amount(t("Estimate, high")), width: 19, format: "money", of: (item) => guess(item)?.high ?? null },
    { title: t("Gift"), width: 8, of: (item) => (item.isGift ? t("Yes") : "") },
    { title: t("Gift from"), width: 16, of: (item) => (item.isGift ? item.giftFrom : "") },
    { title: t("Times worn"), width: 13, format: "count", of: (item) => item.wearCount },
    { title: t("Last worn"), width: 13, format: "date", of: (item) => (item.lastWornAt ? new Date(item.lastWornAt) : null) },
    { title: t("Added"), width: 13, format: "date", of: (item) => new Date(item.createdAt) },
    { title: t("Season"), width: 20, of: (item) => (item.season.length === SEASONS.length ? t("All year") : sentenceCase(listed(item.season.map(word)))) },
    { title: t("Warmth"), width: 12, of: (item) => t(WARMTH[item.warmthScore - 1] ?? "") },
    { title: t("Wear it for"), width: 14, of: (item) => heading(item.formality) },
    { title: t("Words on it"), width: 24, of: (item) => item.printText },
    { title: t("Picture on it"), width: 28, of: (item) => item.printAbout },
    { title: t("Condition"), width: 12, of: (item) => (item.condition ? CONDITIONS[item.condition] : "") },
    { title: t("Stains and damage"), width: 36, of: (item) => openFlaws(item).map(flawText).join("; ") },
    { title: t("Clear-out"), width: 12, of: (item) => (item.leaving ? LEAVING[item.leaving].list : "") },
    { title: t("Notes"), width: 60, of: (item) => item.notes },
  ];
}

const HEADER = 1;
const STYLE: Record<Format, number> = { text: 0, count: 0, money: 2, date: 3 };

/** Without the characters that XML has no way to write. */
const escaped = (text: string) =>
  text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

/** "A" for the first column, "AA" for the 27th. */
const letter = (n: number): string => (n < 26 ? String.fromCharCode(65 + n) : letter(Math.floor(n / 26) - 1) + letter(n % 26));

/** Spreadsheets count the days since the end of 1899. */
const serial = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000 + 25_569;

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE = "http://schemas.openxmlformats.org/package/2006";
const KIND = "application/vnd.openxmlformats-officedocument.spreadsheetml";

function parts(items: Item[]): Record<string, string> {
  const shown = columns();
  const texts = new Map<string, number>();
  let uses = 0;
  const cell = (value: Cell, at: string, style: number) => {
    if (value === null || value === "") return "";
    if (typeof value === "number") return `<c r="${at}" s="${style}"><v>${value}</v></c>`;
    if (value instanceof Date) return `<c r="${at}" s="${style}"><v>${serial(value)}</v></c>`;
    // Always as text, so nothing someone typed can turn into a formula.
    uses += 1;
    if (!texts.has(value)) texts.set(value, texts.size);
    return `<c r="${at}" s="${style}" t="s"><v>${texts.get(value)}</v></c>`;
  };
  const row = (n: number, cells: string[]) => `<row r="${n}">${cells.join("")}</row>`;
  const sorted = GROUPS.flatMap((group) => items.filter((item) => groupOf(item) === group).sort((a, b) => a.subCategory.localeCompare(b.subCategory)));
  const rows = [
    row(1, shown.map(({ title }, n) => cell(title, `${letter(n)}1`, HEADER))),
    ...sorted.map((item, i) => row(i + 2, shown.map(({ of, format = "text" }, n) => cell(of(item), `${letter(n)}${i + 2}`, STYLE[format])))),
  ];
  const sheet =
    `<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"><pane xSplit="1" ySplit="1" topLeftCell="B2" activePane="bottomRight" state="frozen"/></sheetView></sheetViews>` +
    `<cols>${shown.map(({ width }, n) => `<col min="${n + 1}" max="${n + 1}" width="${width}" customWidth="1"/>`).join("")}</cols>` +
    `<sheetData>${rows.join("")}</sheetData><autoFilter ref="A1:${letter(shown.length - 1)}${rows.length}"/></worksheet>`;
  return {
    "[Content_Types].xml":
      `${XML}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
      `<Override PartName="/xl/workbook.xml" ContentType="${KIND}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${KIND}.worksheet+xml"/>` +
      `<Override PartName="/xl/styles.xml" ContentType="${KIND}.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="${KIND}.sharedStrings+xml"/></Types>`,
    "_rels/.rels": `${XML}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `${XML}<workbook xmlns="${MAIN}" xmlns:r="${OFFICE}"><sheets><sheet name="${t("Closet")}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels":
      `${XML}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${OFFICE}/worksheet" Target="worksheets/sheet1.xml"/>` +
      `<Relationship Id="rId2" Type="${OFFICE}/styles" Target="styles.xml"/><Relationship Id="rId3" Type="${OFFICE}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
    // 4 is an amount with two decimals, and 14 a date in the order people are used to where they live.
    "xl/styles.xml":
      `${XML}<styleSheet xmlns="${MAIN}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>` +
      `<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDCE8F2"/><bgColor indexed="64"/></patternFill></fill></fills>` +
      `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
      `<cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>` +
      `<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>` +
      `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
    "xl/worksheets/sheet1.xml": XML + sheet,
    "xl/sharedStrings.xml": `${XML}<sst xmlns="${MAIN}" count="${uses}" uniqueCount="${texts.size}">${[...texts.keys()].map((text) => `<si><t xml:space="preserve">${escaped(text)}</t></si>`).join("")}</sst>`,
  };
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let bit = 0; bit < 8; bit++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const checksum = (bytes: Uint8Array) => (bytes.reduce((crc, byte) => (CRC[(crc ^ byte) & 255] ?? 0) ^ (crc >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0;

/** Numbers of 2 or 4 bytes, the lowest first, the way a zip wants them. */
function numbers(...values: [size: 2 | 4, value: number][]): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(values.reduce((sum, [size]) => sum + size, 0));
  const view = new DataView(bytes.buffer);
  let at = 0;
  for (const [size, value] of values) {
    if (size === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
    at += size;
  }
  return bytes;
}

function zip(files: Record<string, string>): BlobPart[] {
  const encoder = new TextEncoder();
  const [body, index]: [Uint8Array<ArrayBuffer>[], Uint8Array<ArrayBuffer>[]] = [[], []];
  const size = (list: Uint8Array[]) => list.reduce((sum, part) => sum + part.length, 0);
  for (const [path, text] of Object.entries(files)) {
    const [name, data, start] = [encoder.encode(path), encoder.encode(text), size(body)];
    // Version, flags for UTF-8 names, not compressed, 1 January 1980, checksum, sizes, length of the name, nothing extra.
    const about: [2 | 4, number][] = [[2, 20], [2, 0x800], [2, 0], [2, 0], [2, 33], [4, checksum(data)], [4, data.length], [4, data.length], [2, name.length], [2, 0]];
    body.push(numbers([4, 0x04034b50], ...about), name, data);
    index.push(numbers([4, 0x02014b50], [2, 20], ...about, [2, 0], [2, 0], [2, 0], [4, 0], [4, start]), name);
  }
  const count = Object.keys(files).length;
  return [...body, ...index, numbers([4, 0x06054b50], [2, 0], [2, 0], [2, count], [2, count], [4, size(index)], [4, size(body)], [2, 0])];
}

/** Everything in a closet, one item in each row. `whose` is for when several people use the app. */
export function closetSpreadsheet(items: Item[], whose = ""): File {
  const name = [t("Hemline closet"), whose.replace(/[^\p{L}\p{N} -]/gu, "").trim(), dayKey(new Date())].filter(Boolean).join(" ");
  return new File(zip(parts(items)), `${name}.xlsx`, { type: `${KIND}.sheet` });
}
