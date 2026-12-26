"use client";

import { useLayoutEffect, useRef, ViewTransition, type ReactNode } from "react";

const SLIDE = { forward: "to-left", back: "to-right", default: "none" } as const;

/** How a picture travels into its larger self. Changing tabs moves nothing, even when both show the same picture. */
export const CARRY = { tab: "none", default: "carry" } as const;
export const CARRY_PHOTO = { tab: "none", default: "carry-photo" } as const;

/** Shows what is ready at once. Only what loads or is added later settles in with an animation. */
export function Settled({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    for (const animation of box.current?.getAnimations({ subtree: true }) ?? []) {
      if (animation instanceof CSSAnimation && ["appear", "rise"].includes(animation.animationName)) animation.finish();
    }
  }, []);
  return <div ref={box}>{children}</div>;
}

/** A page. It slides in when it's opened from another page, and is simply there when its tab is tapped. */
export function Screen({ children }: { children: ReactNode }) {
  return (
    <ViewTransition enter={SLIDE} exit={SLIDE} default="none">
      <Settled>{children}</Settled>
    </ViewTransition>
  );
}
