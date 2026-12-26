import type { Metadata } from "next";
import { Screen } from "@/components/screen";
import { Closet } from "./closet";

export const metadata: Metadata = { title: "Closet" };

export default function ClosetPage() {
  return (
    <Screen>
      <Closet />
    </Screen>
  );
}
