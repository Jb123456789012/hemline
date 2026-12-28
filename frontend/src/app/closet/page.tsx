import type { Metadata } from "next";
import { Screen } from "@/components/screen";
import { later } from "@/lib/i18n";
import { Closet } from "./closet";

export const metadata: Metadata = { title: later("Closet") };

export default function ClosetPage() {
  return (
    <Screen>
      <Closet />
    </Screen>
  );
}
