import type { MetadataRoute } from "next";
import { ABOUT, NAME } from "@/lib/brand";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: NAME,
    short_name: NAME,
    description: ABOUT,
    id: "/",
    start_url: "/",
    display: "standalone",
    background_color: "#5c1226", // behind the icon while the app opens, and the first screen goes on in it
    theme_color: "#ffffff",
    icons: [
      { src: "/icons/icon-192.png?v=3", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png?v=3", sizes: "512x512", type: "image/png" },
      { src: "/icons/maskable-512.png?v=3", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Plan my week", url: "/plan" },
      { name: "Add clothes", url: "/scan" },
      { name: "Closet", url: "/closet" },
    ],
  };
}
