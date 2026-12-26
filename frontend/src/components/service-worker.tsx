"use client";

import { useEffect } from "react";
import { shared } from "@/lib/store";

/** What browsers send when the app can be installed. TypeScript doesn't know it yet. */
interface InstallEvent extends Event {
  prompt: () => Promise<unknown>;
}

const offer = shared<InstallEvent | null>(null);

/** Asks the browser to install the app. Null when it can't, or already did. */
export function useInstall(): (() => Promise<void>) | null {
  const event = offer.use();
  if (!event) return null;
  return async () => {
    await event.prompt();
    offer.set(null);
  };
}

export function ServiceWorker() {
  useEffect(() => {
    const catchOffer = (event: Event) => {
      event.preventDefault(); // it's offered on the You page, not in the middle of something
      offer.set(event as InstallEvent);
    };
    window.addEventListener("beforeinstallprompt", catchOffer);
    // Browsers only offer service workers on HTTPS or localhost.
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }).catch(() => undefined);
    }
    return () => window.removeEventListener("beforeinstallprompt", catchOffer);
  }, []);
  return null;
}
