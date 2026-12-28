import type { Metadata } from "next";
import { Screen } from "@/components/screen";
import { later } from "@/lib/i18n";
import { Planner } from "./planner";

export const metadata: Metadata = { title: later("Plan") };

export default function PlanPage() {
  return (
    <Screen>
      <Planner />
    </Screen>
  );
}
