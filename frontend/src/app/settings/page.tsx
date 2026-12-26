import type { Metadata } from "next";
import { Screen } from "@/components/screen";
import { SettingsHub } from "./settings-hub";

export const metadata: Metadata = { title: "Settings" };

export default function SettingsPage() {
  return (
    <Screen>
      <SettingsHub />
    </Screen>
  );
}
