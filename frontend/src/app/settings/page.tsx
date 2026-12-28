import type { Metadata } from "next";
import { Screen } from "@/components/screen";
import { later } from "@/lib/i18n";
import { SettingsHub } from "./settings-hub";

export const metadata: Metadata = { title: later("Settings") };

export default function SettingsPage() {
  return (
    <Screen>
      <SettingsHub />
    </Screen>
  );
}
