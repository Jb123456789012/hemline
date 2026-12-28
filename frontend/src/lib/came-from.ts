const TABS: [path: string, name: string][] = [["/plan", "Plan"], ["/scan", "Add"], ["/closet", "Closet"], ["/create", "Mix and match"]];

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
  if (before === "/") return "Today";
  return TABS.find(([path]) => path === before)?.[1] ?? null;
}
