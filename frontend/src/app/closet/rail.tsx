/** The rail the first row of clothes hangs from. */
export function Rail() {
  return (
    <div aria-hidden className="rail relative mt-1 mb-3.5 h-1.5 rounded-full">
      <span className="absolute -left-1 top-1/2 size-3 -translate-y-1/2 rounded-full bg-accent" />
      <span className="absolute -right-1 top-1/2 size-3 -translate-y-1/2 rounded-full bg-accent" />
    </div>
  );
}

/** Which of the first pieces hang from the rail depends on how many fit next to each other. */
const FITS = ["", "", "hidden sm:block", "hidden lg:block", "hidden xl:block"];

/** From the rail down to a piece in the first row. It belongs to the piece, so it slides in with it. */
export function Hook({ place }: { place: number }) {
  if (place >= FITS.length) return null;
  return (
    <svg aria-hidden viewBox="0 0 16 30" className={`absolute -top-6 left-1/2 h-7.5 w-4 -translate-x-1/2 text-accent ${FITS[place]}`} fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round">
      <path d="M8 29V17.5C8 14.5 13.5 13 13.5 7.5A5.5 5.5 0 0 0 2.5 7.5" />
    </svg>
  );
}

/**
 * Drawn over the same area as an item's hung picture: the rail passes at 20, and clothes start at 150.
 * TOP_LINE in backend/app/shown.py says the same.
 */
export function Hanger({ part }: { part: "behind" | "clips" }) {
  if (part === "clips") {
    return (
      <svg aria-hidden viewBox="0 0 640 900" className="pointer-events-none absolute inset-0 size-full overflow-visible">
        <defs>
          <linearGradient id="clip" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#8d9299" /><stop offset="0.4" stopColor="#eef1f4" /><stop offset="1" stopColor="#7c8188" /></linearGradient>
        </defs>
        <path d={HOOK} fill="none" stroke="#7f858c" strokeWidth="7" strokeLinecap="round" />
        <path d="M222 126H418" stroke="#7f858c" strokeWidth="9" strokeLinecap="round" />
        <path d="M222 124H418" stroke="#e6eaee" strokeWidth="3" strokeLinecap="round" />
        {[238, 402].map((x) => <rect key={x} x={x - 13} y="118" width="26" height="50" rx="6" fill="url(#clip)" stroke="#5d6268" strokeWidth="1.5" />)}
      </svg>
    );
  }
  // Only the neck of the hanger. Its arms are inside the clothes.
  return (
    <svg aria-hidden viewBox="0 0 640 900" className="pointer-events-none absolute inset-0 size-full overflow-visible">
      <path d={HOOK} fill="none" stroke="#7f858c" strokeWidth="7" strokeLinecap="round" />
      <path d="M296 172Q302 124 320 120Q338 124 344 172Z" fill="#a9794d" stroke="#7b5230" strokeWidth="2" />
    </svg>
  );
}

/** Over the rail and down to the hanger. */
const HOOK = "M297 36A25 25 0 1 1 334 42Q320 52 320 74V124";
