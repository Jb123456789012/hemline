import { later, t } from "./i18n";

const TABS: [path: string, name: string][] = [["/plan", later("Plan")], ["/scan", later("Add")], ["/closet", later("Closet")], ["/create", later("Mix and match")]];

let now = "";
let before = "";

/** Notes the page that is open. Doing it twice for the same page changes nothing. */
export function visit(path: string) {
  if (path === now) return;
  before = now;
  now = path;
}

/** The screen this page was opened from, when that wasn't You or a page under it. */
export function cameFrom(): string | null {
  if (before === "/") return t("Today");
  const tab = TABS.find(([path]) => path === before);
  return tab ? t(tab[1]) : null;
}
