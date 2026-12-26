import type { Metadata } from "next";
import { Screen } from "@/components/screen";
import { NAME } from "@/lib/brand";
import { Stylist } from "./stylist";

export const metadata: Metadata = { title: { absolute: `Today · ${NAME}` } };

export default function HomePage() {
  return (
    <Screen>
      <Stylist />
    </Screen>
  );
}
