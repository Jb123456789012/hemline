import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import { ItemProvider } from "@/components/item-provider";
import { Navigation } from "@/components/navigation";
import { ServiceWorker } from "@/components/service-worker";
import { ToastProvider } from "@/components/toast";
import { TryOnProvider } from "@/components/try-on-provider";
import { WardrobeGate } from "@/components/wardrobe-gate";
import { ABOUT, NAME } from "@/lib/brand";

export const metadata: Metadata = {
  title: { default: NAME, template: `%s · ${NAME}` },
  applicationName: NAME,
  description: ABOUT,
  appleWebApp: { capable: true, title: NAME, statusBarStyle: "default" },
  // The number makes browsers fetch a changed icon. manifest.ts and public/sw.js have it too.
  icons: {
    icon: [{ url: "/icons/icon.svg?v=3", type: "image/svg+xml" }, { url: "/icons/icon-192.png?v=3", type: "image/png", sizes: "192x192" }],
    // public/apple-touch-icon.png is the same picture, for iPhones that look for it without reading this.
    apple: { url: "/icons/apple-touch-icon.png?v=3", sizes: "180x180", type: "image/png" },
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#15080c" },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-dvh antialiased">
        <ToastProvider>
          <WardrobeGate>
            <ItemProvider>
              <TryOnProvider>
                <Navigation />
                <main className="mx-auto w-full max-w-7xl overflow-x-clip px-5 pt-[calc(1.5rem+env(safe-area-inset-top))] pb-[calc(7.5rem+env(safe-area-inset-bottom))] sm:px-8 md:pt-10 md:pb-20">
                  {children}
                </main>
              </TryOnProvider>
            </ItemProvider>
          </WardrobeGate>
        </ToastProvider>
        <ServiceWorker />
      </body>
    </html>
  );
}
