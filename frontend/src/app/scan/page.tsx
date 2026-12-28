import type { Metadata } from "next";
import { Screen } from "@/components/screen";
import { later } from "@/lib/i18n";
import { Scanner } from "./scanner";

export const metadata: Metadata = { title: later("Add clothes") };

export default function ScanPage() {
  return (
    <Screen>
      <Scanner />
    </Screen>
  );
}
