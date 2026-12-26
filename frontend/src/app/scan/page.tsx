import type { Metadata } from "next";
import { Screen } from "@/components/screen";
import { Scanner } from "./scanner";

export const metadata: Metadata = { title: "Add clothes" };

export default function ScanPage() {
  return (
    <Screen>
      <Scanner />
    </Screen>
  );
}
