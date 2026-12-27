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
