import type { ReactNode, Ref } from "react";

/** A row of pills that slides sideways on a phone and wraps where there is room. */
export function Pills({ ref, children }: { ref?: Ref<HTMLDivElement>; children: ReactNode }) {
  return <div ref={ref} className="-mx-5 flex gap-2 overflow-x-auto px-5 py-0.5 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0">{children}</div>;
}
